import {assertConfig, assertSkeleton, compartmentDiagnostic, configFrom, inRect, lockedWallKeys, makeSkeleton,
  planDiagnostics, realize, runSkeleton, validBounds} from './generator.mjs';
import {planSkeleton} from './grammar.mjs';
import {cellKey, compareCells, gridPoint, isCell, lineCells, normalizePoint, SkeletonError} from './rasterize.mjs';
import {graphPaths} from './wall-graph.mjs';

function editPoints(points) {
  if (!Array.isArray(points) || points.length < 2 || !points.every(isCell)) {
    throw new SkeletonError('invalid_edit_points', 'Specify at least two integer points on the 44×44 grid');
  }
  return points.map(normalizePoint);
}

function findPath(paths, id) {
  const index = paths.findIndex(path => path.id === id);
  if (index < 0) throw new SkeletonError('unknown_edge', 'No such edge in the current graph', {edge: id});
  return index;
}

function lockSelection(operation, wallCells) {
  if (validBounds(operation.bounds) && operation.cells === undefined) {
    const bounds = [...operation.bounds];
    return {bounds, wall_cells: wallCells.filter(point => inRect(point, bounds))};
  }
  if (operation.bounds === undefined && Array.isArray(operation.cells) && operation.cells.length && operation.cells.every(isCell)) {
    const selected = new Map(operation.cells.map(point => [cellKey(point), [...point]]));
    return {cells: [...selected.values()].sort(compareCells), wall_cells: wallCells.filter(point => selected.has(cellKey(point)))};
  }
  throw new SkeletonError('invalid_lock_selection', 'Provide one in-bounds rectangle or a set of grid cells to lock');
}

function regenerateRegion(config, hierarchy, paths, locks, operation, source) {
  const {bounds} = operation;
  if (!validBounds(bounds)) throw new SkeletonError('invalid_region', 'Use an in-bounds rectangle for local regeneration');
  const overrides = operation.preferences ?? {};
  if (typeof overrides !== 'object' || Array.isArray(overrides) || Object.keys(overrides).some(key => !Object.hasOwn(config.preferences, key))) {
    throw new SkeletonError('invalid_config', 'Regional preferences must use the supported preference fields');
  }
  const strictInterior = ([x, y]) => x > bounds[0] && x < bounds[2] && y > bounds[1] && y < bounds[3];
  const regionalConfig = {...config, seed: operation.seed === undefined ? config.seed : operation.seed,
    preferences: {...config.preferences, ...overrides}};
  assertConfig(regionalConfig);

  // Keep perimeter connections, occupied locks, and complete openings at the retained boundary.
  const protectedPoints = lockedWallKeys(locks);
  const preserved = paths.filter(path => {
    if (path.kind === 'wall') return false;
    const points = path.points.map(gridPoint);
    const keep = !points.every(strictInterior) || points.some(point => protectedPoints.has(cellKey(point)));
    if (keep && path.kind === 'opening') for (const point of points) protectedPoints.add(cellKey(point));
    return keep;
  });
  for (const path of paths.filter(path => path.kind === 'wall')) {
    const cells = lineCells(...path.points.map(gridPoint));
    for (let index = 1; index < cells.length; index++) {
      const step = cells.slice(index - 1, index + 1);
      if (step.every(strictInterior) && !step.some(point => protectedPoints.has(cellKey(point)))) continue;
      preserved.push({...path, points: step.map(normalizePoint)});
    }
  }
  let lastError;
  for (let shrink = 0; shrink <= 32; shrink += 2) {
    const plan = planSkeleton(regionalConfig, bounds, shrink, source);
    try {
      const result = realize(config, [...preserved, ...plan.paths], locks);
      const local = realize(regionalConfig, plan.paths, []);
      const diagnostics = planDiagnostics(plan, local.metrics, regionalConfig.preferences.compartment_count)
        .map(diagnostic => ({...diagnostic, region: plan.hierarchy.id}));
      if (shrink) diagnostics.push({code: 'resized_candidate', message: 'A smaller local candidate was selected', shrink});
      return {hierarchy: {...hierarchy, children: [...hierarchy.children, plan.hierarchy]}, result,
        log: {op: 'REGENERATE_REGION', region: plan.hierarchy.id, bounds, seed: regionalConfig.seed,
          preferences: regionalConfig.preferences, shrink, operations: plan.trace}, diagnostics};
    } catch (error) {
      if (!(error instanceof SkeletonError) || !['locked_region_conflict', 'wall_budget_exceeded', 'opening_conflict'].includes(error.diagnostic.code)) throw error;
      lastError = error.diagnostic;
    }
  }
  throw new SkeletonError('local_regeneration_failed', 'No local candidate preserved the locked cells and hard constraints', {bounds, seed: regionalConfig.seed, cause: lastError});
}

