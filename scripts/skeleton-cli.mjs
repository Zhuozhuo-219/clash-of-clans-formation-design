#!/usr/bin/env node
import fs from 'node:fs';
import {editSkeleton, generateSkeleton, validateSkeleton} from '../src/skeleton/index.mjs';
import {gridPoint} from '../src/skeleton/rasterize.mjs';

const usage = `用法
  node scripts/skeleton-cli.mjs generate <config.json> <skeleton.json>
  node scripts/skeleton-cli.mjs validate <skeleton.json>
  node scripts/skeleton-cli.mjs edit <skeleton.json> <operation.json> <edited.json>
  node scripts/skeleton-cli.mjs svg <skeleton.json> <preview.svg>`;

const json = value => `${JSON.stringify(value, null, 2)}\n`;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function svg(skeleton) {
  const {wall_cells, wall_graph, map: {width, height}} = skeleton;
  const positions = new Map(wall_graph.vertices.map(vertex => [vertex.id, gridPoint(vertex.position)]));
  const walls = wall_cells.map(([x, y]) => `    <rect x="${x + 0.08}" y="${y + 0.08}" width="0.84" height="0.84" rx="0.13"/>`);
  const openings = wall_graph.edges.filter(edge => edge.kind === 'opening').map(edge => {
    const [x1, y1] = positions.get(edge.from).map(coord => coord + 0.5);
    const [x2, y2] = positions.get(edge.to).map(coord => coord + 0.5);
    return `    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="528" height="528" role="img" aria-label="TH19 wall skeleton">
  <defs><pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 0 1 V 0 H 1" fill="none" stroke="#cbd5e1" stroke-width="0.06"/></pattern></defs>
  <rect width="100%" height="100%" fill="#f8fafc"/>
  <rect width="100%" height="100%" fill="url(#grid)"/>
  <g stroke="#b45309" stroke-width="0.15" stroke-dasharray="0.24 0.28">
${openings.join('\n')}
  </g>
  <g fill="#164e63">
${walls.join('\n')}
  </g>
</svg>\n`;
}

function main([command, ...args]) {
  if (!command || command === '--help') {
    console.log(usage);
    return;
  }
  const argCount = {generate: 2, validate: 1, edit: 3, svg: 2};
  if (!Object.hasOwn(argCount, command) || args.length !== argCount[command]) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const data = read(args[0]);
  const result = command === 'generate' ? generateSkeleton(data) : command === 'edit' ? editSkeleton(data, read(args[1])) : validateSkeleton(data);
  if (!result.ok) {
    console.error(json(result).trimEnd());
    process.exitCode = 1;
    return;
  }
  if (command === 'validate') console.log(json(result).trimEnd());
  else {
    const target = args.at(-1);
    fs.writeFileSync(target, command === 'svg' ? svg(data) : json(result.skeleton));
    console.log(json({ok: true, target, metrics: result.skeleton?.metrics ?? result.metrics,
      diagnostics: result.skeleton?.diagnostics ?? result.diagnostics}).trimEnd());
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(json({ok: false, diagnostics: [{code: 'cli_error', message: error.message}]}).trimEnd());
  process.exitCode = 2;
}
