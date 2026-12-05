import {GRID} from '../topology.mjs';
import {validateSkeletonConfig, SKELETON_CONFIG_FORMAT} from './contracts.mjs';
import {planSkeleton} from './grammar.mjs';
import {measureSkeleton} from './metrics.mjs';
import {cellKey, compareCells, gridPoint, isCell, LAST, SkeletonError} from './rasterize.mjs';
import {buildWallGraph, graphPaths} from './wall-graph.mjs';

export const SKELETON_FORMAT = 'coc-wall-skeleton-v0.1';
export const GENERATOR_VERSION = '0.1.0';
const SOURCE_CATALOG = 'data/th19/catalog.json';

export const inRect = ([x, y], [left, top, right, bottom]) => x >= left && x <= right && y >= top && y <= bottom;
export const validBounds = bounds => Array.isArray(bounds) && bounds.length === 4 &&
  isCell(bounds.slice(0, 2)) && isCell(bounds.slice(2)) && bounds[0] <= bounds[2] && bounds[1] <= bounds[3];

export function configFrom(skeleton) {
  return {format: SKELETON_CONFIG_FORMAT, townHall: 19, seed: skeleton.seed, map: skeleton.map,
    preferences: skeleton.preferences, constraints: skeleton.constraints};
}

function normalizedPreferences(p) {
  return {symmetry: p.symmetry, symmetry_mode: p.symmetry_mode, compartment_count: [...p.compartment_count],
    compartment_style: p.compartment_style, nesting: p.nesting, openness: p.openness, irregularity: p.irregularity,
    core_offset: [...p.core_offset]};
}

export function assertConfig(config) {
  const report = validateSkeletonConfig(config);
  if (!report.ok) throw new SkeletonError('invalid_config', 'The configuration is invalid', {errors: report.errors});
}

export function runSkeleton(seed, action) {
  try {
    return {ok: true, skeleton: action()};
  } catch (error) {
    if (!(error instanceof SkeletonError)) throw error;
    return {ok: false, seed: Number.isInteger(seed) ? seed : null, diagnostics: [error.diagnostic]};
  }
}

function lockContains(lock, point) {
  return lock.bounds ? inRect(point, lock.bounds) : lock.cells.some(cell => cellKey(cell) === cellKey(point));
}

function assertLocks(locks) {
  if (!Array.isArray(locks)) throw new SkeletonError('invalid_locks', 'Locks must be an array');
  for (const lock of locks) {
    const selectionIsValid = lock?.bounds ? !lock.cells && validBounds(lock.bounds) :
      Array.isArray(lock?.cells) && lock.cells.length > 0 && lock.cells.every(isCell) &&
      new Set(lock.cells.map(cellKey)).size === lock.cells.length;
    if (!selectionIsValid || !Array.isArray(lock.wall_cells) ||
        !lock.wall_cells.every(point => isCell(point) && lockContains(lock, point)) ||
        new Set(lock.wall_cells.map(cellKey)).size !== lock.wall_cells.length) {
      throw new SkeletonError('invalid_locks', 'A lock must contain a valid selection and its unique wall cells');
    }
  }
}

export function lockedWallKeys(locks) {
  return new Set(locks.flatMap(lock => lock.wall_cells.map(cellKey)));
}

function assertLockedGeometry(cells, locks) {
  for (const lock of locks) {
    const expected = new Set(lock.wall_cells.map(cellKey));
    const observed = new Map(cells.filter(point => lockContains(lock, point)).map(point => [cellKey(point), point]));
    const missing = lock.wall_cells.filter(point => !observed.has(cellKey(point)));
    const added = [...observed.values()].filter(point => !expected.has(cellKey(point)));
    if (missing.length || added.length) {
      throw new SkeletonError('locked_region_conflict', 'An operation would change locked wall or empty cells', {missing, added});
    }
  }
}

export function realize(config, paths, locks) {
  const result = buildWallGraph(paths, lockedWallKeys(locks));
  if (result.wall_cells.length > config.constraints.wall_budget) {
    throw new SkeletonError('wall_budget_exceeded', 'The wall geometry exceeds the wall budget', {
      wall_count: result.wall_cells.length, wall_budget: config.constraints.wall_budget,
    });
  }
  assertLockedGeometry(result.wall_cells, locks);
  return {...result, metrics: measureSkeleton(result.wall_graph, result.wall_cells, config.preferences.symmetry_mode)};
}

export function compartmentDiagnostic(count, [min, max]) {
  if (count >= min && count <= max) return [];
  return [{code: 'compartment_target_missed', message: 'The realized closed compartment count is outside the requested range',
    target: [min, max], actual: count}];
}

export function planDiagnostics(plan, metrics, range) {
  const diagnostics = compartmentDiagnostic(metrics.compartment_count, range);
  if (plan.wraps < plan.desiredWraps) {
    diagnostics.push({code: 'nesting_target_missed', message: 'The candidate lacks space for the intended number of nested wraps',
      target: plan.desiredWraps, actual: plan.wraps});
  }
  if (plan.openPartitions < plan.openTarget) {
    diagnostics.push({code: 'open_partition_target_missed', message: 'The candidate lacks space for the intended number of open partitions',
      target: plan.openTarget, actual: plan.openPartitions});
  }
  return diagnostics;
}

