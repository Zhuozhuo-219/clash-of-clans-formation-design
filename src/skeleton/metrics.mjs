import {allowedRegions, GRID, key, stats} from '../topology.mjs';
import {TH19_CAT} from '../catalog.th19.generated.mjs';
import {cellKey, gridPoint, LAST, lineCells} from './rasterize.mjs';

const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function wallTopology(graph) {
  const adjacency = new Map(graph.vertices.map(vertex => [vertex.id, []]));
  const positions = new Map(graph.vertices.map(vertex => [vertex.id, gridPoint(vertex.position)]));
  const edges = graph.edges.filter(edge => edge.kind === 'wall');
  for (const edge of edges) {
    adjacency.get(edge.from).push([edge.to, edge.id]);
    adjacency.get(edge.to).push([edge.from, edge.id]);
  }
  const vertices = graph.vertices.filter(vertex => adjacency.get(vertex.id).length);
  const visited = new Map();
  const bridges = new Set();
  let components = 0;
  const visit = (vertex, parentEdge) => {
    const entry = visited.size;
    visited.set(vertex, entry);
    let earliest = entry;
    for (const [next, edge] of adjacency.get(vertex)) {
      if (edge === parentEdge) continue;
      if (visited.has(next)) earliest = Math.min(earliest, visited.get(next));
      else {
        const low = visit(next, edge);
        earliest = Math.min(earliest, low);
        if (low > entry) bridges.add(edge);
      }
    }
    return earliest;
  };
  for (const {id} of vertices) {
    if (visited.has(id)) continue;
    visit(id);
    components++;
  }
  const closedCells = new Set();
  for (const edge of edges) {
    if (bridges.has(edge.id)) continue;
    for (const cell of lineCells(positions.get(edge.from), positions.get(edge.to))) closedCells.add(cellKey(cell));
  }
  return {
    graph_components: components,
    graph_cycles: edges.length - vertices.length + components,
    free_ends: vertices.filter(({id}) => adjacency.get(id).length === 1).length,
    junctions: vertices.filter(({id}) => adjacency.get(id).length >= 3).length,
    opening_count: graph.edges.filter(edge => edge.kind === 'opening').length,
    closed_cells: closedCells.size,
  };
}

function enclosureDistances(walls, size) {
  const distances = new Uint16Array(size * size).fill(size * size);
  const queue = [[0, 0]];
  distances[0] = 0;
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    const nextCost = distances[y * size + x];
    const alreadyInWall = walls.has(key(x, y));
    for (const [dx, dy] of directions) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const weight = Number(!alreadyInWall && walls.has(key(nx, ny)));
      const index = ny * size + nx;
      if (distances[index] <= nextCost + weight) continue;
      distances[index] = nextCost + weight;
      queue.push([nx, ny]);
    }
  }
  return distances;
}

const ratio = (count, total) => total ? Number((count / total).toFixed(6)) : 0;

export function measureSkeleton(graph, cells, symmetryMode) {
  // The extra outer ring prevents the 44×44 map edge from closing an open wall.
  const size = GRID + 2;
  const padded = new Set(cells.map(([x, y]) => key(x + 1, y + 1)));
  const compartments = allowedRegions(padded, size).filter(region => !region.connects_to_map_edge);
  const crossings = enclosureDistances(padded, size);
  const depth = compartments.reduce((deepest, {cells: [[x, y]]}) => Math.max(deepest, crossings[y * size + x]), 0);
  const wallSet = new Set(cells.map(cellKey));
  const mirror = ratio(cells.filter(([x, y]) => wallSet.has(key(LAST - x, y))).length, cells.length);
  const rotational = ratio(cells.filter(([x, y]) => wallSet.has(key(LAST - x, LAST - y))).length, cells.length);
  const {closed_cells: closed, ...topology} = wallTopology(graph);
  const deployment = stats(cells.map(([x, y]) => ({id: 'wall', x, y})), TH19_CAT);
  return {
    wall_count: cells.length,
    compartment_count: compartments.length,
    compartment_areas: compartments.map(region => region.size).sort((a, b) => a - b),
    enclosure_depth: depth,
    ...topology,
    closed_wall_ratio: ratio(closed, cells.length),
    symmetry: {mode: symmetryMode, rate: symmetryMode === 'none' ? Math.max(mirror, rotational) : (symmetryMode === 'mirror' ? mirror : rotational), mirror, rotational},
    spawn_holes: deployment.spawn_holes,
    spawn_hole_cells: deployment.spawn_hole_cells,
  };
}
