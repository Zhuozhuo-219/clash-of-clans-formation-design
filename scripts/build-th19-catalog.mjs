import fs from 'node:fs';
const base=JSON.parse(fs.readFileSync('data/catalog.json','utf8'));
const delta=JSON.parse(fs.readFileSync('data/th19/update-2026-11-16.json','utf8'));
const out=structuredClone(base);
out.schema='th19-catalog-0.1';out.target='CN-TH19';out.as_of=delta.researched_as_of;out.base_catalog='data/catalog.json';out.update_source='data/th19/update-2026-11-16.json';out.source_scope='official_international_patch_pending_CN_check';
for(const p of delta.placement_changes){
 const o=out.objects.find(o=>o.id===p.id);
 if(!o||o.max!==p.previous_count)throw new Error('Base TH18 count drift for '+p.id);
 o.max=p.count;
}
for(const entity of delta.added_objects){
 if(out.objects.some(o=>o.id===entity.id))throw new Error('Duplicate '+entity.id);
 const {combat,merge,mechanic,note,max_level,unlock_town_hall,name_cn_aliases,...geometry}=entity;
 out.objects.push(geometry);
}
out.th19_wall_max_level=20;out.th19_wall_level_20_limit=150;
out.note='Geometry-only TH19 catalog; derived from TH18 and official 2026-11-16 delta; CN dimensions not client verified.';
fs.mkdirSync('data/th19',{recursive:true});
fs.writeFileSync('data/th19/catalog.json',JSON.stringify(out,null,2)+'\n');
fs.writeFileSync('src/catalog.th19.generated.mjs',
 '// GENERATED from data/th19/catalog.json; run `npm run sync:th19` after TH19 update changes.\n'+
 'export const TH19_CATALOG_RECORDS = '+JSON.stringify(out.objects)+';\n'+
 'export const TH19_CAT = Object.fromEntries(TH19_CATALOG_RECORDS.map(o=>[o.id,o]));\n');
console.log('Generated TH19 catalog:',out.objects.length,'types,',out.objects.find(o=>o.id==='wall').max,'wall segments');
