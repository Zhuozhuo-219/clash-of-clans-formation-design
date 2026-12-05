import {createRng} from './prng.mjs';
import {LAST, normalizePoint, SkeletonError} from './rasterize.mjs';

const MIN_SPAN = 4;
const width = ([left, , right]) => right - left;
const height = ([, top, , bottom]) => bottom - top;
const area = rect => width(rect) * height(rect);
const sameRect = (first, second) => first.every((value, index) => value === second[index]);
const inset = ([left, top, right, bottom], amount) => [left + amount, top + amount, right - amount, bottom - amount];
const box = ([left, top, right, bottom]) => [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function makeFrame(domain, span, aspect, offsets, openness) {
  const [left, top] = domain;
  const available = [width(domain), height(domain)];
  const sizes = [Math.round(span * aspect), Math.round(span / aspect)];
  const ranges = available.map((space, axis) => {
    const clearance = Math.min(2 + Math.round(openness * 3), Math.floor((space - MIN_SPAN) / 2));
    const size = clamp(sizes[axis], MIN_SPAN, space - 2 * clearance);
    const margin = space - size;
    const start = clamp(Math.round(margin * (0.5 + offsets[axis])), clearance, margin - clearance);
    return [start, start + size];
  });
  return [left + ranges[0][0], top + ranges[1][0], left + ranges[0][1], top + ranges[1][1]];
}

function splitRect(rect, axis, cuts) {
  const values = [rect[axis], ...cuts, rect[axis + 2]];
  return values.slice(1).map((end, index) => {
    const child = [...rect];
    child[axis] = values[index];
    child[axis + 2] = end;
    return child;
  });
}

function divider([left, top, right, bottom], axis, cut) {
  return axis === 0 ? [[cut, top], [cut, bottom]] : [[left, cut], [right, cut]];
}

// The grammar uses tile-sized distances to leave room for gaps before normalizing control points.
export function planSkeleton(config, domain = [0, 0, LAST, LAST], shrink = 0, prefix = 'region') {
  if (Math.min(width(domain), height(domain)) < MIN_SPAN + 4) {
    throw new SkeletonError('region_too_small', 'A regeneration region must span at least eight steps on each axis', {bounds: domain});
  }
  const rng = createRng(config.seed);
  const p = config.preferences;
  const [min, max] = p.compartment_count;
  const target = min + Math.floor(rng() * (max - min + 1));
  const size = {large: 32, mixed: 29, small: 24}[p.compartment_style];
  const symmetry = p.symmetry_mode === 'none' ? 0 : p.symmetry;
  const balanced = rng() < symmetry;
  const offsets = p.core_offset.map((offset, axis) => {
    const reflected = axis === 0 || p.symmetry_mode === 'rotational';
    return (offset + (rng() - 0.5) * p.irregularity * 0.2) * (reflected ? 1 - symmetry : 1);
  });
  const span = Math.max(MIN_SPAN, size + Math.round(rng() * 6) - 3 - shrink);
  const frame = makeFrame(domain, span, 1 + (rng() - 0.5) * p.irregularity * 0.38, offsets, p.openness);
  // Match the frame to the domain's half-tile axes for the strongest symmetry setting.
  if (symmetry === 1) {
    frame[2] = domain[0] + domain[2] - frame[0];
    if (p.symmetry_mode === 'rotational') frame[3] = domain[1] + domain[3] - frame[1];
  }
  const flipY = p.symmetry_mode === 'rotational';
  const reflect = ([x, y]) => [frame[0] + frame[2] - x, flipY ? frame[1] + frame[3] - y : y];
  const reflectedRect = ([left, top, right, bottom]) => [...reflect([right, flipY ? bottom : top]), ...reflect([left, flipY ? top : bottom])];
  const paths = [];
  const trace = [];
  let nextId = 0;
  const node = (type, points) => ({id: `${prefix}-${nextId++}`, type, outline: points.map(normalizePoint), children: []});
  const addPath = (kind, points, source) => paths.push({kind, points: points.map(normalizePoint), sources: [source]});
  const root = node('frame', box(frame));
  addPath('wall', box(frame), root.id);
  trace.push({op: 'WRAP', region: root.id, depth: 0});
  const leaves = [{rect: frame, node: root}];
  const desiredWraps = Math.min(target - 1, Math.floor(p.nesting * 3.3 + rng() * 0.55));
  const splitTarget = target - desiredWraps;
  const canWrap = leaf => Math.min(width(leaf.rect), height(leaf.rect)) >= MIN_SPAN + 6;
  const roomForWrap = (rect, axis, cuts, replaced) => !desiredWraps || !replaced.some(canWrap) ||
    leaves.some(leaf => !replaced.includes(leaf) && canWrap(leaf)) ||
    splitRect(rect, axis, cuts).some(child => canWrap({rect: child}));
  const replaceLeaf = (leaf, axis, cuts) => {
    const regions = splitRect(leaf.rect, axis, cuts).map(rect => ({rect, node: node('compartment', box(rect))}));
    leaf.node.children.push(...regions.map(region => region.node));
    leaves.splice(leaves.indexOf(leaf), 1, ...regions);
    for (const cut of cuts) addPath('wall', divider(leaf.rect, axis, cut), leaf.node.id);
    trace.push({op: 'SPLIT', region: leaf.node.id, axis: axis === 0 ? 'x' : 'y', cuts: cuts.map(cut => cut / LAST), children: regions.map(region => region.node.id)});
  };
  while (leaves.length < splitTarget) {
    const prioritize = leaves.map(leaf => ({leaf, rank: area(leaf.rect) * (1 + (rng() - 0.5) * (p.compartment_style === 'mixed' ? 1 : 0.25))}));
    prioritize.sort((a, b) => b.rank - a.rank);
    let split = false;
    for (const {leaf} of prioritize) {
      const {rect} = leaf;
      const splitAlongX = width(rect) * (1 + (rng() - 0.5) * p.irregularity * 0.55) >= height(rect);
      for (const axis of splitAlongX ? [0, 1] : [1, 0]) {
        const start = rect[axis];
        const end = rect[axis + 2];
        if (end - start < MIN_SPAN * 2) continue;
        const ratio = 0.5 + (rng() - 0.5) * (0.1 + p.irregularity * (p.compartment_style === 'mixed' ? 0.62 : 0.36));
        const cut = clamp(Math.round(start + (end - start) * ratio), start + MIN_SPAN, end - MIN_SPAN);
        const peer = balanced ? leaves.find(other => sameRect(other.rect, reflectedRect(rect))) : null;
        const flipped = axis === 0 || flipY;
        if (!peer) {
          if (!roomForWrap(rect, axis, [cut], [leaf])) continue;
          replaceLeaf(leaf, axis, [cut]);
        } else if (peer !== leaf) {
          const reflectedCut = flipped ? frame[axis] + frame[axis + 2] - cut : cut;
          if (!roomForWrap(rect, axis, [cut], [leaf, peer])) continue;
          replaceLeaf(leaf, axis, [cut]);
          replaceLeaf(peer, axis, [reflectedCut]);
        } else if (!flipped || (start + end) % 2 === 0) {
          const cuts = [flipped ? (start + end) / 2 : cut];
          if (!roomForWrap(rect, axis, cuts, [leaf])) continue;
          replaceLeaf(leaf, axis, cuts);
        } else if (end - start >= 3 * MIN_SPAN) {
          const lowerCut = Math.min(cut, start + end - cut, Math.floor((start + end - MIN_SPAN) / 2));
          const cuts = [lowerCut, start + end - lowerCut];
          if (!roomForWrap(rect, axis, cuts, [leaf])) continue;
          replaceLeaf(leaf, axis, cuts);
        } else continue;
        split = true;
        break;
      }
      if (split) break;
    }
    if (!split) break;
  }

  const core = [(frame[0] + frame[2]) / 2 + width(frame) * offsets[0], (frame[1] + frame[3]) / 2 + height(frame) * offsets[1]];
  const coreScore = ({rect}) => area(rect) - 2 * (Math.abs(core[0] - (rect[0] + rect[2]) / 2) + Math.abs(core[1] - (rect[1] + rect[3]) / 2));
  const candidates = leaves.filter(canWrap).sort((a, b) => coreScore(b) - coreScore(a));
  let wrapHosts = candidates.slice(0, 1);
  if (balanced && wrapHosts.length) {
    const peer = candidates.find(leaf => sameRect(leaf.rect, reflectedRect(wrapHosts[0].rect)));
    if (peer && peer !== wrapHosts[0]) wrapHosts.push(peer);
  }
  let wraps = 0;
  for (let level = 1; wraps < desiredWraps && wrapHosts.length; level++) {
    const next = [];
    const depth = Math.max(3, Math.floor((Math.min(width(wrapHosts[0].rect), height(wrapHosts[0].rect)) - MIN_SPAN) / (2 * Math.max(1, desiredWraps - wraps))));
    for (const host of wrapHosts) {
      const inner = inset(host.rect, depth);
      const [left, top, right, bottom] = inner;
      const notch = !balanced && (wraps + 1 >= desiredWraps || Math.min(width(inner), height(inner)) < MIN_SPAN + 6) &&
        Math.min(width(inner), height(inner)) >= 6 && rng() < p.irregularity;
      const outline = notch ? [[left + 2, top], [right, top], [right, bottom], [left, bottom], [left, top + 2], [left + 2, top + 2], [left + 2, top]] : box(inner);
      const chamber = node('nested', outline);
      host.node.children.push(chamber);
      addPath('wall', outline, chamber.id);
      trace.push({op: 'WRAP', region: chamber.id, parent: host.node.id, depth: level});
      if (notch) trace.push({op: 'NOTCH', region: chamber.id});
      else if (canWrap({rect: inner})) next.push({rect: inner, node: chamber});
      wraps++;
    }
    wrapHosts = next;
  }

  const [left, top, right, bottom] = frame;
  const [domainLeft, domainTop, domainRight, domainBottom] = domain;
  const strips = [[left, domainTop + 1, right, top - 2], [left, bottom + 2, right, domainBottom - 1],
    [domainLeft + 1, top, left - 2, bottom], [right + 2, top, domainRight - 1, bottom]];
  const openTarget = Math.round(p.openness * 4);
  const used = new Set();
  const sides = strips.map((rect, side) => ({rect, side, rank: rng()})).sort((a, b) => a.rank - b.rank);
  const addGuide = points => {
    const guide = node('open_partition', points);
    root.children.push(guide);
    addPath('wall', points, guide.id);
    trace.push({op: 'EXTEND', region: guide.id, legs: points.length - 1});
    trace.push({op: 'OPEN', region: guide.id, free_ends: 2});
  };
  for (const {rect, side} of sides) {
    if (used.size >= openTarget) break;
    if (used.has(side) || width(rect) < 1 || height(rect) < 1) continue;
    const horizontal = side < 2;
    const peer = horizontal ? (flipY ? 1 - side : side) : 5 - side;
    const length = horizontal ? width(rect) : height(rect);
    const cross = horizontal ? height(rect) : width(rect);
    const run = Math.max(3, Math.round(length * (0.4 + 0.3 * rng())));
    const start = balanced && peer === side ? Math.floor((length - run) / 2) : Math.floor(rng() * (length - run + 1));
    const end = balanced && peer === side ? length - start : start + run;
    const leg = Math.min(cross, 2 + Math.round(rng() * 2));
    const shape = [[start, leg], [start, 0], [end, 0]];
    if ((balanced && peer === side) || rng() < p.openness) shape.push([end, leg]);
    const points = shape.map(([along, across]) => horizontal ?
      [rect[0] + along, side === 0 ? rect[1] + across : rect[3] - across] :
      [side === 2 ? rect[0] + across : rect[2] - across, rect[1] + along]);
    const partner = points.map(reflect);
    if (balanced && peer !== side && !partner.every(([x, y]) => x > domainLeft && x < domainRight && y > domainTop && y < domainBottom)) continue;
    addGuide(points);
    used.add(side);
    if (balanced && peer !== side) {
      addGuide(partner);
      used.add(peer);
    }
  }

  // For very open preferences, leave a deliberate gap in one outer wall.
  if (!balanced && p.openness >= 0.75 && width(frame) >= 8) {
    const wallIndex = Math.floor(rng() * 2);
    const y = wallIndex === 0 ? top : bottom;
    const usedX = new Set(paths.filter(path => path.points.length === 2)
      .flatMap(path => path.points.filter(point => Math.round(point[1] * LAST) === y).map(point => Math.round(point[0] * LAST))));
    const gaps = Array.from({length: right - left - 4}, (_, i) => left + 2 + i).filter(x => !usedX.has(x) && !usedX.has(x + 1) && !usedX.has(x + 2));
    if (gaps.length && leaves.length + wraps > min) {
      const gap = gaps[Math.floor(rng() * gaps.length)];
      paths.shift();
      addPath('wall', [[gap + 2, y], [right, y], [right, top + bottom - y], [left, top + bottom - y], [left, y], [gap, y]], root.id);
      addPath('opening', [[gap, y], [gap + 2, y]], root.id);
      trace.push({op: 'OPEN', region: root.id, gap: [[gap, y], [gap + 2, y]]});
    }
  }
  return {hierarchy: root, paths, trace, target, desiredWraps, wraps, openTarget, openPartitions: used.size};
}
