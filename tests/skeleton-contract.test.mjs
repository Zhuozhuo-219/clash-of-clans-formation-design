import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRng,validateSkeletonConfig} from '../src/skeleton/index.mjs';
const example=JSON.parse(fs.readFileSync(new URL('../examples/skeleton/preferences-v0.1.json',import.meta.url)));
test('skeleton config example follows v0.1 contract',()=>assert.deepEqual(validateSkeletonConfig(example),{ok:true,errors:[]}));
test('config rejects bad wall budget, map and shapes',()=>{
 const bad=structuredClone(example);bad.constraints.wall_budget=351;bad.preferences.core_offset=[1,0];bad.map.width=45;
 const r=validateSkeletonConfig(bad);assert.equal(r.ok,false);assert.ok(r.errors.length>=3);
});
test('the same seed gives the same random sequence',()=>{
 assert.deepEqual(Array.from({length:100},createRng(20261205)),Array.from({length:100},createRng(20261205)));
 assert.notDeepEqual(Array.from({length:20},createRng(1)),Array.from({length:20},createRng(2)));
 assert.throws(()=>createRng(-1));
});
