import {GRID} from './topology.mjs';
import {generateSkeleton} from './skeleton/index.mjs';
import {gridPoint} from './skeleton/rasterize.mjs';

const $ = id => document.getElementById(id);
const scalarPreferences = ['symmetry', 'nesting', 'openness', 'irregularity'];
const choices = ['symmetry_mode', 'compartment_style'];

function projectBoard(diamond) {
  const board = $('skeleton-board');
  const frame = $('skeleton-map');
  const a = Math.SQRT1_2;
  const half = GRID * a;
  board.setAttribute('viewBox', diamond ? `${-half - 5} -5 ${2 * half + 10} ${2 * half + 10}` : `-5 -5 ${GRID + 10} ${GRID + 10}`);
  frame.setAttribute('transform', diamond ? `matrix(${a} ${a} ${-a} ${a} 0 0)` : 'matrix(1 0 0 1 0 0)');
  for (const [name, x, y] of [
    ['origin', diamond ? 0 : 1.7, -2.2],
    ['x', diamond ? half + 2.5 : GRID + 2.5, diamond ? half : 0],
    ['y', diamond ? -half - 2.5 : 0, diamond ? half : GRID + 2.5],
  ]) {
    const label = $(`skeleton-${name}-label`);
    label.setAttribute('x', x);
    label.setAttribute('y', y);
  }
}

function drawSkeleton(skeleton) {
  $('skeleton-walls').setAttribute('d', skeleton.wall_cells.map(([x, y]) => `M${x + 0.07},${y + 0.07}h.86v.86h-.86z`).join(' '));
  const positions = new Map(skeleton.wall_graph.vertices.map(vertex => [vertex.id, gridPoint(vertex.position)]));
  const openings = skeleton.wall_graph.edges.filter(edge => edge.kind === 'opening').map(edge => {
    const [x, y] = positions.get(edge.from);
    const [endX, endY] = positions.get(edge.to);
    return `M${x + 0.5},${y + 0.5}L${endX + 0.5},${endY + 0.5}`;
  });
  $('skeleton-openings').setAttribute('d', openings.join(' '));
  const metrics = skeleton.metrics;
  const stats = $('skeleton-stats');
  stats.textContent = `墙格 ${metrics.wall_count} / ${skeleton.constraints.wall_budget} · 封闭子块 ${metrics.compartment_count} · 包围深度 ${metrics.enclosure_depth} · 自由端 ${metrics.free_ends} · 实际对称率 ${Math.round(metrics.symmetry.rate * 100)}%`;
  stats.hidden = false;
}

function describeDiagnostic(diagnostic) {
  const {code, target, actual} = diagnostic;
  switch (code) {
    case 'insufficient_wall_budget': return `墙量上限 ${diagnostic.wall_budget} 段偏低，当前参数尝试的最小候选需要 ${diagnostic.smallest_candidate} 段。`;
    case 'compartment_target_missed': return `封闭子块为 ${actual} 个，目标为 ${target.join('–')} 个。`;
    case 'nesting_target_missed': return `实际生成 ${actual} 个计划中的嵌套包围，目标为 ${target} 个。`;
    case 'open_partition_target_missed': return `实际生成 ${actual} 个开放隔断，目标为 ${target} 个。`;
    case 'resized_candidate': return '已选用尺寸更小的候选骨架。';
    default: return diagnostic.message;
  }
}

export async function initSkeletonPanel() {
  const form = $('skeleton-form');
  const preset = $('skeleton-preset');
  const feedback = $('skeleton-feedback');
  const setFeedback = (text, tone = '') => {
    feedback.textContent = text;
    feedback.dataset.tone = tone;
    feedback.hidden = !text;
  };
  setFeedback('正在载入预设…');
  const presets = new Map(await Promise.all([...preset.options].map(async option => {
    const url = new URL(`../examples/skeleton/${option.value}.json`, import.meta.url);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to load ${option.value}: ${response.status}`);
    return [option.value, await response.json()];
  })));

  const field = name => form.elements.namedItem(name);
  const read = name => field(name).valueAsNumber;
  const numberFields = [...form.querySelectorAll('input[type="number"]')];
  const sliders = [...form.querySelectorAll('input[type="range"]')];
  const sliderLabels = sliders.map(input => document.querySelector(`output[for="${input.id}"]`));
  let frame;
  let hasPreview = false;

  function refresh() {
    const invalid = numberFields.filter(input => !input.validity.valid);
    const min = read('min_compartments');
    const max = read('max_compartments');
    for (const input of numberFields) {
      const invalidRange = min > max && ['min_compartments', 'max_compartments'].includes(input.name);
      input.setAttribute('aria-invalid', String(invalid.includes(input) || invalidRange));
    }
    const fail = message => setFeedback(message + (hasPreview ? ' 当前显示上次有效的骨架。' : ''), 'error');
    if (invalid.length) {
      const {min, max, labels: [label]} = invalid[0];
      fail(`请将「${label.textContent.trim()}」设为 ${min}–${max} 之间的整数。`);
      return;
    }
    if (min > max) {
      fail('最少封闭子块不能大于最多封闭子块。');
      return;
    }

    const config = {...presets.get(preset.value), seed: read('seed'), constraints: {wall_budget: read('wall_budget')}, preferences: {
      ...Object.fromEntries(scalarPreferences.map(name => [name, read(name)])),
      ...Object.fromEntries(choices.map(name => [name, field(name).value])),
      compartment_count: [min, max],
      core_offset: [read('offset_x'), read('offset_y')],
    }};
    const result = generateSkeleton(config);
    if (!result.ok) {
      fail(result.diagnostics.map(describeDiagnostic).join(' '));
      return;
    }
    drawSkeleton(result.skeleton);
    hasPreview = true;
    setFeedback(result.skeleton.diagnostics.map(describeDiagnostic).join(' '), 'notice');
  }

  function queueRefresh() {
    sliders.forEach((slider, index) => { sliderLabels[index].value = slider.valueAsNumber.toFixed(2); });
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(refresh);
  }

  function applyPreset() {
    const {seed, preferences, constraints} = presets.get(preset.value);
    const fields = {seed, wall_budget: constraints.wall_budget,
      min_compartments: preferences.compartment_count[0], max_compartments: preferences.compartment_count[1],
      offset_x: preferences.core_offset[0], offset_y: preferences.core_offset[1]};
    for (const name of [...scalarPreferences, ...choices]) fields[name] = preferences[name];
    for (const [name, value] of Object.entries(fields)) field(name).value = value;
    queueRefresh();
  }

  $('skeleton-grid').setAttribute('d', Array.from({length: GRID - 1}, (_, i) => `M${i + 1},0v${GRID}M0,${i + 1}h${GRID}`).join(' '));
  projectBoard(true);
  const views = [...document.querySelectorAll('[data-skeleton-view]')];
  for (const button of views) {
    button.addEventListener('click', () => {
      projectBoard(button.dataset.skeletonView === 'diamond');
      for (const option of views) {
        option.classList.toggle('active', option === button);
        option.setAttribute('aria-pressed', String(option === button));
      }
    });
  }
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', event => { if (event.target !== preset) queueRefresh(); });
  preset.addEventListener('change', applyPreset);
  form.querySelector('fieldset').disabled = false;
  applyPreset();
}
