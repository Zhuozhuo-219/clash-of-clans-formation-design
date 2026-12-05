/**
 * Config contract only. Does NOT generate a wall skeleton.
 * The implementation planned in docs/skeleton-generator-v0.1.md should call this first.
 */
export const SKELETON_CONFIG_FORMAT = 'coc-skeleton-config-v0.1';
const UNIT_KEYS = ['symmetry', 'nesting', 'openness', 'irregularity'];
export function validateSkeletonConfig(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {ok:false,errors:['config must be a JSON object']};
  }
  if (input.format !== SKELETON_CONFIG_FORMAT) errors.push('unsupported config format');
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) errors.push('seed must be a uint32');
  if (input.townHall !== 19) errors.push('townHall must be 19 for this preset');
  if (input.map?.width !== 44 || input.map?.height !== 44) errors.push('map must be 44x44');
  const budget = input.constraints?.wall_budget;
  if (!Number.isInteger(budget) || budget < 0 || budget > 350) errors.push('wall_budget must be 0..350');
  const p = input.preferences;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return {ok:false,errors:[...errors,'preferences must be an object']};
  for(const name of UNIT_KEYS) if (typeof p[name] !== 'number' || !Number.isFinite(p[name]) || p[name] < 0 || p[name] > 1) errors.push(name+' must be 0..1');
  if(!['none','mirror','rotational'].includes(p.symmetry_mode)) errors.push('invalid symmetry_mode');
  if(!['large','mixed','small'].includes(p.compartment_style)) errors.push('invalid compartment_style');
  if(!Array.isArray(p.compartment_count) || p.compartment_count.length!==2 ||
     !p.compartment_count.every(n=>Number.isInteger(n)&&n>=1&&n<=30) ||
     p.compartment_count[0]>p.compartment_count[1])errors.push('compartment_count must be [min,max], each 1..30');
  if(!Array.isArray(p.core_offset) || p.core_offset.length!==2 ||
     !p.core_offset.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=-0.5&&n<=0.5)) errors.push('core_offset must have two numbers in [-0.5,0.5]');
  return {ok:errors.length===0,errors};
}
