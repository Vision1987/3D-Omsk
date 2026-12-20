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

// 2.1: все курируемые лендмарки покрыты определениями моделей
const curated = curatedNameSet();
const curatedFeatures = geojson.features.filter(
  (f) => f.properties.name && curated.has(f.properties.name.toLowerCase())
);
assert.equal(curatedFeatures.length, 20, 'в данных 20 курируемых лендмарков');
for (const f of curatedFeatures) {
  assert.ok(LANDMARK_MODELS[String(f.properties['@id'])], `модель для ${f.properties.name}`);
}
console.log(`покрытие: ${curatedFeatures.length}/${curatedFeatures.length} курируемых лендмарков имеют определения моделей`);

const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curated);
const engine = new NullEngine();
const scene = new Scene(engine);
const city = await new CityBuilder(scene, { records, projection }).build();

// 2.2: меши лендмарков, детализация
assert.equal(city.landmarkMeshes.length, 20);
for (const m of city.landmarkMeshes) {
  const tris = m.getTotalIndices() / 3;
  assert.ok(tris >= 2000, `${m.name}: ${tris} треугольников (нужно >= 2000)`);
}
console.log('детализация:', city.landmarkMeshes.map((m) => `${m.metadata.record.name.split(' ')[0]}=${m.getTotalIndices() / 3}`).join(', '));

// 3.1: нет дублей в тайлах, баланс записей
const landmarkIds = new Set(Object.keys(LANDMARK_MODELS));
const inWallTiles = new Set(city.tileMeshes
  .filter((m) => m.metadata.part === 'wall')
  .flatMap((m) => m.metadata.records.map((r) => r.id))).size;
const inRoofTiles = new Set(city.tileMeshes
  .filter((m) => m.metadata.part === 'roof')
  .flatMap((m) => m.metadata.records.map((r) => r.id))).size;
assert.equal(inWallTiles + city.landmarkMeshes.length, records.length, 'стены в тайлах + лендмарки = всего записей');
assert.equal(inRoofTiles, inWallTiles, 'крыши в тайлах = стены в тайлах');
for (const m of city.tileMeshes) {
  assert.ok(m.metadata.records.every((r) => !landmarkIds.has(r.id)), 'лендмарки не экструдированы в тайлы');
}
console.log('баланс: стены в тайлах', inWallTiles, '+ крыши', inRoofTiles, `+ лендмарки ${city.landmarkMeshes.length} =`, records.length);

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
console.log(`picking: ${city.landmarkMeshes.length}/${city.landmarkMeshes.length} лучей разрешили свои лендмарки`);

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

// Архитектурная ночная подсветка лендмарков.
const landmarkNightMeshes = [];
const washMat = scene.getMaterialByName('mat_landmark_wash');
const radialMat = scene.getMaterialByName('mat_landmark_glow');
assert.ok(washMat && radialMat, 'материалы архитектурной подсветки созданы');
for (const mat of [washMat, radialMat]) {
  assert.equal(mat.alphaMode, 1, `${mat.name}: additive blending (ALPHA_ADD)`);
  assert.equal(mat.transparencyMode, 2, `${mat.name}: прозрачный проход`);
  assert.equal(mat.disableDepthWrite, true, `${mat.name}: без записи глубины`);
  assert.equal(mat.disableLighting, true, `${mat.name}: unlit`);
  assert.ok(mat.diffuseTexture, `${mat.name}: процедурная текстура-множитель`);
  assert.ok(city.nightGlow.materials.has(mat), `${mat.name}: зарегистрирован в NightGlow`);
}
for (const key of ['lm_walls', 'lm_gold', 'lm_glass', 'lm_stone', 'lm_wood']) {
  const mat = scene.getMaterialByName(key);
  assert.ok(mat && city.nightGlow.materials.has(mat), `${key}: материал в NightGlow`);
}
for (const m of city.landmarkMeshes) {
  const glow = m.metadata.nightGlow;
  assert.ok(glow?.washMesh && glow?.glowMesh, `${m.metadata.record.name}: wash + ореол/пятно`);
  assert.equal(glow.washMesh.parent, m, 'wash привязан к модели лендмарка');
  assert.equal(glow.glowMesh.parent, m, 'свечение привязано к модели лендмарка');
  assert.equal(glow.washMesh.isPickable, false, 'wash не пикается');
  assert.equal(glow.glowMesh.isPickable, false, 'свечение не пикается');
  assert.ok(city.nightGlow.meshes.has(glow.washMesh), 'wash зарегистрирован в NightGlow');
  assert.ok(city.nightGlow.meshes.has(glow.glowMesh), 'свечение зарегистрировано в NightGlow');
  landmarkNightMeshes.push(glow.washMesh, glow.glowMesh);
}
assert.equal(landmarkNightMeshes.length, city.landmarkMeshes.length * 2, 'лендмарки × (wash + свечение)');
assert.ok(landmarkNightMeshes.every((m) => !m.isEnabled()), 'днём архитектурная подсветка скрыта');

