/**
 * Headless-проверка детальных моделей лендмарков (задачи 1.1–3.3, спека landmark-models).
 * Запуск: node scripts/verify-landmarks.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Ray } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords } from '../src/data/buildingModel.js';
import { curatedNameSet, derivePoi } from '../src/data/landmarks.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { Markers } from '../src/ui/Markers.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';

const geojson = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);

// 2.1: все 12 курируемых покрыты определениями моделей
const curated = curatedNameSet();
const curatedFeatures = geojson.features.filter(
  (f) => f.properties.name && curated.has(f.properties.name.toLowerCase())
);
assert.equal(curatedFeatures.length, 12, 'в данных 12 курируемых лендмарков');
for (const f of curatedFeatures) {
  assert.ok(LANDMARK_MODELS[String(f.properties['@id'])], `модель для ${f.properties.name}`);
}
console.log('покрытие: 12/12 курируемых лендмарков имеют определения моделей');

const projection = createProjection(geojson.features);
const records = buildBuildingRecords(geojson, projection, curated);
const engine = new NullEngine();
const scene = new Scene(engine);
const city = await new CityBuilder(scene, { records, projection }).build();

// 2.2: 12 мешей, детализация
assert.equal(city.landmarkMeshes.length, 12);
for (const m of city.landmarkMeshes) {
  const tris = m.getTotalIndices() / 3;
  assert.ok(tris >= 2000, `${m.name}: ${tris} треугольников (нужно >= 2000)`);
}
console.log('детализация:', city.landmarkMeshes.map((m) => `${m.metadata.record.name.split(' ')[0]}=${m.getTotalIndices() / 3}`).join(', '));

// 3.1: нет дублей в тайлах, баланс записей
const landmarkIds = new Set(Object.keys(LANDMARK_MODELS));
const inWallTiles = city.tileMeshes
  .filter((m) => m.metadata.part === 'wall')
  .reduce((s, m) => s + m.metadata.records.length, 0);
const inRoofTiles = city.tileMeshes
  .filter((m) => m.metadata.part === 'roof')
  .reduce((s, m) => s + m.metadata.records.length, 0);
assert.equal(inWallTiles + city.landmarkMeshes.length, records.length, 'стены в тайлах + лендмарки = всего записей');
assert.equal(inRoofTiles, inWallTiles, 'крыши в тайлах = стены в тайлах');
for (const m of city.tileMeshes) {
  assert.ok(m.metadata.records.every((r) => !landmarkIds.has(r.id)), 'лендмарки не экструдированы в тайлы');
}
console.log('баланс: стены в тайлах', inWallTiles, '+ крыши', inRoofTiles, '+ лендмарки 12 =', records.length);

// 2.2: размещение — центр футпринта, база на земле, высота
function footprintCenter(rec) {
  const ring = rec.polygons[0].outer;
  let bestLen = -1, angle = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len > bestLen) { bestLen = len; angle = Math.atan2(b.z - a.z, b.x - a.x); }
  }
  const ax = Math.cos(angle), az = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of ring) {
    const u = p.x * ax + p.z * az, v = -p.x * az + p.z * ax;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  const midU = (minU + maxU) / 2, midV = (minV + maxV) / 2;
  return { x: midU * ax - midV * az, z: midU * az + midV * ax };
}
for (const m of city.landmarkMeshes) {
  const rec = m.metadata.record;
  const fc = footprintCenter(rec);
  const bb = m.getBoundingInfo().boundingBox;
  const cx = (bb.minimumWorld.x + bb.maximumWorld.x) / 2;
  const cz = (bb.minimumWorld.z + bb.maximumWorld.z) / 2;
  assert.ok(Math.hypot(cx - fc.x, cz - fc.z) < 6, `${rec.name}: центр модели у центра футпринта`);
  assert.ok(Math.abs(bb.minimumWorld.y) < 0.6, `${rec.name}: база на земле`);
  const H = LANDMARK_MODELS[rec.id].height;
  assert.ok(bb.maximumWorld.y <= H * 1.15 + 1 && bb.maximumWorld.y >= H * 0.8, `${rec.name}: высота ~${H}`);
  assert.equal(rec.height, H, 'record.height = курируемая высота');
}
console.log('размещение: центры футпринтов, база, высоты OK');

// 3.2: picking лучом в модель разрешает запись лендмарка
const predicate = (m) => m.isPickable && (m.metadata?.buildingTile || m.metadata?.landmark);
for (const m of city.landmarkMeshes) {
  const rec = m.metadata.record;
  const fc = footprintCenter(rec);
  const ray = new Ray(new Vector3(fc.x, 500, fc.z), new Vector3(0, -1, 0), 2000);
  const pick = scene.pickWithRay(ray, predicate);
  assert.ok(pick?.hit, `${rec.name}: луч попадает в модель`);
  const resolved = pick.pickedMesh.metadata?.landmark
    ? pick.pickedMesh.metadata.record
    : CityBuilder.resolveFace(pick.pickedMesh, pick.faceId);
  assert.equal(resolved.id, rec.id, `${rec.name}: picking разрешает запись`);
}
console.log('picking: 12/12 лучей разрешили свои лендмарки');

// Маркеры над верхом моделей
const poi = derivePoi(records);
const markers = new Markers(scene, poi, city.layers.markers);
markers.create();
for (const m of city.landmarkMeshes) {
  const rec = m.metadata.record;
  const marker = markers.markers.find((mk) => mk.mesh.metadata.record.id === rec.id);
  assert.ok(marker, `${rec.name}: POI-маркер есть`);
  const top = m.getBoundingInfo().boundingBox.maximumWorld.y;
  assert.ok(marker.baseY > top, `${rec.name}: маркер (${marker.baseY.toFixed(1)}) выше модели (${top.toFixed(1)})`);
}
console.log('маркеры: над верхом моделей');

// 3.1/3.3: слой зданий и день/ночь с лендмарками
city.layers.buildings.setEnabled(false);
assert.ok(city.landmarkMeshes.every((m) => !m.isEnabled()), 'лендмарки скрыты со слоем зданий');
city.layers.buildings.setEnabled(true);
assert.ok(city.landmarkMeshes.every((m) => m.isEnabled()), 'лендмарки возвращены');
const dayNight = new DayNightCycle(scene, city);
dayNight.init();
dayNight.setTimeOfDay(0.1);
dayNight.setTimeOfDay(0.65);
console.log('слои и день/ночь: без ошибок');

engine.dispose();
console.log('OK: лендмарки прошли проверку');