export function makeSkeleton(config, hierarchy, result, locks, trace, diagnostics) {
  return {format: SKELETON_FORMAT, generator_version: GENERATOR_VERSION, seed: config.seed,
    preferences: normalizedPreferences(config.preferences), map: {width: GRID, height: GRID}, source_catalog: SOURCE_CATALOG,
    map_restrictions_verified: false, constraints: {wall_budget: config.constraints.wall_budget}, hierarchy,
    ...result, locks, trace, diagnostics};
}

export function generateSkeleton(config) {
  return runSkeleton(config?.seed, () => {
    assertConfig(config);
    const range = config.preferences.compartment_count;
    let best;
    let firstWallCount;
    let fewestWalls = Infinity;
    for (let shrink = 0; shrink <= 32; shrink += 2) {
      const plan = planSkeleton(config, [0, 0, LAST, LAST], shrink);
      try {
        const result = realize(config, plan.paths, []);
        firstWallCount ??= result.wall_cells.length;
        const count = result.metrics.compartment_count;
        const distance = Math.max(range[0] - count, count - range[1], 0);
        if (!best || distance < best.distance) best = {plan, result, distance, shrink};
        if (!distance) break;
      } catch (error) {
        if (!(error instanceof SkeletonError) || error.diagnostic.code !== 'wall_budget_exceeded') throw error;
        firstWallCount ??= error.diagnostic.wall_count;
        fewestWalls = Math.min(fewestWalls, error.diagnostic.wall_count);
      }
    }
    if (!best) throw new SkeletonError('insufficient_wall_budget', 'No complete candidate fit the wall budget', {
      wall_budget: config.constraints.wall_budget, smallest_candidate: fewestWalls,
    });
    const {plan, result, shrink} = best;
    const diagnostics = planDiagnostics(plan, result.metrics, range);
    const trace = [{op: 'GENERATE', seed: config.seed, generator_version: GENERATOR_VERSION, compartment_target: plan.target}, ...plan.trace];
    if (shrink) {
      const repair = {shrink, initial_wall_count: firstWallCount, final_wall_count: result.wall_cells.length};
      diagnostics.push({code: 'resized_candidate', message: 'A smaller complete candidate was selected', ...repair});
      trace.push({op: 'RESIZE', ...repair});
    }
    return makeSkeleton(config, plan.hierarchy, result, [], trace, diagnostics);
  });
}

function equalJson(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equalJson(a[key], b[key]));
}

function assertHierarchy(root) {
  const nodes = [root];
  const ids = new Set();
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id) || typeof node.type !== 'string' ||
        !Array.isArray(node.children) || !Array.isArray(node.outline) || node.outline.length < 2) {
      throw new SkeletonError('invalid_hierarchy', 'Hierarchy nodes need unique IDs, types, outlines and children');
    }
    ids.add(node.id);
    for (const point of node.outline) gridPoint(point);
    for (const child of node.children) nodes.push(child);
  }
}

export function assertSkeleton(skeleton) {
  if (skeleton?.format !== SKELETON_FORMAT || skeleton.generator_version !== GENERATOR_VERSION ||
      skeleton.source_catalog !== SOURCE_CATALOG || skeleton.map_restrictions_verified !== false) {
    throw new SkeletonError('invalid_skeleton', 'Unsupported skeleton format, version or catalog metadata');
  }
  assertConfig(configFrom(skeleton));
  assertHierarchy(skeleton.hierarchy);
  assertLocks(skeleton.locks);
  if (!Array.isArray(skeleton.trace) || !skeleton.trace.every(entry => typeof entry?.op === 'string') ||
      !Array.isArray(skeleton.diagnostics)) {
    throw new SkeletonError('invalid_history', 'A skeleton needs a trace and diagnostic list');
  }
  if (!Array.isArray(skeleton.wall_cells) || !skeleton.wall_cells.every(isCell) ||
      skeleton.wall_cells.some((point, index, cells) => index > 0 && compareCells(cells[index - 1], point) >= 0)) {
    throw new SkeletonError('invalid_wall_cells', 'Wall cells must be unique, in bounds and sorted by y then x');
  }
  const rebuilt = realize(configFrom(skeleton), graphPaths(skeleton.wall_graph), skeleton.locks);
  for (const name of ['wall_graph', 'wall_cells', 'metrics']) {
    if (!equalJson(rebuilt[name], skeleton[name])) {
      throw new SkeletonError('inconsistent_skeleton', 'The stored field disagrees with the normalized wall geometry', {field: name});
    }
  }
}

export function validateSkeleton(skeleton) {
  const result = runSkeleton(skeleton?.seed, () => assertSkeleton(skeleton));
  return result.ok ? {ok: true, metrics: skeleton.metrics, diagnostics: skeleton.diagnostics} : result;
}
