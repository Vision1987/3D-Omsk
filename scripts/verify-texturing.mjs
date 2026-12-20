/**
 * Headless-проверка слитых тайлов и извлечения зданий (задачи 4.1–4.2).
 * Запуск: node scripts/verify-texturing.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Ray, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { Picker } from '../src/interaction/Picker.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords } from '../src/data/buildingModel.js';
import { curatedNameSet } from '../src/data/landmarks.js';

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});

const geojson = JSON.parse(readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8'));
const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curatedNameSet());
const city = await new CityBuilder(scene, { records, projection, materialCatalog: catalog }).build();

const regular = records.filter((r) => !LANDMARK_MODELS[r.id]);
const landmarkIds = new Set(Object.keys(LANDMARK_MODELS));
const wallMeshes = city.tileMeshes.filter((m) => m.metadata.part === 'wall');
const roofMeshes = city.tileMeshes.filter((m) => m.metadata.part === 'roof');
console.log('материальные бакеты: стен', wallMeshes.length, '| крыш', roofMeshes.length, '| зданий', regular.length);

// 4.1: все обычные здания ровно по разу в стенах и крыше, лендмарков в тайлах нет
const wallIds = wallMeshes.flatMap((m) => m.metadata.records.map((r) => r.id));
const roofIds = roofMeshes.flatMap((m) => m.metadata.records.map((r) => r.id));
assert.equal(wallIds.length, regular.length, 'стеновые бакеты содержат все обычные здания');
assert.equal(roofIds.length, regular.length, 'кровельные бакеты содержат все обычные здания');
assert.equal(new Set(wallIds).size, wallIds.length, 'в стенах нет дублей записей');
assert.equal(new Set(roofIds).size, roofIds.length, 'в крышах нет дублей записей');
assert.equal(new Set(wallIds).size, new Set(roofIds).size, 'множества записей стен и крыш совпадают');
assert.ok(wallIds.every((id) => !landmarkIds.has(id)), 'лендмарки не попали в стеновые тайлы');
assert.ok(roofIds.every((id) => !landmarkIds.has(id)), 'лендмарки не попали в кровельные тайлы');

// Материалы бакетов соответствуют материалам записей
for (const m of city.tileMeshes) {
  assert.ok(m.material, `${m.name}: назначен материал`);
  assert.ok(m.metadata.buildingTile && m.metadata.starts.length === m.metadata.records.length, `${m.name}: metadata picking`);
  const r0 = m.metadata.records[0];
  const expected = m.metadata.part === 'wall'
    ? city.factory.getFacadeMaterial(r0)
    : m.metadata.part === 'roof'
      ? city.factory.getRoofMaterial(r0)
      : m.material; // seriesDetail: материал класса детали
  assert.equal(m.material, expected, `${m.name}: материал бакета соответствует записи`);
}

// Число мешей зависит от тайлов/материалов, а не от числа зданий
const tileKeys = new Set(regular.map((r) => `${Math.floor(r.centroid.x / 1000)}|${Math.floor(r.centroid.z / 1000)}`));
const maxBucketsPerTile = manifest.materials.filter((m) => m.channel === 'facade').length
  + manifest.materials.filter((m) => m.channel === 'roof').length + 2; // + серый примитив стен/крыши
assert.ok(city.tileMeshes.length <= tileKeys.size * maxBucketsPerTile,
  `мешей ${city.tileMeshes.length} <= тайлов ${tileKeys.size} × материалов ${maxBucketsPerTile}`);
assert.ok(city.tileMeshes.length < regular.length / 10, 'мешей на порядок меньше числа зданий');
console.log('группировка: тайлов', tileKeys.size, '× материалов ≤', maxBucketsPerTile, '→ мешей', city.tileMeshes.length);

// resolveFace для стен и крыши, picking лучом сверху
const picker = new Picker(scene, city, {});
let resolvedWall = 0, resolvedRoof = 0;
for (const m of city.tileMeshes) {
  m.metadata.records.forEach((r, i) => {
    const faceId = m.metadata.starts[i];
    assert.equal(CityBuilder.resolveFace(m, faceId).id, r.id, `${m.name}: resolveFace faceId ${faceId}`);
  });
  if (m.metadata.part === 'wall') resolvedWall++;
  else if (m.metadata.part === 'roof') resolvedRoof++;
}
assert.ok(resolvedWall > 0 && resolvedRoof > 0, 'resolveFace проверен на обоих типах мешей');

function pip(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const insideOwn = (r, x, z) =>
  r.polygons.some((p) => pip(x, z, p.outer) && !p.holes.some((h) => pip(x, z, h)));
const pickDown = (x, z) => scene.pickWithRay(
  new Ray(new Vector3(x, 2000, z), new Vector3(0, -1, 0), 5000),
  (m) => m.isPickable && m.metadata?.buildingTile
);
const sample = regular.find((r) => insideOwn(r, r.centroid.x, r.centroid.z)
  && wallMeshes.some((m) => m.metadata.records.length > 1 && m.metadata.records.includes(r)));
assert.ok(sample, 'найдено здание для проверки извлечения');
const hit = pickDown(sample.centroid.x, sample.centroid.z);
assert.ok(hit?.hit, 'луч сверху попадает в текстурированный тайл');
assert.equal(picker.resolvePick(hit)?.id, sample.id, 'picking разрешает запись (стена или крыша)');
const hitMesh = hit.pickedMesh;
assert.ok(['wall', 'roof'].includes(hitMesh.metadata.part), 'попавший меш — стена или крыша');
console.log('picking: resolveFace на всех записях, луч сверху попал в', hitMesh.metadata.part, 'здания', sample.id);

// 4.2: извлечение записи из обоих бакетов без дублей
const affectedBefore = city.tileMeshes.filter((m) => m.metadata.records.includes(sample));
assert.equal(affectedBefore.length, 2, 'запись присутствует в стеновом и кровельном бакетах');
let removedFaces = 0;
for (const m of affectedBefore) {
  const i = m.metadata.records.indexOf(sample);
  const starts = m.metadata.starts;
  const total = m.getTotalIndices() / 3;
  const end = i + 1 < starts.length ? starts[i + 1] : total;
  removedFaces += end - starts[i];
}
const facesBefore = city.tileMeshes.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
const uniqueBefore = new Set(city.tileMeshes.flatMap((m) => m.metadata.records.map((r) => r.id))).size;

const standalone = city.builder.detachRecord(sample);
assert.ok(standalone?.metadata?.editable, 'создан standalone-меш стен');
assert.ok(standalone.metadata.roofMesh, 'у standalone есть дочерняя крыша');
assert.ok(affectedBefore.every((m) => m.isDisposed()), 'оба затронутых бакета пересобраны');
assert.ok(city.tileMeshes.every((m) => !m.metadata.records.includes(sample)), 'записи нет ни в одном бакете тайла');

const facesAfter = city.tileMeshes.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
assert.equal(facesAfter, facesBefore - removedFaces, 'из тайлов удалены ровно грани стены и крыши записи');
const uniqueAfter = new Set(city.tileMeshes.flatMap((m) => m.metadata.records.map((r) => r.id))).size;
assert.equal(uniqueAfter, uniqueBefore - 1, 'уникальных зданий в тайлах стало на одно меньше');
const standaloneFaces = standalone.getTotalIndices() / 3 + standalone.metadata.roofMesh.getTotalIndices() / 3;
assert.equal(standaloneFaces, removedFaces, 'standalone содержит те же грани (без дублей и потерь)');

// picking standalone: стены и крыша разрешаются в запись
assert.equal(picker.resolvePick({ hit: true, pickedMesh: standalone, faceId: 0 })?.id, sample.id, 'picking стен standalone');
assert.equal(picker.resolvePick({ hit: true, pickedMesh: standalone.metadata.roofMesh, faceId: 0 })?.id, sample.id, 'picking крыши standalone');

// Смена материала извлечённого здания не трогает тайлы и не создаёт граней
const facesTileAfterMaterial = city.tileMeshes.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
sample.facadeOverride = 'facade_brick_dark';
sample.roofOverride = 'roof_metal';
const { resolveBuildingMaterials } = await import('../src/city/materialResolver.js');
resolveBuildingMaterials(sample, catalog);
standalone.material = city.factory.getFacadeMaterial(sample);
standalone.metadata.roofMesh.material = city.factory.getRoofMaterial(sample);
assert.equal(standalone.material, catalog.getMaterial('facade_brick_dark'), 'материал стен заменён');
assert.equal(standalone.metadata.roofMesh.material, catalog.getMaterial('roof_metal'), 'материал крыши заменён');
assert.equal(city.tileMeshes.reduce((s, m) => s + m.getTotalIndices() / 3, 0), facesTileAfterMaterial, 'тайлы не изменились');
assert.ok(city.tileMeshes.every((m) => !m.metadata.records.includes(sample)), 'дублей в тайлах нет');
console.log('извлечение: удалено граней', removedFaces, ', standalone без дублей, смена материала безопасна');

// Малоэтажный частный дом: окна режутся целыми рядами по этажности и байками по стенам.
const lowHouse = {
  id: 'test/lowhouse', category: 'residential', untextured: false,
  height: 6.4, floors: 2, baseElevation: 0, facadeMaterial: 'facade_plaster',
  polygons: [{ outer: [{ x: 0, z: 0 }, { x: 7.4, z: 0 }, { x: 7.4, z: 5.5 }, { x: 0, z: 5.5 }], holes: [] }],
};
const wallData = city.factory._buildWallData(lowHouse);
assert.ok(wallData.positions.length > 0, 'стены малоэтажного дома построены');
for (let e = 0; e < wallData.uvs.length / 8; e++) {
  const o = e * 8;
  const u0 = wallData.uvs[o], u1 = wallData.uvs[o + 2];
  const vBot = wallData.uvs[o + 1], vTop = wallData.uvs[o + 5];
  assert.equal(vBot, 0, 'низ стены — начало ряда окон');
  assert.equal(vTop, 2, 'окна по этажности: 2 целых ряда для 2 этажей');
  assert.equal(u0, 0, 'стена начинается с целого окна');
  assert.ok(Number.isInteger(u1) && u1 >= 1, `окон на стене целое число байков (${u1})`);
}
const lowHouseOnSlope = { ...lowHouse, baseElevation: 65, height: 7.5, floors: 3 };
const slopeWallData = city.factory._buildWallData(lowHouseOnSlope);
for (let e = 0; e < slopeWallData.uvs.length / 8; e++) {
  assert.equal(slopeWallData.uvs[e * 8 + 5], 3, 'на склоне окна всё равно целыми 3 рядами');
  assert.ok(slopeWallData.uvs[e * 8 + 1] < 0, 'фундамент уходит ниже нулевого ряда (скрыт грунтом)');
}
const plainRec = { ...lowHouse, id: 'test/plain', untextured: true, facadeMaterial: null, roofMaterial: null };
assert.equal(city.factory.getFacadeMaterial(plainRec), city.factory.materials.plain, 'мелкое нежилое — серый примитив стен');
assert.equal(city.factory.getRoofMaterial(plainRec), city.factory.materials.plainRoof, 'мелкое нежилое — серая крыша');
console.log('малоэтажные дома: окна целыми рядами по этажности; мелкие нежилые — серый примитив');

engine.dispose();
console.log('OK: текстурированные тайлы прошли headless-проверку');
