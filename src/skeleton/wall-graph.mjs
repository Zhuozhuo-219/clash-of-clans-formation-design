import {cellKey, compareCells, gridPoint, lineCells, normalizePoint, SkeletonError} from './rasterize.mjs';

const KINDS = ['wall', 'opening', 'guide'];
const vertexId = point => `v:${cellKey(point)}`;
const edgeId = (kind, from, to) => `${kind}:${cellKey(from)}:${cellKey(to)}`;

function attach(adjacency, point, step) {
  const id = cellKey(point);
  if (!adjacency.has(id)) adjacency.set(id, []);
  adjacency.get(id).push(step);
}

export function buildWallGraph(paths, lockedWalls = new Set()) {
  const steps = new Map();
  const walls = new Map();
  const openings = new Map();
  for (const {kind, points, sources} of paths) {
    if (!KINDS.includes(kind) || !Array.isArray(points) || points.length < 2 ||
        !Array.isArray(sources) || !sources.length || !sources.every(source => typeof source === 'string' && source)) {
      throw new SkeletonError('invalid_path', 'A path needs a kind, points and source IDs');
    }
    const mapped = points.map(gridPoint);
    for (let i = 1; i < mapped.length; i++) {
      const cells = lineCells(mapped[i - 1], mapped[i]);
      if (kind === 'wall') for (const cell of cells) walls.set(cellKey(cell), cell);
      if (kind === 'opening') {
        const [from, to] = [cells[0], cells.at(-1)].sort(compareCells);
        const id = edgeId(kind, from, to);
        if (!openings.has(id)) openings.set(id, {id, from, to, cells, sources: new Set()});
        for (const source of sources) openings.get(id).sources.add(source);
        continue;
      }
      for (let j = 1; j < cells.length; j++) {
        const [from, to] = [cells[j - 1], cells[j]].sort(compareCells);
        const id = edgeId(kind, from, to);
        if (!steps.has(id)) steps.set(id, {kind, from, to, sources: new Set()});
        for (const source of sources) steps.get(id).sources.add(source);
      }
    }
  }
  for (const {cells} of openings.values()) {
    const gap = cells.slice(1, -1);
    if (!gap.length || gap.some(cell => walls.has(cellKey(cell))) ||
        ![cells[0], cells.at(-1)].every(cell => walls.has(cellKey(cell)))) {
      throw new SkeletonError('opening_conflict', 'An opening needs clear interior cells and two wall endpoints', {
        from: cells[0], to: cells.at(-1),
      });
    }
  }

  const adjacency = {wall: new Map(), guide: new Map()};
  for (const step of steps.values()) {
    step.sources = [...step.sources].sort();
    step.signature = JSON.stringify([step.kind, step.sources]);
    attach(adjacency[step.kind], step.from, step);
    attach(adjacency[step.kind], step.to, step);
  }
  const vertices = new Map();
  const edges = [];
  const visited = new Set();
  const otherEnd = (step, point) => cellKey(step.from) === cellKey(point) ? step.to : step.from;
  const vertex = point => {
    const id = vertexId(point);
    if (!vertices.has(id)) vertices.set(id, {id, position: normalizePoint(point)});
    return id;
  };
  const extend = (start, step) => {
    let point = start;
    let current = step;
    while (true) {
      const adjacent = adjacency[step.kind].get(cellKey(point));
      if (adjacent.length !== 2) return point;
      const next = adjacent.find(candidate => candidate !== current);
      const end = otherEnd(next, point);
      const axis = current.from[0] === current.to[0] ? 0 : 1;
      if (next.signature !== current.signature || end[axis] !== point[axis]) return point;
      visited.add(next);
      point = end;
      current = next;
    }
  };
  for (const step of steps.values()) {
    if (visited.has(step)) continue;
    visited.add(step);
    const {kind, sources} = step;
    const [from, to] = [extend(step.from, step), extend(step.to, step)].sort(compareCells);
    edges.push({id: edgeId(kind, from, to), from: vertex(from), to: vertex(to), kind, sources,
      locked: kind === 'wall' && lineCells(from, to).some(cell => lockedWalls.has(cellKey(cell)))});
  }
  for (const {id, from, to, sources} of openings.values()) {
    edges.push({id, from: vertex(from), to: vertex(to), kind: 'opening', sources: [...sources].sort(), locked: false});
  }
  return {
    wall_graph: {
      vertices: [...vertices.values()].sort((a, b) => compareCells(a.position, b.position)),
      edges: edges.sort((a, b) => a.id < b.id ? -1 : Number(a.id > b.id)),
    },
    wall_cells: [...walls.values()].sort(compareCells),
  };
}

export function graphPaths(graph) {
  if (!Array.isArray(graph?.vertices) || !Array.isArray(graph?.edges)) {
    throw new SkeletonError('invalid_graph', 'A wall graph needs vertices and edges');
  }
  const positions = new Map(graph.vertices.map(vertex => [vertex?.id, vertex?.position]));
  return graph.edges.map(edge => {
    if (!edge || !positions.has(edge.from) || !positions.has(edge.to)) {
      throw new SkeletonError('invalid_graph', 'An edge references a missing vertex');
    }
    return {id: edge.id, kind: edge.kind, sources: edge.sources, points: [positions.get(edge.from), positions.get(edge.to)]};
  });
}