export function editSkeleton(skeleton, operation) {
  return runSkeleton(skeleton?.seed, () => {
    assertSkeleton(skeleton);
    if (!operation || typeof operation !== 'object' || Array.isArray(operation)) {
      throw new SkeletonError('invalid_edit', 'An edit must be an operation object');
    }
    const config = configFrom(skeleton);
    let hierarchy = skeleton.hierarchy;
    const paths = graphPaths(skeleton.wall_graph);
    const locks = [...skeleton.locks];
    const source = `edit-${skeleton.trace.length}`;
    const operationLog = structuredClone(operation);
    let log = {op: 'EDIT', id: source, operation: operationLog};
    let result;
    let diagnostics = [];
    switch (operation.type) {
      case 'lock':
        locks.push(lockSelection(operation, skeleton.wall_cells));
        break;
      case 'add_wall':
        paths.push({kind: 'wall', points: editPoints(operation.points), sources: [source]});
        break;
      case 'remove_edge':
        paths.splice(findPath(paths, operation.edge), 1);
        break;
      case 'replace_edge': {
        const index = findPath(paths, operation.edge);
        const path = paths[index];
        if (path.kind !== 'wall') throw new SkeletonError('invalid_edit', 'Only a wall edge can be rerouted');
        const controls = operation.via ?? [];
        if (!Array.isArray(controls)) throw new SkeletonError('invalid_edit_points', 'via must be an array of grid points');
        path.points = editPoints([gridPoint(path.points[0]), ...controls, gridPoint(path.points[1])]);
        break;
      }
      case 'move_vertex': {
        const vertex = skeleton.wall_graph.vertices.find(candidate => candidate.id === operation.vertex);
        if (!vertex) throw new SkeletonError('unknown_vertex', 'No such vertex in the current graph', {vertex: operation.vertex});
        if (!isCell(operation.to)) throw new SkeletonError('out_of_bounds', 'The destination must be an integer tile inside the map');
        const origin = cellKey(gridPoint(vertex.position));
        for (const path of paths) {
          const points = path.points.map(gridPoint);
          const moving = points.findIndex(point => cellKey(point) === origin);
          if (moving < 0) continue;
          const fixed = points[1 - moving];
          const [x, y] = operation.to;
          const horizontal = points[0][1] === points[1][1];
          points[moving] = operation.to;
          if (path.kind === 'wall' && fixed[0] !== x && fixed[1] !== y) {
            points.splice(1, 0, horizontal ? [fixed[0], y] : [x, fixed[1]]);
          }
          path.points = points.map(normalizePoint);
        }
        break;
      }
      case 'open_edge': {
        const index = findPath(paths, operation.edge);
        const path = paths[index];
        const cells = lineCells(...path.points.map(gridPoint));
        const locate = cell => isCell(cell) ? cells.findIndex(point => cellKey(point) === cellKey(cell)) : -1;
        const [start, end] = [locate(operation.from), locate(operation.to)].sort((a, b) => a - b);
        if (path.kind !== 'wall' || start <= 0 || end >= cells.length - 1 || end - start < 2) {
          throw new SkeletonError('invalid_opening', 'An opening needs two interior endpoints with at least one tile between them');
        }
        const left = normalizePoint(cells[start]);
        const right = normalizePoint(cells[end]);
        paths.splice(index, 1, {...path, points: [path.points[0], left]},
          {kind: 'opening', points: [left, right], sources: [...path.sources, source]}, {...path, points: [right, path.points[1]]});
        break;
      }
      case 'regenerate_region': {
        const regional = regenerateRegion(config, hierarchy, paths, locks, operationLog, source);
        ({hierarchy, result, log, diagnostics} = regional);
        break;
      }
      default:
        throw new SkeletonError('invalid_edit', 'Unsupported edit operation', {type: operation.type});
    }
    result ??= realize(config, paths, locks);
    diagnostics.push(...compartmentDiagnostic(result.metrics.compartment_count, config.preferences.compartment_count));
    return makeSkeleton(config, hierarchy, result, locks, [...skeleton.trace, log], diagnostics);
  });
}
