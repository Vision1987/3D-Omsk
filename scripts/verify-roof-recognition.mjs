/**
 * Headless-проверка sidecar распознавания кровель (Esri World Imagery).
 * Запуск: node scripts/verify-roof-recognition.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import {
  resolveBuildingMaterials, resolveAutoChannelMaterial,
} from '../src/city/materialResolver.js';
import {
  buildBuildingRecords, applyRoofRecognition,
} from '../src/data/buildingModel.js';
import { createProjection } from '../src/data/projection.js';
import { curatedNameSet } from '../src/data/landmarks.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { loadRoofRecognition, ROOFS_URL } from '../src/data/OsmLoader.js';

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const roofIds = new Set(manifest.materials.filter((m) => m.channel === 'roof').map((m) => m.id));
const sidecarPath = new URL('../public/data/omsk_roofs.json', import.meta.url);
const roofData = JSON.parse(readFileSync(sidecarPath, 'utf8'));

// 1. Структура и происхождение sidecar
assert.equal(roofData.version, 1);
assert.match(String(roofData.source), /Esri/i);
assert.ok(roofData.attribution && roofData.attribution.length > 10, 'есть атрибуция источника');
assert.ok(roofData.buildings && typeof roofData.buildings === 'object', 'buildings — объект');
const entries = Object.entries(roofData.buildings);
assert.ok(entries.length > 10000, `распознано достаточно зданий (${entries.length})`);
assert.equal(roofData.count, entries.length, 'count совпадает с числом записей');
assert.equal(roofData.stats?.recognized, entries.length, 'stats.recognized совпадает');
assert.ok(roofData.stats?.features >= entries.length, 'stats.features >= распознанных');

for (const [id, hit] of entries) {
  assert.ok(roofIds.has(hit.material), `${id}: материал ${hit.material} существует в каталоге кровель`);
  assert.ok(typeof hit.confidence === 'number' && hit.confidence > 0 && hit.confidence <= 1, `${id}: confidence`);
  assert.match(String(hit.color), /^#[0-9a-fA-F]{6}$/, `${id}: цвет #RRGGBB`);
}
const materialStats = roofData.stats.materials || {};
for (const id of Object.keys(materialStats)) assert.ok(roofIds.has(id), `stats.materials: ${id} существует`);
assert.ok(Object.keys(materialStats).length >= 8, `в sidecar используется широкая палитра (${Object.keys(materialStats).length} материалов)`);
console.log(`sidecar: ${entries.length}/${roofData.stats.features} зданий, материалов ${Object.keys(materialStats).length}`);

// 2. Загрузчик OsmLoader устойчив к наличию/отсутствию файла
const realFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => roofData });
  const loaded = await loadRoofRecognition(ROOFS_URL);
  assert.equal(loaded?.version, 1, 'loadRoofRecognition загружает sidecar');
  assert.ok(loaded.buildings, 'загружены buildings');
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  const missing = await loadRoofRecognition(ROOFS_URL);
  assert.equal(missing, null, 'отсутствующий sidecar → null');
} finally {
  globalThis.fetch = realFetch;
}

// 3. Приоритет распознанной кровли в резолвере
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});
const base = {
  id: 'test/recognized/1', type: 'house', category: 'residential',
  feature: { properties: { 'roof:material': 'metal' } },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedRoofMaterial: 'roof_metal_blue', recognizedRoofConfidence: 0.8, recognizedRoofColor: '#204080',
};
const resolved = resolveBuildingMaterials(base, catalog);
assert.equal(resolved.roofMaterial, 'roof_metal_blue', 'распознанная кровля важнее OSM-тега и типа');
assert.equal(resolveAutoChannelMaterial({ ...base, roofOverride: 'roof_metal_green' }, 'roof', catalog), 'roof_metal_blue');
resolved.roofOverride = 'roof_metal_green';
resolveBuildingMaterials(resolved, catalog);
assert.equal(resolved.roofMaterial, 'roof_metal_green', 'ручной выбор важнее распознанной кровли');

// 4. Реальная выгрузка + sidecar
const geojson = JSON.parse(readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8'));
const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curatedNameSet());
const applied = applyRoofRecognition(records, roofData);
assert.ok(applied > 10000, `распознавание применено к ${applied} записям`);
assert.equal(applied, entries.length, 'все записи sidecar нашли свои здания');
const known = records.find((r) => roofData.buildings[r.id] && !LANDMARK_MODELS[r.id]);
assert.ok(known, 'есть обычное здание с распознанной кровлей');
assert.equal(known.recognizedRoofMaterial, roofData.buildings[known.id].material);
assert.equal(resolveBuildingMaterials(known, catalog).roofMaterial, known.recognizedRoofMaterial, 'авто-кровля берётся из снимка');
let landmarksWithRoof = 0;
for (const r of records) {
  if (LANDMARK_MODELS[r.id]) {
    resolveBuildingMaterials(r, catalog);
    if (r.roofMaterial !== null) landmarksWithRoof++;
  }
}
assert.equal(landmarksWithRoof, 0, 'лендмарки не получают распознанную массовую кровлю');
console.log(`применено к ${applied} записям, приоритет и лендмарки корректны`);

engine.dispose();
console.log('OK: распознавание кровель прошло headless-проверку');
