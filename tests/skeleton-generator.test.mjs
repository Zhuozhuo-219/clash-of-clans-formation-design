import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {editSkeleton, generateSkeleton, validateSkeleton} from '../src/skeleton/index.mjs';
import {buildWallGraph} from '../src/skeleton/wall-graph.mjs';
import {measureSkeleton} from '../src/skeleton/metrics.mjs';
import {gridPoint, normalizePoint} from '../src/skeleton/rasterize.mjs';

const readConfig = name => JSON.parse(fs.readFileSync(new URL(`../examples/skeleton/${name}.json`, import.meta.url)));
const example = readConfig('preferences-v0.1');
const stable = Object.fromEntries(['mirror', 'nested', 'open'].map(name => [name, readConfig(name)]));
const range = [0, 43];
const mean = values => values.reduce((total, value) => total + value, 0) / values.length;

function expectSkeleton(report) {
  assert.equal(report.ok, true, JSON.stringify(report));
  return report.skeleton;
}

test('configuration and seed produce byte-identical JSON and can be round-tripped', () => {
  const first = expectSkeleton(generateSkeleton(example));
  const reordered = {...example, preferences: Object.fromEntries(Object.entries(example.preferences).reverse())};
  const second = expectSkeleton(generateSkeleton(reordered));
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(validateSkeleton(JSON.parse(JSON.stringify(first))).ok, true);
  assert.notDeepEqual(first.wall_cells, expectSkeleton(generateSkeleton({...example, seed: 0xffffffff})).wall_cells);
  assert.equal(first.map_restrictions_verified, false);
  assert.equal(first.source_catalog, 'data/th19/catalog.json');
});

test('300 candidates obey grid and budget constraints and the three style distributions differ', () => {
  const series = {};
  for (const [style, config] of Object.entries(stable)) {
    const metrics = [];
    const signatures = new Set();
    for (let seed = 0; seed < 100; seed++) {
      const skeleton = expectSkeleton(generateSkeleton({...config, seed}));
      const {wall_cells: cells} = skeleton;
      assert.ok(cells.length <= config.constraints.wall_budget && cells.length > 0, `${style}, seed ${seed}`);
      assert.ok(cells.every(cell => cell.length === 2 && cell.every(coord => Number.isInteger(coord) && coord >= range[0] && coord <= range[1])));
      const numbers = cells.map(([x, y]) => 44 * y + x);
      assert.ok(numbers.every((value, index) => index === 0 || numbers[index - 1] < value));
      const count = skeleton.metrics.compartment_count;
      const [min, max] = config.preferences.compartment_count;
      if (count < min || count > max) {
        assert.ok(skeleton.diagnostics.some(d => d.code === 'compartment_target_missed' && d.actual === count));
      }
      signatures.add(JSON.stringify(cells));
      metrics.push(skeleton.metrics);
    }
    assert.ok(signatures.size >= 30, `${style} generated ${signatures.size} unique layouts`);
    series[style] = metrics;
  }
  assert.ok(series.mirror.every(metric => metric.symmetry.mirror === 1 && metric.free_ends === 0));
  assert.ok(mean(series.nested.map(metric => metric.enclosure_depth)) > 2);
  assert.ok(mean(series.open.map(metric => metric.free_ends)) > 6);
  assert.ok(mean(series.nested.map(metric => mean(metric.compartment_areas))) > 1.5 * mean(series.mirror.map(metric => mean(metric.compartment_areas))));
  assert.ok(series.open.some(metric => metric.opening_count > 0));
});

const wall = (source, ...points) => ({kind: 'wall', sources: [source], points: points.map(normalizePoint)});

test('normalizes shared segments and junctions while preserving open walls and bounds', () => {
  const {wall_graph: graph, wall_cells: cells} = buildWallGraph([
    wall('horizontal', [0, 5], [10, 5]), wall('vertical', [5, 0], [5, 9]), wall('shared', [1, 5], [5, 5]),
    wall('t', [7, 5], [7, 10]), wall('u', [35, 42], [35, 38], [40, 38], [40, 42]),
    wall('l', [0, 40], [0, 43], [3, 43]),
  ]);
  assert.equal(cells.length, 46);
  const joining = graph.edges.filter(edge => edge.from === 'v:5,5' || edge.to === 'v:5,5');
  assert.equal(joining.length, 4);
  assert.ok(joining.some(edge => edge.sources.length === 2));
  assert.equal(graph.edges.filter(edge => edge.from === 'v:7,5' || edge.to === 'v:7,5').length, 3);
  const metrics = measureSkeleton(graph, cells, 'none');
  assert.equal(metrics.compartment_count, 0);
  assert.equal(metrics.free_ends, 9);
  assert.equal(metrics.graph_cycles, 0);
  assert.throws(() => buildWallGraph([wall('overflow', [0, 0], [44, 0])]), error => error.diagnostic?.code === 'out_of_bounds');
});

test('counts true enclosures separately from graph cycles and provisional spawn holes', () => {
  const loop = wall('outer', [0, 0], [14, 0], [14, 14], [0, 14], [0, 0]);
  const inner = wall('inner', [3, 3], [10, 3], [10, 10], [3, 10], [3, 3]);
  const tiny = wall('tiny', [20, 20], [21, 20], [21, 21], [20, 21], [20, 20]);
  const {wall_graph, wall_cells} = buildWallGraph([loop, inner, tiny]);
  const metrics = measureSkeleton(wall_graph, wall_cells, 'none');
  assert.equal(metrics.graph_cycles, 3);
  assert.equal(metrics.compartment_count, 2);
  assert.equal(metrics.enclosure_depth, 2);
  assert.equal(metrics.closed_wall_ratio, 1);
  assert.ok(metrics.spawn_holes > 0);
});