// 3.1/3.3: слой зданий и день/ночь с лендмарками
city.layers.buildings.setEnabled(false);
assert.ok(city.landmarkMeshes.every((m) => !m.isEnabled()), 'лендмарки скрыты со слоем зданий');
city.layers.buildings.setEnabled(true);
assert.ok(city.landmarkMeshes.every((m) => m.isEnabled()), 'лендмарки возвращены');

const dayNight = new DayNightCycle(scene, city);
dayNight.init();
dayNight.setTimeOfDay(0.1); // ночь
assert.ok(landmarkNightMeshes.every((m) => m.isEnabled()), 'ночью подсветка лендмарков включена');
assert.ok(washMat.emissiveColor.r > 0.8 && washMat.alpha > 0.9, 'ночью wash светится');
assert.ok(radialMat.emissiveColor.r > 0.8 && radialMat.alpha > 0.9, 'ночью пятно/ореол светятся');
const goldMat = scene.getMaterialByName('lm_gold');
const glassMat = scene.getMaterialByName('lm_glass');
const wallsMat = scene.getMaterialByName('lm_walls');
assert.ok(goldMat.emissiveColor.r > 0.8, 'ночью купола/золото подсвечены');
assert.ok(glassMat.emissiveColor.r > 0.8, 'ночью стёкла лендмарков светятся');
assert.ok(wallsMat.emissiveColor.r > 0.15, 'ночью стены лендмарков подсвечены');
assert.equal(wallsMat.alpha, 1, 'твёрдые материалы лендмарков не становятся прозрачными');
city.layers.buildings.setEnabled(false);
assert.ok(landmarkNightMeshes.every((m) => !m.isEnabled()), 'слой зданий скрывает подсветку');
city.layers.buildings.setEnabled(true);
assert.ok(landmarkNightMeshes.every((m) => m.isEnabled()), 'возврат слоя показывает подсветку');
assert.equal(
  scene.lights.filter((l) => l.getClassName() === 'PointLight' || l.getClassName() === 'SpotLight').length,
  0,
  'архитектурная подсветка не создаёт PointLight/SpotLight'
);
dayNight.setTimeOfDay(0.65); // день
assert.ok(landmarkNightMeshes.every((m) => !m.isEnabled()), 'днём подсветка снова скрыта');
assert.equal(washMat.emissiveColor.r, 0, 'днём эмиссия wash 0');
assert.equal(goldMat.emissiveColor.r, 0, 'днём эмиссия золота 0');
dayNight.setTimeOfDay(0.1);
assert.ok(landmarkNightMeshes.every((m) => m.isEnabled()), 'повторная ночь снова включает подсветку');
dayNight.setTimeOfDay(0.65);
assert.ok(landmarkNightMeshes.every((m) => !m.isEnabled()), 'возврат в день снова выключает подсветку');
console.log(`подсветка лендмарков: ${landmarkNightMeshes.length} мешей (wash + пятно/ореол), день↔ночь OK`);
console.log('слои и день/ночь: без ошибок');

engine.dispose();
console.log('OK: лендмарки прошли проверку');
