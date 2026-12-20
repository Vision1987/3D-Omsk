/**
 * Headless-проверка серийного текстурирования: маппер, пул, резолвер материалов,
 * ExtrudePolygon-батч стен и интеграция в CityBuilder (крыши/метаданные/picking).
 * Запуск: node scripts/verify-series-textures.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture, Vector2, Vector3 } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { registerSeriesMaterials } from '../src/city/seriesMaterials.js';
import {
  resolveBuildingMaterials, resolveSeriesForRecord, isBrickKhrushchevkaTextureSet,
} from '../src/city/materialResolver.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import {
  buildOmskSeriesBatches, prepareSeriesFeature, buildFeatureWallData,
} from '../scripts/LocalBuildingFeature.ts';
import { buildFacadePlan } from '../src/city/series/facadeModules.js';
import {
  cleanDesignRef,
  resolveOmskBuildingTexture,
  OMSK_SERIES_DICTIONARY,
} from '../scripts/omskSeriesMapper.ts';

// --- 1. Маппер ---
assert.equal(cleanDesignRef('1-464a'), '1-464А', 'латиница A нормализуется в кириллицу');
assert.equal(cleanDesignRef('II-18/9'), '2-18/9', 'римская II нормализуется');
assert.equal(cleanDesignRef(' i-335 пк '), '1-335ПК', 'пробелы/римская I');
console.log('cleanDesignRef: OK');

const exact447 = resolveOmskBuildingTexture({ 'design:ref': '1-447С-33' });
assert.equal(exact447.canonicalSeries, '1-447С');
assert.equal(exact447.textureSetId, 'khrush_brick_447s');
assert.equal(exact447.isFallback, false);
assert.equal(exact447.era, 'khrushchev');

const exact335om = resolveOmskBuildingTexture({ 'design:ref': '1-335ОМ-1' });
assert.equal(exact335om.canonicalSeries, '1-335-ОМ');
assert.equal(exact335om.textureSetId, 'khrush_panel_335_om');

const exactII1812 = resolveOmskBuildingTexture({ 'design:ref': 'II-18/12' });
assert.equal(exactII1812.canonicalSeries, 'II-18/12');
assert.equal(exactII1812.textureSetId, 'brezh_block_ii18');

const exact111 = resolveOmskBuildingTexture({ 'design:ref': '111-90-05' });
assert.equal(exact111.canonicalSeries, '111-90 (ОКПС-90)');
assert.equal(exact111.textureSetId, 'fallback_panel_brezh', '111-90 использует текстуру «Брежневка панель» (brezh_panel)');
const exact90 = resolveOmskBuildingTexture({ 'design:ref': 'ОКПС-90' });
assert.equal(exact90.textureSetId, 'fallback_panel_brezh', 'ОКПС-90 — та же текстура Брежневки панельной');
const exact97 = resolveOmskBuildingTexture({ 'design:ref': '111-97-05' });
assert.equal(exact97.canonicalSeries, '111-97 (ОКПС-97)');
assert.equal(exact97.textureSetId, 'fallback_panel_brezh', '111-97 использует текстуру «Брежневка панель»');
const exactOkps97 = resolveOmskBuildingTexture({ 'design:ref': 'ОКПС-97' });
assert.equal(exactOkps97.textureSetId, 'fallback_panel_brezh', 'ОКПС-97 — та же текстура Брежневки панельной');
const exact464d = resolveOmskBuildingTexture({ 'design:ref': '1-464Д-80' });
assert.equal(exact464d.canonicalSeries, '1-464Д');
assert.equal(exact464d.textureSetId, 'fallback_panel_brezh', '1-464Д использует текстуру «Брежневка панель»');

const fallbackPanel5 = resolveOmskBuildingTexture({ 'building:levels': '5' });
assert.equal(fallbackPanel5.textureSetId, 'fallback_panel_khrush');
assert.equal(fallbackPanel5.isFallback, true);

const fallbackBrick9 = resolveOmskBuildingTexture({ 'building:levels': '9', 'building:material': 'brick' });
assert.equal(fallbackBrick9.textureSetId, 'fallback_brick_brezh');

const fallbackHeight = resolveOmskBuildingTexture({ height: '30', 'building:material': 'кирпич' });
assert.equal(fallbackHeight.textureSetId, 'fallback_brick_brezh', 'fallback учитывает height и кирпич');

// Высотные дома (13+ этажей / 39+ м): отдельный fallback без «Брежневки».
const fallbackPanel12 = resolveOmskBuildingTexture({ 'building:levels': '12' });
assert.equal(fallbackPanel12.textureSetId, 'fallback_panel_brezh', '12 этажей ещё брежневский fallback');
const fallbackPanel17 = resolveOmskBuildingTexture({ 'building:levels': '17' });
assert.equal(fallbackPanel17.textureSetId, 'fallback_panel_highrise');
assert.equal(fallbackPanel17.canonicalSeries, 'GENERIC_PANEL_HIGHRISE');
assert.equal(fallbackPanel17.isFallback, true);
const fallbackBrick15 = resolveOmskBuildingTexture({ 'building:levels': '15', 'building:material': 'brick' });
assert.equal(fallbackBrick15.textureSetId, 'fallback_brick_highrise');
assert.equal(fallbackBrick15.canonicalSeries, 'GENERIC_BRICK_HIGHRISE');
const fallbackHeight40 = resolveOmskBuildingTexture({ height: '40' });
assert.equal(fallbackHeight40.textureSetId, 'fallback_panel_highrise', 'высотный fallback по height >= 39 м');
console.log('маппер: точные серии и fallback (включая высотные) OK, словарь:', OMSK_SERIES_DICTIONARY.length);

// --- 2. Пул и каталог ---
const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});
const facadeBefore = catalog.listMaterials('facade').length;

const pool = new OmskBuildingMaterialPool(scene, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
const registered = registerSeriesMaterials(catalog, pool);
assert.equal(registered, pool.getTextureSetIds().length);
assert.ok(registered >= 34, 'зарегистрированы все серии и fallback-наборы');
assert.equal(catalog.listMaterials('facade').length, facadeBefore, 'серийные материалы скрыты из UI-списка');
assert.ok(catalog.listMaterials('facade', { includeHidden: true }).length >= facadeBefore + registered);

const matA = pool.getOrCreateMaterial('fallback_panel_khrush');
const matB = pool.getOrCreateMaterial('fallback_panel_khrush');
assert.equal(matA, matB, 'материал кэшируется');
assert.equal(catalog.getMaterial('series_fallback_panel_khrush'), matA, 'каталог отдаёт тот же материал');
assert.equal(catalog.getDefinition('series_khrush_panel_335_om').tileWidth, 2.8);
assert.equal(catalog.getDefinition('series_khrush_panel_335_om').tileHeight, 2.7);
for (const id of pool.getTextureSetIds()) {
  const scale = pool.getScale(id);
  assert.ok(scale.tileWidthMeters > 0 && scale.tileHeightMeters > 0, `scale ${id}`);
  assert.ok(pool.hasTextureSet(id));
  assert.equal(isBrickKhrushchevkaTextureSet(id), pool.getLayout(id).base === 'khrush_brick',
    `кирпичный набор по справочнику текстур: ${id}`);
}
const metrics = pool.getMetricsForBuilding({ 'building:levels': 9 }, 'fallback_panel_brezh');
assert.equal(metrics.floors, 9);
assert.ok(Math.abs(metrics.height - 9 * 2.8) < 1e-9);
assert.equal(pool.getLayout('fallback_panel_highrise').base, 'late_panel', 'высотный панельный fallback — база late_panel');
assert.equal(pool.getLayout('fallback_brick_highrise').base, 'brezh_brick', 'высотный кирпичный fallback — база brezh_brick');
assert.notEqual(pool.getLayout('fallback_panel_highrise').base, 'brezh_panel', 'высотный fallback не использует плитку брежневки');
// Бежевая штукатурка хрущёвок правого берега: тот же цвет/база, что у Ленинградской пл., 1.
assert.equal(pool.getLayout('khrush_stucco_beige').base, pool.getLayout('stalin_stucco_shops').base,
  'хрущёвки правого берега используют базу Л1');
assert.equal(pool.getLayout('khrush_stucco_beige').tint, pool.getLayout('stalin_stucco_shops').tint,
  'оттенок хрущёвок правого берега совпадает с Л1');
const metrics17 = pool.getMetricsForBuilding({ 'building:levels': 17 }, 'fallback_panel_highrise');
assert.equal(metrics17.floors, 17);
assert.ok(Math.abs(metrics17.height - 17 * 3.0) < 1e-9);
// Брежневка панельная: новая плиточная база 48 мм с физическим тайлом 1 м.
assert.deepEqual(pool.getUvTileSize('fallback_panel_brezh'), { width: 1, height: 1 });
assert.deepEqual(pool.getUvTileSize('brezh_panel_464d'), { width: 1, height: 1 });
assert.equal(pool.getUvTileSize('fallback_panel_khrush'), null);
for (const rel of [
  '../public/textures/soviet_tile_48mm_1m_pbr/soviet_tile_48mm_1m_albedo.png',
  '../public/textures/soviet_tile_48mm_1m_pbr/soviet_tile_48mm_1m_normal.png',
  '../public/textures/soviet_tile_48mm_1m_pbr/soviet_tile_48mm_1m_roughness.png',
  '../public/textures/omsk/brezh_panel/wall.jpg',
  '../public/textures/omsk/brezh_panel/albedo.jpg',
  '../public/textures/omsk/brezh_panel/normal.jpg',
  '../public/textures/omsk/brezh_panel/roughness.jpg',
  '../public/textures/omsk/brezh_panel/wall_roughness.jpg',
]) {
  assert.ok(existsSync(new URL(rel, import.meta.url)), `файл текстуры существует: ${rel}`);
}
const brezhMat = pool.getOrCreateMaterial('fallback_panel_brezh');
assert.equal(brezhMat.albedoColor.r, 1, 'плиточная текстура без затемняющего tint (R)');
assert.equal(brezhMat.albedoColor.g, 1, 'плиточная текстура без затемняющего tint (G)');
assert.equal(brezhMat.albedoTexture.uScale, 1, 'plain-режим: масштаб задаётся метрическими UV');
const legacyBrezhPool = new OmskBuildingMaterialPool(scene, '/textures/omsk', {
  wallVariant: 'windowed',
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
const legacyBrezhMat = legacyBrezhPool.getOrCreateMaterial('fallback_panel_brezh');
assert.ok(Math.abs(legacyBrezhMat.bumpTexture.uScale - 3.4) < 1e-6, 'legacy off: normal 1 м повторяется на байк 3.4 м');
assert.ok(Math.abs(legacyBrezhMat.bumpTexture.vScale - 2.8) < 1e-6, 'legacy off: normal 1 м повторяется на этаж 2.8 м');
console.log('пул: наборов', registered, ', масштабы, плитка brezh_panel и кэш материалов OK');

// --- 3. Резолвер материалов ---
function record(type, props = {}, overrides = {}) {
  const rm = (props['building:levels'] ? Number(props['building:levels']) : 5);
  return {
    id: overrides.id || 'test/way/1',
    type,
    category: overrides.category || (['apartments', 'residential', 'dormitory', 'yes', 'house', 'detached'].includes(type) ? 'residential' : 'other'),
    floors: rm,
    height: rm * 3,
    area: 800,
    feature: { properties: props },
    facadeMaterial: null,
    roofMaterial: null,
    facadeOverride: null,
    roofOverride: null,
    recognizedRoofMaterial: null,
    recognizedFacadeMaterial: null,
    ...overrides,
  };
}
const apt5 = resolveBuildingMaterials(record('apartments', { 'building:levels': '5' }), catalog);
assert.equal(apt5.facadeMaterial, 'series_fallback_panel_khrush', '5-эт. панель → серийный fallback');
assert.ok(catalog.hasMaterial(apt5.facadeMaterial, 'facade'));

const apt9brick = resolveBuildingMaterials(record('apartments', {
  'building:levels': '9', 'building:material': 'brick',
}), catalog);
assert.equal(apt9brick.facadeMaterial, 'series_fallback_brick_brezh');

const apt17 = resolveBuildingMaterials(record('apartments', { 'building:levels': '17' }), catalog);
assert.equal(apt17.facadeMaterial, 'series_fallback_panel_highrise',
  '17-этажный дом без серии → высотный fallback, не брежневка');
const apt15brick = resolveBuildingMaterials(record('apartments', {
  'building:levels': '15', 'building:material': 'brick',
}), catalog);
assert.equal(apt15brick.facadeMaterial, 'series_fallback_brick_highrise');

const exact = resolveBuildingMaterials(record('apartments', { 'building:levels': '5', 'design:ref': '1-447С-33' }), catalog);
assert.equal(exact.facadeMaterial, 'series_khrush_brick_447s');

const privateHouse = resolveBuildingMaterials(record('detached', { 'building:levels': '2' }), catalog);
assert.ok(!String(privateHouse.facadeMaterial).startsWith('series_'), 'частный дом не получает серийный фасад');
assert.equal(privateHouse.facadeMaterial, 'facade_plaster');

const override = resolveBuildingMaterials(record('apartments', {
  'building:levels': '5',
}, { facadeOverride: 'facade_brick' }), catalog);
assert.equal(override.facadeMaterial, 'facade_brick', 'ручное переопределение важнее серии');
assert.ok(resolveSeriesForRecord(record('apartments', { 'building:levels': '5' })));
console.log('резолвер: серийный приоритет, override и исключение частного сектора OK');

// --- 4. Батч стен: новые проёмы (full/silhouette) и legacy-стены (off) ---
const rect = [
  new Vector2(-10, -5), new Vector2(10, -5), new Vector2(10, 5), new Vector2(-10, 5),
];
const simpleFeature = {
  id: 'b0',
  footprint: rect,
  tags: { 'design:ref': '1-447С-33', 'building:levels': '5' },
  height: 15,
  floors: 5,
  baseElevation: 2,
  foundation: 1.5,
};
const plainPrep = prepareSeriesFeature(simpleFeature, pool);
assert.equal(plainPrep.windowedWalls, false, 'по умолчанию стены с проёмами');
const plainPlan = buildFacadePlan(plainPrep);
assert.ok(plainPlan.counts.window > 20, 'сетка окон для 1-447С');
const plainData = buildFeatureWallData(plainPrep);
assert.ok(plainData.positions.length / 3 > 16, 'стены с проёмами состоят из участков вокруг окон');
for (let i = 1; i < plainData.normals.length; i += 3) {
  assert.ok(Math.abs(plainData.normals[i]) < 1e-6, 'нормали стен горизонтальные');
}
let maxPlainV = -Infinity;
for (let i = 1; i < plainData.uvs.length; i += 2) maxPlainV = Math.max(maxPlainV, plainData.uvs[i]);
const expectedPlainV = plainPrep.height / plainPrep.floorHeight;
assert.ok(plainPrep.technicalHeight > 0, 'у 1-447С есть техэтаж');
assert.ok(Math.abs(maxPlainV - expectedPlainV) < 1e-4,
  `V стен продолжает основной фасад до верха техэтажа (${maxPlainV.toFixed(3)})`);
// Обход каждого треугольника согласован с заданной наружной нормалью (включая цоколь).
for (let t = 0; t < plainData.indices.length; t += 3) {
  const ia = plainData.indices[t] * 3, ib = plainData.indices[t + 1] * 3, ic = plainData.indices[t + 2] * 3;
  const P = plainData.positions;
  const ux = P[ib] - P[ia], uy = P[ib + 1] - P[ia + 1], uz = P[ib + 2] - P[ia + 2];
  const vx = P[ic] - P[ia], vy = P[ic + 1] - P[ia + 1], vz = P[ic + 2] - P[ia + 2];
  const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
  const dot = gx * plainData.normals[ia] + gy * plainData.normals[ia + 1] + gz * plainData.normals[ia + 2];
  assert.ok(dot > 0, `треугольник ${t / 3}: обход наружу согласован с нормалью (${dot})`);
}
console.log('LocalBuildingFeature: стены с проёмами, обход наружу и байковый UV OK');

// Брежневка панельная: UV стен в метрах — 1 повтор плиточной текстуры на 1 м.
const brezhFeature = {
  ...simpleFeature,
  id: 'b_brezh',
  tags: { 'building:levels': '9' },
  height: 25.2,
  floors: 9,
};
const brezhPrep = prepareSeriesFeature(brezhFeature, pool);
assert.equal(brezhPrep.textureSetId, 'fallback_panel_brezh');
assert.deepEqual(brezhPrep.uvTileSize, { width: 1, height: 1 });
const brezhWallData = buildFeatureWallData(brezhPrep);
let brezhMaxU = -Infinity, brezhMaxV = -Infinity, brezhMinV = Infinity;
for (let i = 0; i < brezhWallData.uvs.length; i += 2) {
  brezhMaxU = Math.max(brezhMaxU, brezhWallData.uvs[i]);
  brezhMaxV = Math.max(brezhMaxV, brezhWallData.uvs[i + 1]);
  brezhMinV = Math.min(brezhMinV, brezhWallData.uvs[i + 1]);
}
assert.ok(Math.abs(brezhMaxU - 20) < 1e-3, `плитка: U = ширина ребра в метрах (${brezhMaxU})`);
assert.ok(Math.abs(brezhMaxV - 25.2) < 1e-3, `плитка: V = высота в метрах (${brezhMaxV})`);
assert.ok(Math.abs(brezhMinV + 1.5) < 1e-3, `плитка: V фундамента в метрах (${brezhMinV})`);
console.log('LocalBuildingFeature: brezh_panel — метрический UV плитки 48 мм (тайл 1 м) OK');

const simpleBatch = buildOmskSeriesBatches(scene, [simpleFeature], pool, {
  groupKey: () => 'tile', windowedWalls: true,
});
assert.equal(simpleBatch.length, 1);
const sres = simpleBatch[0];
assert.equal(sres.textureSetId, 'khrush_brick_447s');
assert.equal(sres.mesh.material, pool.getOrCreateMaterial('khrush_brick_447s'));
const sPos = sres.mesh.getVerticesData('position');
const sNrm = sres.mesh.getVerticesData('normal');
const sUv = sres.mesh.getVerticesData('uv');
// 4 ребра * 4 вершины = 16 вершин; 1-447С шаблон: bayWidth=3 -> рёбра 20м (7 байков) и 10м (3 байка).
assert.equal(sPos.length / 3, 16, 'по 4 вершины на ребро простого прямоугольника');
const sIdx = sres.mesh.getIndices();
for (let t = 0; t < sIdx.length; t += 3) {
  const ia = sIdx[t] * 3, ib = sIdx[t + 1] * 3, ic = sIdx[t + 2] * 3;
  const ux = sPos[ib] - sPos[ia], uy = sPos[ib + 1] - sPos[ia + 1], uz = sPos[ib + 2] - sPos[ia + 2];
  const vx = sPos[ic] - sPos[ia], vy = sPos[ic + 1] - sPos[ia + 1], vz = sPos[ic + 2] - sPos[ia + 2];
  const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
  const dot = gx * sNrm[ia] + gy * sNrm[ia + 1] + gz * sNrm[ia + 2];
  assert.ok(dot > 0, 'legacy-стена: обход наружу согласован с нормалью');
}
const expectedBays = [7, 3, 7, 3];
let minY = Infinity, maxY = -Infinity, maxV = -Infinity, minV = Infinity;
for (let i = 0; i < 16; i++) {
  minY = Math.min(minY, sPos[i * 3 + 1]);
  maxY = Math.max(maxY, sPos[i * 3 + 1]);
  assert.ok(Math.abs(sNrm[i * 3 + 1]) < 0.5, 'стены без крышек');
  maxV = Math.max(maxV, sUv[i * 2 + 1]);
  minV = Math.min(minV, sUv[i * 2 + 1]);
}
for (let e = 0; e < 4; e++) {
  const u0 = sUv[(e * 4) * 2], u1 = sUv[(e * 4 + 1) * 2];
  assert.ok(Math.abs(Math.min(u0, u1)) < 1e-6, `ребро ${e}: U стартует с 0 на угле`);
  assert.ok(Math.abs(Math.max(u0, u1) - expectedBays[e]) < 1e-6, `ребро ${e}: целое число байков ${expectedBays[e]}`);
}
assert.ok(Math.abs(minY - 0.5) < 1e-4, `низ стены = baseElevation - foundation (${minY})`);
assert.ok(Math.abs(maxY - 17) < 1e-4, `верх стены = baseElevation + height (${maxY})`);
assert.ok(Math.abs(minV - (-0.5)) < 1e-4, `V фундамента отрицательный (${minV})`);
assert.ok(Math.abs(maxV - 5) < 1e-4, `V = 5 этажей (${maxV})`);
console.log('LocalBuildingFeature: простое здание — байковый UV на каждом ребре OK');

// Сложный контур с дыркой: базовая метрическая развёртка по кольцам.
const square = [
  new Vector2(-5, -5), new Vector2(5, -5), new Vector2(5, 5), new Vector2(-5, 5),
];
const hole = [
  new Vector2(-1, -1), new Vector2(-1, 1), new Vector2(1, 1), new Vector2(1, -1),
];
const batch = buildOmskSeriesBatches(scene, [{
  id: 'b1',
  footprint: square,
  holes: [hole],
  tags: { 'design:ref': '1-447С-33', 'building:levels': '5' },
  height: 15,
  floors: 5,
  baseElevation: 2,
  foundation: 1.5,
}], pool, { groupKey: () => 'tile', windowedWalls: true });

assert.equal(batch.length, 1);
const res = batch[0];
assert.equal(res.textureSetId, 'khrush_brick_447s');
assert.deepEqual(res.featureIds, ['b1']);
assert.equal(res.starts.length, 1);
assert.equal(res.mesh.material, pool.getOrCreateMaterial('khrush_brick_447s'));

const pos = res.mesh.getVerticesData('position');
const nrm = res.mesh.getVerticesData('normal');
const uvs = res.mesh.getVerticesData('uv');
const idx = res.mesh.getIndices();
let wallTris = 0, maxU = 0;
minY = Infinity; maxY = -Infinity; maxV = 0;
for (let i = 0; i < pos.length; i += 3) {
  minY = Math.min(minY, pos[i + 1]);
  maxY = Math.max(maxY, pos[i + 1]);
}
for (let i = 0; i < idx.length; i += 3) {
  for (const k of [idx[i], idx[i + 1], idx[i + 2]]) {
    assert.ok(Math.abs(nrm[k * 3 + 1]) < 0.5, 'в батче только стены (без крышек)');
  }
  wallTris++;
}
for (let i = 0; i < nrm.length / 3; i++) {
  if (Math.abs(nrm[i * 3 + 1]) < 0.5) {
    maxU = Math.max(maxU, uvs[i * 2]);
    maxV = Math.max(maxV, uvs[i * 2 + 1]);
  }
}
assert.equal(wallTris, 16, '4 внешних + 4 внутренних ребра * 2 треугольника');
assert.ok(Math.abs(minY - 0.5) < 1e-4, `низ стены = baseElevation - foundation (${minY})`);
assert.ok(Math.abs(maxY - 17) < 1e-4, `верх стены = baseElevation + height (${maxY})`);
// U сбрасывается на каждом кольце: наружное кольцо 40м/3 = 13.33 (дырка 8м/3 = 2.67).
assert.ok(Math.abs(maxU - 40 / 3.0) < 1e-3, `метрический U наружного кольца (${maxU})`);
assert.ok(Math.abs(maxV - 5) < 1e-3, `V = 5 этажей (${maxV})`);
console.log('LocalBuildingFeature: сложный контур с дыркой — метрическая развёртка и y=[0.5..17] OK');

// --- 5. Интеграция в CityBuilder (стены серии + крыша + picking/Edit) ---
const projection = {
  bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
  center: { x: 0, z: 0 },
  extent: { width: 200, depth: 200 },
};
const v = (x, z) => new Vector3(x, 0, z);
const cityRecord = {
  id: 'way/900001',
  osmId: 'way/900001',
  type: 'apartments',
  category: 'residential',
  floors: 5,
  height: 15,
  area: 400,
  centroid: new Vector3(0, 0, 0),
  polygons: [{ outer: [v(-12, -6), v(12, -6), v(12, 6), v(-12, 6)], holes: [] }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/900001', building: 'apartments', 'building:levels': '5', 'design:ref': '1-447С-33' },
    geometry: null,
  },
  facadeMaterial: null,
  roofMaterial: null,
  facadeOverride: null,
  roofOverride: null,
  recognizedFacadeMaterial: null,
  recognizedRoofMaterial: null,
  baseElevation: 0,
};
const scene2 = new Scene(new NullEngine());
const catalog2 = await MaterialCatalog.load(scene2, {
  manifest,
  createTexture: async () => new Texture(null, scene2, false, true),
});
const pool2 = new OmskBuildingMaterialPool(scene2, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalog2, pool2);
const builder = new CityBuilder(scene2, {
  records: [cityRecord],
  projection,
  materialCatalog: catalog2,
  seriesPool: pool2,
});
const city = await builder.build();

const seriesWall = city.tileMeshes.find((m) => m.metadata.part === 'wall' && m.metadata.series === 'khrush_brick_447s');
const roofBucket = city.tileMeshes.find((m) => m.metadata.part === 'roof');
assert.ok(seriesWall, 'CityBuilder создал серийный стеновой батч');
assert.ok(roofBucket, 'крыша построена обычным бакетом');
assert.equal(seriesWall.metadata.records.length, 1);
assert.equal(CityBuilder.resolveFace(seriesWall, 0).id, 'way/900001');
assert.equal(seriesWall.material, catalog2.getMaterial('series_khrush_brick_447s'));
assert.equal(seriesWall.metadata.records[0].facadeMaterial, 'series_khrush_brick_447s');
assert.equal(roofBucket.metadata.records[0].id, 'way/900001');

const standalone = city.builder.detachRecord(cityRecord);
assert.ok(standalone?.metadata?.editable, 'Edit Mode извлекает запись с серийным материалом');
assert.equal(standalone.material, catalog2.getMaterial('series_khrush_brick_447s'));
assert.ok(standalone.metadata.roofMesh, 'у редактируемого меша есть крыша');
console.log('CityBuilder: серийные стены + обычная крыша + metadata/picking + Edit Mode OK');

console.log('\nOK: verify-series-textures пройден');