test('repairs fresh candidates within budget and reports impossible hard constraints and missed soft targets', () => {
  const resized = expectSkeleton(generateSkeleton({...example, constraints: {wall_budget: 120}}));
  assert.ok(resized.metrics.wall_count <= 120);
  assert.ok(resized.trace.some(entry => entry.op === 'RESIZE'));
  assert.ok(resized.diagnostics.some(d => d.code === 'compartment_target_missed'));
  const failed = generateSkeleton({...example, constraints: {wall_budget: 0}});
  assert.equal(failed.ok, false);
  assert.equal(failed.seed, example.seed);
  assert.equal(failed.diagnostics[0].code, 'insufficient_wall_budget');
  const edits = editSkeleton(resized, {type: 'add_wall', points: [[0, 0], [43, 0], [43, 43], [0, 43], [0, 0]]});
  assert.equal(edits.ok, false);
  assert.equal(edits.diagnostics[0].code, 'wall_budget_exceeded');
});

test('local operations retain geometry and report conflicts, then survive serialization', () => {
  const original = expectSkeleton(generateSkeleton(stable.mirror));
  const positions = new Map(original.wall_graph.vertices.map(vertex => [vertex.id, gridPoint(vertex.position)]));
  const edge = original.wall_graph.edges.find(({from, to}) => {
    const [a, b] = [positions.get(from), positions.get(to)];
    return a[1] === b[1] && b[0] - a[0] >= 5;
  });
  assert.ok(edge);
  const [x, y] = positions.get(edge.from);
  const gap = [x + 2, y];
  const operation = {type: 'open_edge', edge: edge.id, from: [x + 1, y], to: [x + 3, y]};
  const locked = expectSkeleton(editSkeleton(original, {type: 'lock', cells: [gap, [0, 0]]}));
  const conflicting = editSkeleton(locked, operation);
  assert.equal(conflicting.ok, false);
  assert.equal(conflicting.diagnostics[0].code, 'locked_region_conflict');
  assert.equal(editSkeleton(locked, {type: 'add_wall', points: [[0, 0], [0, 3]]}).diagnostics[0].code, 'locked_region_conflict');
  const edited = expectSkeleton(editSkeleton(original, operation));
  assert.equal(edited.metrics.wall_count, original.metrics.wall_count - 1);
  assert.equal(edited.metrics.opening_count, 1);
  assert.equal(edited.wall_cells.some(point => point[0] === gap[0] && point[1] === gap[1]), false);
  assert.equal(validateSkeleton(JSON.parse(JSON.stringify(edited))).ok, true);
  assert.equal(editSkeleton(edited, {type: 'add_wall', points: [operation.from, operation.to]}).diagnostics[0].code, 'opening_conflict');
  const tampered = {...edited, wall_cells: edited.wall_cells.slice(1)};
  assert.equal(validateSkeleton(tampered).diagnostics[0].code, 'inconsistent_skeleton');
  const extended = expectSkeleton(editSkeleton(edited, {type: 'add_wall', points: [[0, 0], [0, 3]]}));
  const moved = expectSkeleton(editSkeleton(extended, {type: 'move_vertex', vertex: 'v:0,0', to: [1, 0]}));
  assert.ok(moved.wall_cells.some(([cellX, cellY]) => cellX === 1 && cellY === 1));
  assert.equal(validateSkeleton(moved).ok, true);
});

test('regeneration keeps perimeter walls, earlier outside edits, and occupied and empty locks', () => {
  const initial = expectSkeleton(generateSkeleton(example));
  const original = expectSkeleton(editSkeleton(initial, {type: 'add_wall', points: [[1, 42], [6, 42]]}));
  const bounds = [0, 0, 34, 35];
  const selection = [...original.wall_cells[0]];
  const locked = expectSkeleton(editSkeleton(original, {type: 'lock', cells: [selection, [0, 0]]}));
  const regionLock = [0, 40, 8, 43];
  const withLocks = expectSkeleton(editSkeleton(locked, {type: 'lock', bounds: regionLock}));
  const edited = expectSkeleton(editSkeleton(withLocks, {type: 'regenerate_region', bounds,
    preferences: {nesting: 0, openness: 0, compartment_count: [3, 4]}}));
  const retained = ([x, y]) => x <= bounds[0] || y <= bounds[1] || x >= bounds[2] || y >= bounds[3];
  assert.deepEqual(edited.wall_cells.filter(retained), original.wall_cells.filter(retained));
  assert.notDeepEqual(edited.wall_cells, original.wall_cells);
  assert.deepEqual(edited.locks, withLocks.locks);
  assert.ok(edited.wall_cells.some(([x, y]) => x === selection[0] && y === selection[1]));
  assert.equal(edited.trace.at(-1).op, 'REGENERATE_REGION');
  assert.equal(validateSkeleton(JSON.parse(JSON.stringify(edited))).ok, true);
  assert.equal(editSkeleton(withLocks, {type: 'regenerate_region', bounds: [0, 0, 4, 4]}).diagnostics[0].code, 'region_too_small');
});
