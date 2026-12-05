import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {TH19_CAT,TH19_CATALOG_RECORDS} from '../src/catalog.th19.generated.mjs';
import {CAT as TH18_CAT} from '../src/catalog.generated.mjs';
const delta=JSON.parse(fs.readFileSync(new URL('../data/th19/update-2026-11-16.json',import.meta.url)));
const th19=JSON.parse(fs.readFileSync(new URL('../data/th19/catalog.json',import.meta.url)));
test('TH19 generated catalog equals versioned JSON',()=>assert.deepEqual(TH19_CATALOG_RECORDS,th19.objects));
test('TH18 catalog is not mutated and TH19 counts follow official changes',()=>{
 assert.equal(TH18_CAT.wall.max,325); assert.equal(TH19_CAT.wall.max,350);
 assert.equal(TH19_CAT.air_defense.max,5); assert.equal(TH19_CAT.spring_trap.max,10);
 for(const id of ['archer_tower','scattershot'])assert.equal(TH19_CAT[id].max,0);
 for(const id of ['firecracker_tower','spiky_tower'])assert.equal(TH19_CAT[id].max,2);
 assert.equal(TH19_CAT.guardian_shrine.max,1); assert.equal(TH19_CAT.squad_barracks.max,1);
 assert.equal(th19.th19_wall_level_20_limit,150);
});
test('TH19 overlay records valid merge and separates level changes from counts',()=>{
 const merged=delta.added_objects.find(x=>x.id==='firecracker_tower');
 assert.deepEqual(merged.merge.consumes.map(x=>x.id),['archer_tower','scattershot']);
 assert.equal(delta.level_changes.traps.skeleton_trap,6);
 assert.equal(TH19_CAT.skeleton_trap.max,TH18_CAT.skeleton_trap.max);
 assert.equal(delta.level_changes.traps.air_bomb,14);
 for(const o of TH19_CATALOG_RECORDS){assert.ok(Number.isInteger(o.max)&&o.max>=0);assert.ok(Number.isInteger(o.w)&&o.w>0);assert.ok(Number.isInteger(o.h)&&o.h>0);}
});
