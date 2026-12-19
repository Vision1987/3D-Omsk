import fs from 'node:fs';
import { createProjection } from '../../src/data/projection.js';
import { buildBuildingRecords } from '../../src/data/buildingModel.js';
import { curatedNameSet } from '../../src/data/landmarks.js';
import { analyzeFacadeLayout, simplifyRingXZ, openRingXZ } from '../../src/city/series/facadeLayout.js';
import { getTemplateByKey, resolveSeriesTemplate } from '../../src/city/series/seriesTemplates.js';
import { resolveSeriesForRecord } from '../../src/city/materialResolver.js';
import { OmskBuildingMaterialPool } from '../../scripts/OmskBuildingMaterialPool.ts';
import { resolveOmskBuildingTexture } from '../../scripts/omskSeriesMapper.ts';
const gj = JSON.parse(fs.readFileSync('public/data/omsk_buildings.geojson', 'utf8'));
const projection = createProjection(gj.features);
const records = buildBuildingRecords(gj, projection, curatedNameSet());
const r = records.find((x) => x.id === 'way/31634306');
const outer = r.polygons[0].outer;
const simplified = simplifyRingXZ(openRingXZ(outer));
console.log('outer pts', outer.length, 'simplified', simplified.length, simplified.map(p=>[+p.x.toFixed(1), +p.z.toFixed(1)]));
const tpl = getTemplateByKey('brick_khrush');
const layout = analyzeFacadeLayout({ id:r.id, outer, holes:[] }, tpl);
console.log('layout eligible', layout.eligible, layout.reason, 'ring', layout.ring?.length, 'edges', layout.edges?.length, 'facades', layout.facades, 'ends', layout.ends, 'frame', layout.frame && {W:+layout.frame.W.toFixed(1), D:+layout.frame.D.toFixed(1)});
console.log('edges summary:', layout.edges.map(e => ({len:+e.length.toFixed(1), bays:e.bays, isFacade:e.isFacade, along:+e.alongMain.toFixed(2)})));
// test template resolve for stalin sets
for (const ts of ['stalin_brick_stucco_204','stalin_brick_stucco_405']) {
  const probe = { id:'x', floors:5, height:14, type:'apartments', feature:{properties:{}}, facadeMaterial:null, roofMaterial:null, seriesSidecar:null };
  const s = resolveSeriesForRecord({ ...probe, seriesSidecar: { textureSetId: ts, mapperCanonical:'1-204', family:'1-204', seriesRaw:'1-204' } });
  const t = resolveSeriesTemplate(probe, s);
  console.log('probe', ts, s?.textureSetId, t?.template?.key);
}
