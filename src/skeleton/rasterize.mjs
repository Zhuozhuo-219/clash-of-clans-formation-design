import {GRID, boundsCheck, key} from '../topology.mjs';

export const LAST = GRID - 1;
export const compareCells = ([ax, ay], [bx, by]) => ay - by || ax - bx;
export const cellKey = ([x, y]) => key(x, y);
export const isCell = point => Array.isArray(point) && point.length === 2 && boundsCheck(...point, 1, 1);
export const normalizePoint = ([x, y]) => [x / LAST, y / LAST];

export class SkeletonError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.diagnostic = {code, message, ...details};
  }
}

export function gridPoint(point) {
  if (!Array.isArray(point) || point.length !== 2 ||
      !point.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new SkeletonError('out_of_bounds', 'Normalized coordinates must be in [0,1]', {point});
  }
  return point.map(value => Math.round(value * LAST));
}

// Both endpoints are included. Opening rasterization uses only the interior cells.
export function lineCells(from, to) {
  const dx = Math.sign(to[0] - from[0]);
  const dy = Math.sign(to[1] - from[1]);
  if ((!dx && !dy) || (dx && dy)) {
    throw new SkeletonError('invalid_segment', 'A segment must span at least one step on one axis', {from, to});
  }
  const steps = Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]);
  return Array.from({length: steps + 1}, (_, step) => [from[0] + step * dx, from[1] + step * dy]);
}
