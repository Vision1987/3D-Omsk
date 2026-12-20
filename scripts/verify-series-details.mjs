/**
 * Headless-проверка серийных фасадов и детализации v1:
 * sidecar МинЖКХ, приоритет серий, шаблоны, байковый UV, детали фасада/кровли,
 * режимы детализации, батчинг/picking/Edit Mode.
 * Запуск: node scripts/verify-series-details.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture, Vector2, Vector3, Constants } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { registerSeriesMaterials } from '../src/city/seriesMaterials.js';
import {
  resolveBuildingMaterials, resolveSeriesForRecord, isBrickKhrushchevkaTextureSet,
} from '../src/city/materialResolver.js';
import { classifyKhrushchevkaZones } from '../src/data/khrushchevkaZone.js';
import {
  buildBuildingRecords, applySeriesRecognition, applyFacadeRecognition, applyRoofRecognition,
} from '../src/data/buildingModel.js';
import { createProjection } from '../src/data/projection.js';
import { curatedNameSet } from '../src/data/landmarks.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { normalizeStreet, parseHouseNumber, matchMingkhToOsm } from './match_mingkh_series.mjs';
import { normalizeMingkhSeries } from './mingkhSeriesNormalize.mjs';
import {
  SERIES_FACADE_TEMPLATES, ARCHETYPE_TEMPLATES, resolveSeriesTemplate,
  getTemplateByKey, allTemplateKeys,
} from '../src/city/series/seriesTemplates.js';
import {
  analyzeFacadeLayout, seriesHash01, balconyBayIndices, entranceBayIndices,
} from '../src/city/series/facadeLayout.js';
import { DetailBuffer, facadeFrame, offsetData } from '../src/city/series/detailKit.js';
import { getDetailMaterial, getDetailMaterialKeys } from '../src/city/series/detailMaterials.js';
import {
  generateDetailsForPrep, buildSeriesDetailBatches, buildSeriesDetailMeshes,
  buildWindowGlowPlan, frameCellFor,
} from '../src/city/series/SeriesDetailBuilder.js';
import { prepareSeriesFeature } from '../scripts/LocalBuildingFeature.ts';
import { buildFacadePlan } from '../src/city/series/facadeModules.js';
import { isPitchedRoofRecord } from '../src/city/roofShape.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { Picker } from '../src/interaction/Picker.js';
import { getSeriesDetailsMode } from '../src/city/series/seriesSettings.js';
import { NightGlow } from '../src/environment/NightGlow.js';

// --- 1. Sidecar, матчер, приоритет серий ---
assert.equal(normalizeStreet('улица Орловского'), normalizeStreet('ул. Орловского.'));
assert.equal(normalizeStreet('1-я Амурская улица'), normalizeStreet('ул. Амурская 1-я'));
assert.equal(normalizeStreet('бульвар Архитекторов'), normalizeStreet('б-р. Архитекторов'));
assert.deepEqual(parseHouseNumber('14 к1'), parseHouseNumber('14, к. 1'));
assert.deepEqual(parseHouseNumber('14к1'), { base: '14', corpus: '1' });
assert.deepEqual(parseHouseNumber('7А'), { base: '7А', corpus: '' });

// Матчер: адрес, разные формы, отбрасывание конфликтов и неоднозначностей.
const mingkhRows = [
  {
    house_id: '1', address: 'ул. 1 Мая, д. 14', area_m2: '900', year: '1960', floors: '5',
    series_raw: '1-335-А', series_kind: 'series', series: '1-335-А',
    family: '1-335 / 1-335А', mapper_texture_set: 'khrush_panel_335',
  },
  {
    house_id: '2', address: 'ул. 1 Мая, д. 16', area_m2: '900', year: '1960', floors: '5',
    series_raw: '1-335-А', series_kind: 'series', series: '1-335-А',
    family: '1-335 / 1-335А', mapper_texture_set: 'khrush_panel_335',
  },
];
const osmFixture = [
  {
    id: 'way/1', addressKey: normalizeStreet('улица 1 Мая'), streetType: 'ul', streetName: '1 мая',
    houseBase: '14', houseCorpus: '', houseKeyList: ['14'], type: 'apartments', floors: 5, year: 1960, area: 180,
  },
  // Конфликт по этажности и два одинаковых кандидата (неоднозначность).
  {
    id: 'way/2', addressKey: normalizeStreet('улица 1 Мая'), streetType: 'ul', streetName: '1 мая',
    houseBase: '16', houseCorpus: '', houseKeyList: ['16'], type: 'apartments', floors: 9, year: 1960, area: 180,
  },
];
const matchA = matchMingkhToOsm(mingkhRows, osmFixture);
const matchB = matchMingkhToOsm(mingkhRows, osmFixture);
assert.deepEqual(matchA, matchB, 'матчер детерминирован');
assert.equal(matchA.stats.matched, 1, 'дом 14 сопоставлен');
assert.ok(matchA.buildings['way/1'], 'запись sidecar по OSM id');
assert.equal(matchA.buildings['way/1'].seriesRaw, '1-335-А');
assert.equal(matchA.buildings['way/1'].textureSetId, 'khrush_panel_335');
assert.ok(!matchA.buildings['way/2'], 'конфликт по этажности отброшен');
assert.equal(matchA.stats.conflicts, 1);

// Загрузка sidecar в записи и отсутствие файла.
const sideRecords = [{ id: 'way/1', seriesSidecar: null }, { id: 'way/2', seriesSidecar: null }];
assert.equal(applySeriesRecognition(sideRecords, null), 0, 'без sidecar ничего не падает');
assert.equal(
  applySeriesRecognition(sideRecords, { version: 1, buildings: matchA.buildings }),
  1
);
assert.equal(sideRecords[0].seriesSidecar.textureSetId, 'khrush_panel_335');
assert.equal(sideRecords[1].seriesSidecar, null);

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});
const pool = new OmskBuildingMaterialPool(scene, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalog, pool);

function record(type, props = {}, overrides = {}) {
  const floors = props['building:levels'] ? Number(props['building:levels']) : 5;
  return {
    id: overrides.id || 'way/100',
    type,
    category: overrides.category || 'residential',
    floors,
    height: floors * 3,
    area: 800,
    feature: { properties: props },
    facadeMaterial: null,
    roofMaterial: null,
    facadeOverride: null,
    roofOverride: null,
    recognizedRoofMaterial: null,
    recognizedFacadeMaterial: null,
    seriesSidecar: null,
    ...overrides,
  };
}

const noSide = resolveSeriesForRecord(record('apartments', { 'building:levels': '5' }));
assert.equal(noSide.textureSetId, 'fallback_panel_khrush', 'без sidecar — fallback');
assert.equal(noSide.source, undefined);

const withSide = record('apartments', { 'building:levels': '5' }, {
  seriesSidecar: {
    seriesRaw: '1-335-А', family: '1-335 / 1-335А', mapperCanonical: '1-335',
    textureSetId: 'khrush_panel_335',
  },
});
const sideResolved = resolveSeriesForRecord(withSide);
assert.equal(sideResolved.textureSetId, 'khrush_panel_335');
assert.equal(sideResolved.family, '1-335 / 1-335А');
assert.equal(sideResolved.source, 'mingkh');
assert.equal(sideResolved.isFallback, false);
resolveBuildingMaterials(withSide, catalog);
assert.equal(withSide.facadeMaterial, 'series_khrush_panel_335');

const refWins = record('apartments', { 'building:levels': '5', 'design:ref': '1-447С-33' }, {
  seriesSidecar: {
    seriesRaw: '1-335-А', family: '1-335 / 1-335А', mapperCanonical: '1-335',
    textureSetId: 'khrush_panel_335',
  },
});
const refResolved = resolveSeriesForRecord(refWins);
assert.equal(refResolved.textureSetId, 'khrush_brick_447s', 'design:ref приоритетнее sidecar');
assert.equal(refResolved.source, 'design:ref');

const unsupported = record('apartments', { 'building:levels': '9' }, {
  seriesSidecar: {
    seriesRaw: '333', family: 'прочее / индивидуальный проект / неясный код',
    mapperCanonical: '', textureSetId: '',
  },
});
const unsupportedResolved = resolveSeriesForRecord(unsupported);
assert.equal(unsupportedResolved.isFallback, true, 'неподдерживаемая серия → fallback');
assert.equal(unsupportedResolved.textureSetId, 'fallback_panel_brezh');
assert.equal(unsupportedResolved.family, 'прочее / индивидуальный проект / неясный код');
const unsupportedHigh = record('apartments', { 'building:levels': '17' }, {
  seriesSidecar: {
    seriesRaw: 'индивидуальный', family: 'прочее / индивидуальный проект / неясный код',
    mapperCanonical: '', textureSetId: '',
  },
});
const unsupportedHighResolved = resolveSeriesForRecord(unsupportedHigh);
assert.equal(unsupportedHighResolved.textureSetId, 'fallback_panel_highrise',
  'неподдерживаемая серия 17-эт. дома → высотный fallback');

// Нормализация сырых серий ГИС ЖКХ / МинЖКХ
{
  const n90 = normalizeMingkhSeries('90 (М)');
  assert.equal(n90.kind, 'series');
  assert.equal(n90.series, '90 (М)');
  assert.equal(n90.family, '111-90 (ОКПС-90 / Омск-90)');
  const n335 = normalizeMingkhSeries('Панельный 1-335');
  assert.equal(n335.series, '1-335');
  assert.equal(n335.family, '1-335 / 1-335А (модификации)');
  assert.equal(n335.mapperTextureSet, 'khrush_panel_335');
  const n447 = normalizeMingkhSeries('1-447-С-5, Позднесоветская микрорайонная пятиэтажная застройка');
  assert.equal(n447.series, '1-447С-5');
  assert.equal(n447.family, '1-447С');
  const n464 = normalizeMingkhSeries('464, Панельный');
  assert.equal(n464.series, '1-464');
  assert.equal(n464.family, '1-464');
  const n86 = normalizeMingkhSeries('86-031/1');
  assert.equal(n86.family, '86 (неоднозначно, не 114-86)');
  assert.equal(normalizeMingkhSeries('Нет данных').kind, 'non_series');
  assert.equal(normalizeMingkhSeries('').kind, 'missing');
}

console.log('sidecar/матчер/резолвер: OK');

// --- 2. Шаблоны и байковая раскладка ---
const keys = allTemplateKeys();
assert.equal(keys.length, 14, '8 точных/специальных шаблонов + 6 fallback-архетипов (включая высотные)');
for (const key of keys) {
  const t = getTemplateByKey(key);
  assert.ok(t, `шаблон ${key} существует`);
  assert.ok(t.bayWidthMeters > 0 && t.floorHeightMeters > 0);
  assert.ok(t.plinth && t.cornice && t.balconies && t.entrances && t.roof);
  assert.ok(t.technicalFloor, `шаблон ${key}: секция technicalFloor`);
  if (key === 'stalin_stucco_shops' || key === 'khrush_central_stalin') {
    assert.equal(t.technicalFloor.enabled, false, `${key} без техэтажа`);
  } else {
    assert.notEqual(t.technicalFloor.enabled, false, `шаблон ${key}: техэтаж включён`);
  }
}
const exactCases = [
  ['1-335 / 1-335А (модификации)', '1-335'],
  ['1-335-ОМ', '1-335'],
  ['1-335ПК', '1-335'],
  ['111-90 (ОКПС-90 / Омск-90)', '111-90'],
  ['97 / 111-97', '97'],
  ['1-447С', '1-447s'],
  ['1-464Д', '1-464d'],
];
for (const [family, key] of exactCases) {
  const r = resolveSeriesTemplate({ floors: 5, height: 15, feature: { properties: {} } }, { family, textureSetId: '' });
  assert.equal(r.exact, true, `семейство ${family} → точный шаблон`);
  assert.equal(r.template.key, key);
  assert.ok(SERIES_FACADE_TEMPLATES[key]);
}
const fbCases = [
  ['fallback_panel_khrush', 'panel_khrush'],
  ['fallback_brick_khrush', 'brick_khrush'],
  ['fallback_panel_brezh', 'panel_brezh'],
  ['fallback_brick_brezh', 'brick_brezh'],
  ['fallback_panel_highrise', 'panel_highrise'],
  ['fallback_brick_highrise', 'brick_highrise'],
];
for (const [textureSetId, key] of fbCases) {
  const r = resolveSeriesTemplate({ floors: 5, height: 15, feature: { properties: {} } }, { family: null, textureSetId });
  assert.equal(r.exact, false);
  assert.equal(r.template.key, key);
  assert.ok(ARCHETYPE_TEMPLATES[key]);
}

const rectLayout = analyzeFacadeLayout({
  id: 'r1',
  outer: [{ x: -10, z: -5 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: -10, z: 5 }],
  holes: [],
}, SERIES_FACADE_TEMPLATES['1-447s']);
assert.equal(rectLayout.eligible, true);
assert.equal(rectLayout.ring.length, 4);
assert.ok(rectLayout.facades.length === 2, 'две длинные стороны — фасады');
assert.ok(rectLayout.ends.length === 2, 'два торца');
for (const e of rectLayout.edges) {
  assert.ok(Number.isInteger(e.bays) && e.bays >= 1, 'целое число байков');
  assert.ok(Math.abs(e.bays * e.bayWidth - e.length) < 1e-6);
}
const longEdge = rectLayout.edges.find((e) => e.isFacade && Math.abs(e.length - 20) < 1e-6);
assert.equal(longEdge.bays, Math.round(20 / SERIES_FACADE_TEMPLATES['1-447s'].bayWidthMeters));
assert.ok(balconyBayIndices(longEdge, SERIES_FACADE_TEMPLATES['1-447s'].balconies).length >= 1);
assert.ok(entranceBayIndices(longEdge, SERIES_FACADE_TEMPLATES['1-447s'].entrances).length >= 1);

const lShape = analyzeFacadeLayout({
  outer: [
    { x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 },
    { x: 10, z: 10 }, { x: 10, z: 20 }, { x: 0, z: 20 },
  ],
  holes: [],
}, SERIES_FACADE_TEMPLATES['1-335']);
assert.equal(lShape.eligible, false, 'L-образный контур деградирует');
assert.equal(lShape.reason, 'complex-ring');

const courtyard = analyzeFacadeLayout({
  outer: [{ x: -10, z: -10 }, { x: 10, z: -10 }, { x: 10, z: 10 }, { x: -10, z: 10 }],
  holes: [[{ x: -3, z: -3 }, { x: 3, z: -3 }, { x: 3, z: 3 }, { x: -3, z: 3 }]],
}, SERIES_FACADE_TEMPLATES['111-90']);
assert.equal(courtyard.eligible, false);
assert.equal(courtyard.reason, 'holes');

const h1 = seriesHash01('way/1', 0, 2, 7);
assert.equal(h1, seriesHash01('way/1', 0, 2, 7), 'хэш детерминирован');
assert.ok(h1 >= 0 && h1 <= 1);
console.log('шаблоны и раскладка: OK');

// --- 3. Кит деталей, материалы, фасад/кровля, режимы ---
const matKeys = getDetailMaterialKeys();
assert.ok(matKeys.length >= 10 && matKeys.length <= 16, 'общие материалы деталей + стекло/интерьеры');
const m1 = getDetailMaterial(scene, 'concreteLight');
const m2 = getDetailMaterial(scene, 'concreteLight');
assert.equal(m1, m2, 'материал детали кэшируется на сцене');
assert.notEqual(m1, getDetailMaterial(scene, 'metalDark'));
const glassMat = getDetailMaterial(scene, 'glass');
assert.ok(glassMat.alpha > 0 && glassMat.alpha < 1, 'стекло полупрозрачное');
assert.equal(glassMat.transparencyMode, 2, 'стекло в режиме ALPHABLEND (2)');
for (const key of ['windowFrame', 'frameSolid', 'interiorWall', 'interiorFloor', 'doorDark']) {
  assert.ok(matKeys.includes(key), `материал ${key} существует`);
}
const frameMat = getDetailMaterial(scene, 'windowFrame');
assert.equal(frameMat.transparencyMode, 1, 'рамы используют alpha-test атлас (1)');
assert.equal(typeof frameMat.albedoTexture, 'object', 'у рам есть генеративный атлас');
// Материал светящихся окон: unlit-аддитивный, с генеративным 2×2 атласом, не заморожен.
assert.ok(matKeys.includes('windowGlow'), 'материал windowGlow существует');
const windowGlowMat = getDetailMaterial(scene, 'windowGlow');
assert.equal(windowGlowMat.disableLighting, true, 'windowGlow: unlit');
assert.equal(windowGlowMat.alphaMode, Constants.ALPHA_ADD, 'windowGlow: additive blending');
assert.equal(windowGlowMat.transparencyMode, 2, 'windowGlow: прозрачный проход ALPHABLEND');
assert.equal(windowGlowMat.disableDepthWrite, true, 'windowGlow: без записи глубины');
assert.ok(windowGlowMat.diffuseTexture, 'windowGlow: генеративный атлас оттенков');
assert.equal(windowGlowMat.emissiveTexture, null, 'windowGlow: атлас не складывается с белым emissive');
assert.equal(windowGlowMat.isFrozen, false, 'windowGlow: динамический материал не заморожен');
const glowNg = new NightGlow(scene);
glowNg.registerMaterial(windowGlowMat, 'windowGlow');
windowGlowMat.freeze();
glowNg.setNight(1);
assert.equal(windowGlowMat.isFrozen, false, 'windowGlow: размораживается для ночного режима');
assert.ok(windowGlowMat.emissiveColor.r > 0.9 && windowGlowMat.alpha > 0.9, 'windowGlow: светится ночью');
glowNg.setNight(0);
assert.equal(windowGlowMat.emissiveColor.r, 0, 'windowGlow: днём эмиссия 0');
assert.equal(windowGlowMat.alpha, 0, 'windowGlow: днём скрыт');
glowNg.dispose();
// Решётка: вертикальные прутья + боковые ограждения, нормали согласованы.
const { railingLattice } = await import('../src/city/series/detailKit.js');
const railBuf = new DetailBuffer();
railingLattice(railBuf, 'metalDark', { a: { x: 0, z: 0 }, ux: 1, uz: 0, nx: 0, nz: 1 }, {
  t: 1.5, n: 1.2, yBottom: 0.2, width: 1.6, height: 1.0, depth: 1.2, frontBars: 6, sideBars: 2,
});
const railTris = railBuf.triangleCount('metalDark');
assert.ok(railTris >= 50 && railTris <= 120, `бюджет решётки (${railTris} тр.)`);
assertBufferNormals(railBuf, 'railingLattice');
// Legacy-вариант пула: windowed albedo.
const legacyPool = new OmskBuildingMaterialPool(scene, '/textures/omsk', {
  wallVariant: 'windowed',
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
assert.ok(pool.getAlbedoRelativePath('khrush_panel_335').endsWith('/wall.jpg'));
assert.ok(legacyPool.getAlbedoRelativePath('khrush_panel_335').endsWith('/albedo.jpg'));
assert.ok(pool.getRoughnessRelativePath('khrush_panel_335').endsWith('/wall_roughness.jpg'));

function assertBufferNormals(buffer, label) {
  for (const [classKey, d] of buffer.byClass) {
    for (let i = 0; i < d.indices.length; i += 3) {
      const ia = d.indices[i], ib = d.indices[i + 1], ic = d.indices[i + 2];
      const ax = d.positions[ia * 3], ay = d.positions[ia * 3 + 1], az = d.positions[ia * 3 + 2];
      const bx = d.positions[ib * 3], by = d.positions[ib * 3 + 1], bz = d.positions[ib * 3 + 2];
      const cx = d.positions[ic * 3], cy = d.positions[ic * 3 + 1], cz = d.positions[ic * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const gx = uy * vz - uz * vy;
      const gy = uz * vx - ux * vz;
      const gz = ux * vy - uy * vx;
      const dot = gx * d.normals[ia * 3] + gy * d.normals[ia * 3 + 1] + gz * d.normals[ia * 3 + 2];
      assert.ok(dot >= -1e-4, `${label}: ${classKey} грань ${i / 3} согласована с нормалью (${dot})`);
    }
  }
}

const buf = new DetailBuffer();
const frame = { a: { x: 0, z: 0 }, ux: 1, uz: 0, nx: 0, nz: 1 };
buf.addBoxLocal('concreteLight', frame, { t: 1, n: 0.5, y: 1 }, { t: 2, n: 1, y: 2 });
const boxData = buf.byClass.get('concreteLight');
assert.equal(boxData.indices.length / 3, 12, 'бокс = 12 треугольников');
assert.equal(boxData.positions.length, boxData.normals.length);
assert.equal(boxData.uvs.length / 2, boxData.positions.length / 3);
for (let i = 0; i < boxData.normals.length; i += 3) {
  const len = Math.hypot(boxData.normals[i], boxData.normals[i + 1], boxData.normals[i + 2]);
  assert.ok(Math.abs(len - 1) < 1e-5, 'нормали единичные');
}
const offsetted = offsetData(boxData, -1, 0, -2);
assert.equal(offsetted.positions[0], boxData.positions[0] - 1);
assert.equal(offsetted.positions[2], boxData.positions[2] - 2);
assert.equal(buf.triangleCount(), 12);
assertBufferNormals(buf, 'box');

function makeFeature(id, w, h, tags, extra = {}) {
  const hw = w / 2, hd = h / 2;
  return {
    id,
    footprint: [
      new Vector2(-hw, -hd), new Vector2(hw, -hd), new Vector2(hw, hd), new Vector2(-hw, hd),
    ],
    tags,
    height: 15,
    floors: 5,
    baseElevation: 0,
    foundation: 0,
    buildingType: 'apartments',
    area: 400,
    ...extra,
  };
}

// Кирпичный 5-эт. 1-447С (плоская кровля).
const f447 = makeFeature('way/447', 20, 10, { 'design:ref': '1-447С-33', 'building:levels': '5' });
const prep447 = prepareSeriesFeature(f447, pool);
assert.ok(prep447, 'prepareSeriesFeature 1-447С');
assert.equal(prep447.layout.eligible, true);
assert.equal(prep447.template.key, '1-447s');
assert.equal(isPitchedRoofRecord({ recognizedRoofMaterial: null }, prep447.template), true, '1-447С — скатная крыша по шаблону');
assert.equal(prep447.template.roof.materialId, 'roof_tiles_dark');
const plan447 = buildFacadePlan(prep447);
assert.ok(plan447.counts.window > 50, `окон в сетке 1-447С: ${plan447.counts.window}`);
assert.ok(plan447.counts.entranceDoor >= 1, 'входные двери в сетке');
assert.ok(plan447.counts.balconyDoor >= 1, 'балконные двери в сетке');
const full447 = generateDetailsForPrep(prep447, { mode: 'full' });
const keys447 = full447.classKeys();
for (const key of ['concreteDark', 'concreteLight', 'metalDark', 'roofEquip', 'glass', 'windowFrame',
  'windowGlow', 'interiorWall', 'interiorFloor', 'doorDark']) {
  assert.ok(keys447.includes(key), `1-447С: класс ${key}`);
}
assertBufferNormals(full447, '1-447С full');
// Технический этаж: верхний жилой этаж не заходит в техполосу, детали техэтажа в геометрии.
assert.ok(prep447.technicalHeight > 1.0 && prep447.technicalHeight <= 2.0,
  `1-447С: высота техэтажа ${prep447.technicalHeight.toFixed(2)} м`);
assert.ok(Math.abs((prep447.height - prep447.technicalHeight) - prep447.floors * prep447.floorHeight) < 1e-6,
  'жилая часть + техэтаж = полная высота');
const residentialTop447 = prep447.baseElevation + prep447.floors * prep447.floorHeight;
assert.ok(plan447.modules.every((m) => m.y1 <= residentialTop447 + 1e-4),
  'окна и двери не попадают на технический этаж');
assert.ok(prep447.height / prep447.floorHeight > prep447.floors,
  '1-447С: техэтаж использует UV основной стены (без отдельной серой полосы)');
const bandConcreteDark = full447.byClass.get('concreteDark').positions;
let hasVentVertex = false;
for (let i = 1; i < bandConcreteDark.length; i += 3) {
  if (bandConcreteDark[i] > residentialTop447 + 0.05 && bandConcreteDark[i] < prep447.baseElevation + prep447.height - 0.1) {
    hasVentVertex = true; break;
  }
}
assert.ok(hasVentVertex, '1-447С: вентрешётки техэтажа присутствуют');
const glowPos447 = full447.byClass.get('windowGlow').positions;
for (let i = 1; i < glowPos447.length; i += 3) {
  assert.ok(glowPos447[i] <= residentialTop447 + 0.02, 'светящиеся окна только на жилых этажах');
}
// Светящиеся окна: квартирная группировка 2–3 окна, палитра 4+1 источников, 30–50% квартир.
function glowPlanStats(prep, plan) {
  const map = buildWindowGlowPlan(prep, plan);
  let litWindow = 0, litEntrance = 0;
  const paletteCols = new Set();
  const brightnessRows = new Set();
  for (const edgePlan of plan.edges) {
    for (const mod of edgePlan.modules) {
      const cell = map.get(`${edgePlan.edge.index}|${mod.bay}|${mod.floor}`);
      if (!cell) continue;
      if (mod.type === 'entranceDoor') {
        litEntrance++;
        assert.equal(cell.col, 4, 'подъездная фрамуга — колонка тусклого подъездного света');
      } else {
        litWindow++;
        assert.ok(cell.col >= 0 && cell.col <= 3, 'окно квартиры — одна из 4 палитр');
        paletteCols.add(cell.col);
        brightnessRows.add(cell.row);
      }
      assert.ok(cell.row >= 0 && cell.row <= 3, 'уровень яркости 0..3');
    }
  }
  return { map, litWindow, litEntrance, paletteCols, brightnessRows };
}
const glowTris447 = full447.triangleCount('windowGlow');
assert.ok(glowTris447 > 0 && glowTris447 % 2 === 0, `1-447С: квады windowGlow (${glowTris447} тр.)`);
const stats447 = glowPlanStats(prep447, plan447);
const windowOpenings447 = plan447.counts.window + plan447.counts.balconyDoor;
const litRatio447 = stats447.litWindow / windowOpenings447;
assert.ok(litRatio447 >= 0.30 - 1e-9 && litRatio447 <= 0.50 + 1e-9,
  `1-447С: доля светящихся квартирных окон ${(litRatio447 * 100).toFixed(1)}% в пределах 30–50%`);
assert.equal(glowTris447 / 2, stats447.litWindow + stats447.litEntrance,
  '1-447С: число квадов = квартирные окна + подъездные фрамуги');
assert.ok(stats447.paletteCols.size >= 2, '1-447С: используется несколько оттенков палитры');
assert.ok(stats447.brightnessRows.size >= 2, '1-447С: разброс яркости окон');
const full447b = generateDetailsForPrep(prep447, { mode: 'full' });
assert.equal(full447b.triangleCount('windowGlow'), glowTris447, 'windowGlow детерминирован');
assert.deepEqual(
  full447b.byClass.get('windowGlow').positions.slice(0, 12),
  full447.byClass.get('windowGlow').positions.slice(0, 12),
  'windowGlow геометрия детерминирована'
);
assert.deepEqual(Array.from(buildWindowGlowPlan(prep447, plan447).entries()),
  Array.from(stats447.map.entries()), 'план светящихся окон детерминирован');
// Потолочная плита не должна иметь грани на topY — иначе z-fighting с кровлей.
const floorSlabData = full447.byClass.get('interiorFloor');
let maxSlabY = -Infinity;
for (let i = 1; i < floorSlabData.positions.length; i += 3) {
  maxSlabY = Math.max(maxSlabY, floorSlabData.positions[i]);
}
assert.ok(maxSlabY <= 15 - 0.15, `верх перекрытия ниже плоскости кровли (${maxSlabY})`);
assert.ok(full447.triangleCount() > 500 && full447.triangleCount() <= 20000,
  `бюджет деталей 5-эт. (${full447.triangleCount()} тр.)`);

// Панельный 9-эт. 111-90 (сдвоенные скошенные балконы, 2-створчатые окна, люки кровли).
const f111 = makeFeature('way/111', 44, 12, { 'design:ref': '111-90-05', 'building:levels': '9' }, { height: 25.2, floors: 9 });
const prep111 = prepareSeriesFeature(f111, pool);
assert.equal(prep111.template.key, '111-90');
assert.equal(prep111.template.windows.cols, 2, '111-90: 2-створчатые окна');
assert.equal(prep111.template.windows.rows, 1, '111-90: без горизонтальной перемычки');
assert.equal(frameCellFor('window', prep111.template.windows), 4, '111-90: ячейка атласа 2×1');
assert.equal(prep111.template.balconies.kind, 'balcony');
assert.equal(prep111.template.balconies.pairSize, 2, '111-90: сдвоенные балконы');
assert.equal(prep111.template.balconies.sides, 'non-primary', '111-90: балконы на фасаде без подъездов');
assert.equal(prep111.template.balconies.railStyle, 'screen');
assert.ok(prep111.template.balconies.sideScreens && prep111.template.balconies.divider,
  '111-90: боковые экраны и перегородка');
assert.equal(prep111.template.balconies.sideSlots, 1, '111-90: одна прорезь на этаж в боковом экране');
assert.equal(prep111.template.entrances.sideWalls, true, '111-90: портал входа с боковыми стенками');
assert.equal(prep111.template.entrances.steps, 0, '111-90: вход без ступеней');
// Сдвоенные байки: пары соседних байков с шагом spacingBays (шаг панели 3.4 м).
assert.equal(prep111.template.bayWidthMeters, 3.4);
const pairEdge = { bays: 13 };
assert.deepEqual(
  balconyBayIndices(pairEdge, prep111.template.balconies),
  [1, 2, 6, 7],
  '111-90: пары балконных байков [1,2], [6,7]'
);
assert.equal(prep111.template.roof.materialId, 'roof_flat_light', '111-90: светлая плоская кровля');
assert.equal(frameCellFor('stairWindow', prep111.template.windows), 6, '111-90: одиночное короткое лестничное окно (1×1)');
const full111 = generateDetailsForPrep(prep111, { mode: 'full' });
assert.equal(isPitchedRoofRecord({ recognizedRoofMaterial: 'roof_tiles_red' }, prep111.template), false, '111-90 — плоская по шаблону');
const keys111 = full111.classKeys();
assert.ok(keys111.includes('glass') && keys111.includes('windowFrame'), '111-90: стекло и рамы');
assert.ok(keys111.includes('accentLight'), '111-90: белые экраны/перегородки балконов');
assert.ok(keys111.includes('metalDark'), 'поручни балконов/кровля');
assert.ok(keys111.includes('roofEquip'), 'вентшахты/люки/лифтовая надстройка');
assert.ok(keys111.includes('concreteDark'), 'прорези боковых экранов');
assert.ok(keys111.includes('interiorWall') && keys111.includes('interiorFloor'), '111-90: интерьеры');
assertBufferNormals(full111, '111-90 full');
const plan111 = buildFacadePlan(prep111);
const primary111 = prep111.layout.facades[0];
const balconyPlans111 = plan111.edges.filter((ep) => ep.balconyBays.size > 0);
assert.ok(balconyPlans111.length > 0, '111-90: есть балконные байки');
assert.ok(balconyPlans111.every((ep) => ep.edge.index !== primary111),
  '111-90: балконы только на фасаде без подъездов');
assert.ok(balconyPlans111.every((ep) => ep.balconyBays.size === 4),
  '111-90: на длинном фасаде две пары (4 байка)');
const balconyDoorMods111 = plan111.modules.filter((m) => m.type === 'balconyDoor');
assert.equal(balconyDoorMods111.length, 4 * (9 - 1), '111-90: балконные двери на 8 этажах пар');
const doorOut111 = plan111.modules.filter((m) => m.type === 'entranceDoor');
assert.ok(doorOut111.every((m) => m.edgeIndex === primary111), '111-90: подъезды на основном фасаде');
assert.equal(doorOut111.length, 3, '111-90: 3 подъезда на 13 байках (шаг 4: 3 оконных + лестничный)');
const stairWin111 = plan111.modules.filter((m) => m.type === 'stairWindow');
assert.equal(stairWin111.length, 3 * (9 - 1) * 2, '111-90: пара лестничных окон на каждом этаже над подъездом');
assert.ok(stairWin111.every((m) => m.edgeIndex === primary111), '111-90: лестничные окна только на фасаде с подъездами');
const stairPairs111 = new Map();
for (const m of stairWin111) {
  const k = `${m.edgeIndex}|${m.bay}|${m.floor}`;
  if (!stairPairs111.has(k)) stairPairs111.set(k, []);
  stairPairs111.get(k).push(m);
}
assert.equal(stairPairs111.size, 3 * (9 - 1), '111-90: по паре окон на 24 этаже-байка');
for (const pair of stairPairs111.values()) {
  assert.equal(pair.length, 2, '111-90: два лестничных окна в паре');
  pair.sort((a, b) => a.tCenter - b.tCenter);
  assert.ok(pair[0].tCenter < pair[1].tCenter, 'лестничные окна разнесены по горизонтали');
  assert.ok(pair[0].openingT1 <= pair[1].openingT0 - 0.12, 'между лестничными окнами есть простенок');
  assert.equal(pair[0].y0, pair[1].y0, 'лестничные окна на одной высоте');
  assert.ok(pair[0].openingT0 >= pair[0].tL && pair[1].openingT1 <= pair[1].tR, 'пара окон внутри байка');
}
// Люки на кровле: 8 боксов с крышками в 2 ряда (плюс лифтовая надстройка).
const roofEquip111 = full111.byClass.get('roofEquip');
assert.ok(roofEquip111 && full111.triangleCount('roofEquip') >= 17 * 12,
  `111-90: 8 люков с крышками + лифтовая надстройка (${full111.triangleCount('roofEquip')} тр.)`);
const stats111 = glowPlanStats(prep111, plan111);
const windowOpenings111 = plan111.counts.window + plan111.counts.balconyDoor
  + (plan111.counts.stairWindow || 0);
const glowTris111 = full111.triangleCount('windowGlow');
const litRatio111 = stats111.litWindow / windowOpenings111;
assert.ok(glowTris111 > 0 && glowTris111 % 2 === 0, `111-90: квады windowGlow (${glowTris111} тр.)`);
assert.ok(litRatio111 >= 0.30 - 1e-9 && litRatio111 <= 0.50 + 1e-9,
  `111-90: доля светящихся квартирных окон ${(litRatio111 * 100).toFixed(1)}% в пределах 30–50%`);
assert.equal(glowTris111 / 2, stats111.litWindow + stats111.litEntrance,
  '111-90: число квадов = квартирные окна + подъездные фрамуги');
assert.ok(full111.triangleCount() > 500 && full111.triangleCount() <= 30000,
  `бюджет деталей 9-эт. (${full111.triangleCount()} тр.)`);

// Серия дома в карточке (SidePanel).
{
  const { houseSeriesLabel } = await import('../src/ui/SidePanel.js');
  assert.equal(
    houseSeriesLabel({ seriesSidecar: {
      mapperCanonical: '111-90 (ОКПС-90)', family: '111-90 (ОКПС-90 / Омск-90)', seriesRaw: 'III-90',
    } }),
    '111-90 (ОКПС-90)', 'карточка: каноническая серия дома из sidecar'
  );
  assert.equal(
    houseSeriesLabel({ seriesSidecar: {
      mapperCanonical: '', family: 'прочее / индивидуальный проект / неясный код', seriesRaw: '163/5-11-1',
    } }),
    'индивидуальный проект', 'карточка: индивидуальный проект без выдуманной серии'
  );
  assert.equal(
    houseSeriesLabel({
      seriesSidecar: null, type: 'apartments', category: 'residential', floors: 5, height: 15,
      feature: { properties: {} },
    }),
    '', 'карточка: без данных серия не выдумывается'
  );
  const sidecarRec = {
    type: 'apartments', category: 'residential', floors: 5, height: 15,
    feature: { properties: {} },
    seriesSidecar: {
      mapperCanonical: '1-335', family: '1-335 / 1-335А (модификации)', seriesRaw: '1-335-А',
      textureSetId: 'khrush_panel_335',
    },
  };
  assert.equal(houseSeriesLabel(sidecarRec), '1-335', 'карточка: серия 1-335 из sidecar');
}

// Сложный контур и двор: окна/интерьеры и обрезанные по контуру перегородки.
const fL = {
  id: 'way/L', footprint: [
    new Vector2(0, 0), new Vector2(20, 0), new Vector2(20, 10),
    new Vector2(10, 10), new Vector2(10, 20), new Vector2(0, 20),
  ],
  tags: { 'design:ref': '1-335-А', 'building:levels': '5' },
  height: 15, floors: 5, baseElevation: 0, foundation: 0, buildingType: 'apartments', area: 400,
};
const prepL = prepareSeriesFeature(fL, pool);
assert.equal(prepL.layout.eligible, false);
const planL = buildFacadePlan(prepL);
assert.ok(planL.counts.window > 0, 'сложный контур получает сетку окон');
assert.equal(planL.simple, false);
const fullL = generateDetailsForPrep(prepL, { mode: 'full' });
assert.ok(fullL.classKeys().includes('glass') && fullL.classKeys().includes('interiorFloor'),
  'сложный контур: стекло и перекрытия');
assert.ok(fullL.classKeys().includes('interiorWall') && fullL.triangleCount('interiorWall') > 0,
  'сложный контур: перегородки внутри');
assert.ok(fullL.classKeys().includes('windowGlow') && fullL.triangleCount('windowGlow') > 0,
  'сложный контур: светящиеся окна');
assertBufferNormals(fullL, 'complex L');
// Перегородки L-образного контура не выходят в отсутствующий угол (x>10, z>10).
const lWalls = fullL.byClass.get('interiorWall');
let outsideL = 0;
for (let i = 0; i < lWalls.positions.length; i += 3) {
  if (lWalls.positions[i] > 10.05 && lWalls.positions[i + 2] > 10.05) outsideL++;
}
assert.equal(outsideL, 0, 'перегородки L-образного контура обрезаны по футпринту');
assert.ok(fullL.triangleCount() > 0);
assert.equal(generateDetailsForPrep(prepL, { mode: 'off' }).triangleCount(), 0);
assertBufferNormals(fullL, 'complex L');

const fCourt = makeFeature('way/court', 24, 14, { 'design:ref': '1-447С-33', 'building:levels': '5' });
fCourt.holes = [[new Vector2(-3, -2), new Vector2(3, -2), new Vector2(3, 2), new Vector2(-3, 2)]];
const prepCourt = prepareSeriesFeature(fCourt, pool);
assert.equal(prepCourt.layout.eligible, false);
const fullCourt = generateDetailsForPrep(prepCourt, { mode: 'full' });
assert.ok(fullCourt.classKeys().includes('glass'), 'двор: окна на кольцах');
assert.ok(fullCourt.classKeys().includes('interiorWall') && fullCourt.triangleCount('interiorWall') > 0,
  'двор: перегородки внутри');
const courtWalls = fullCourt.byClass.get('interiorWall');
let insideHole = 0;
for (let i = 0; i < courtWalls.positions.length; i += 3) {
  const x = courtWalls.positions[i], z = courtWalls.positions[i + 2];
  if (x > -2.95 && x < 2.95 && z > -1.95 && z < 1.95) insideHole++;
}
assert.equal(insideHole, 0, 'перегородки не проходят через двор');
assertBufferNormals(fullCourt, 'courtyard');
assert.ok(fullCourt.triangleCount() > 0);

// Скатная кровля: совместимые трубы/шахты; complex roof — без кровельных деталей.
const fPitch = makeFeature('way/pitch', 20, 10, { 'design:ref': '1-447С-33', 'building:levels': '5' }, {
  recognizedRoofMaterial: 'roof_tiles_red',
});
const prepPitch = prepareSeriesFeature(fPitch, pool);
const fullPitch = generateDetailsForPrep(prepPitch, { mode: 'full' });
assert.ok(fullPitch.classKeys().includes('roofEquip'), 'скатная кровля: трубы/вентшахты');
const silPitch = generateDetailsForPrep(prepPitch, { mode: 'silhouette' });
assert.ok(!silPitch.classKeys().includes('roofEquip'), 'silhouette: без кровельных надстроек');
const fPitchComplex = {
  ...fL, id: 'way/pitchL', recognizedRoofMaterial: 'roof_tiles_red',
};
const fullPitchComplex = generateDetailsForPrep(prepareSeriesFeature(fPitchComplex, pool), { mode: 'full' });
assert.ok(!fullPitchComplex.classKeys().includes('roofEquip'), 'сложная кровля без кровельных надстроек');

// Режимы детализации.
const sil447 = generateDetailsForPrep(prep447, { mode: 'silhouette' });
const off447 = generateDetailsForPrep(prep447, { mode: 'off' });
assert.equal(off447.triangleCount(), 0, 'off — деталей нет');
assert.ok(sil447.triangleCount() > 0 && sil447.triangleCount() < full447.triangleCount(),
  'silhouette — меньше деталей, чем full');
assert.ok(!sil447.classKeys().includes('roofEquip'), 'silhouette без кровельного оборудования');
assert.ok(!sil447.classKeys().includes('interiorWall') && !sil447.classKeys().includes('interiorFloor'),
  'silhouette без интерьеров');
assert.ok(sil447.classKeys().includes('glass') && sil447.classKeys().includes('windowFrame'),
  'silhouette сохраняет стеклянные окна и рамы');
assert.ok(sil447.classKeys().includes('windowGlow') && sil447.triangleCount('windowGlow') > 0,
  'silhouette сохраняет светящиеся окна');
assert.ok(!off447.classKeys().includes('windowGlow'), 'off: windowGlow отсутствует');
assert.ok(sil447.classKeys().includes('concreteDark') && sil447.classKeys().includes('metalDark'),
  'silhouette сохраняет цоколь/решётки');

// Батчинг по (группа, класс) и меши для редактирования.
const batches = buildSeriesDetailBatches(scene, [prep447, prep111], {
  mode: 'full', groupKey: () => 'tile0',
});
assert.ok(batches.length >= 4, 'несколько классов материалов в батчах');
for (const b of batches) {
  assert.ok(b.mesh && b.starts.length === b.featureIds.length);
  assert.ok(b.mesh.metadata === null || b.mesh.metadata === undefined || typeof b.mesh.metadata === 'object');
  assert.ok(b.mesh.material === getDetailMaterial(scene, b.detailClass), 'материал батча = материал класса');
}
const offBatches = buildSeriesDetailBatches(scene, [prep447], { mode: 'off' });
assert.equal(offBatches.length, 0, 'off — батчей деталей нет');
const editMeshes = buildSeriesDetailMeshes(scene, prep447, { mode: 'full', center: { x: 0, z: 0 } });
assert.ok(editMeshes.length >= 2, 'меши деталей редактируемого здания');
for (const m of editMeshes) {
  assert.ok(m.mesh.material === getDetailMaterial(scene, m.detailClass));
  assert.ok(m.triangles > 0);
}
console.log('детали/кровля/режимы/батчинг: OK');
console.log(`  треугольники деталей: 1-447С full=${full447.triangleCount()} sil=${sil447.triangleCount()}, 111-90 full=${full111.triangleCount()}`);

// --- 4. Интеграция CityBuilder: батчи, picking, detach/rebuild, editable, режимы ---
assert.equal(getSeriesDetailsMode(''), 'full', 'режим по умолчанию full');
assert.equal(getSeriesDetailsMode('?seriesDetails=silhouette'), 'silhouette');
assert.equal(getSeriesDetailsMode('?quality=low'), 'off');
assert.equal(getSeriesDetailsMode('?seriesDetails=bad'), 'full');

const projection = {
  bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 },
  center: { x: 0, z: 0 },
  extent: { width: 400, depth: 400 },
};
function makeCityRecord(id, cx, props, sidecar = null) {
  const v = (x, z) => new Vector3(x, 0, z);
  return {
    id, osmId: id, type: 'apartments', category: 'residential',
    floors: 5, height: 15, area: 400,
    centroid: new Vector3(cx, 0, 0),
    polygons: [{
      outer: [v(cx - 10, -5), v(cx + 10, -5), v(cx + 10, 5), v(cx - 10, 5)],
      holes: [],
    }],
    feature: {
      type: 'Feature',
      properties: { '@id': id, building: 'apartments', 'building:levels': '5', ...props },
      geometry: null,
    },
    facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
    recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
    seriesSidecar: sidecar, baseElevation: 0,
  };
}
const rec1 = makeCityRecord('way/900001', 20, { 'design:ref': '1-447С-33' });
const rec2 = makeCityRecord('way/900002', 60, {}, {
  seriesRaw: '1-335-А', family: '1-335 / 1-335А', mapperCanonical: '1-335',
  textureSetId: 'khrush_panel_335',
});
const scene3 = new Scene(new NullEngine());
const catalog3 = await MaterialCatalog.load(scene3, {
  manifest,
  createTexture: async () => new Texture(null, scene3, false, true),
});
const pool3 = new OmskBuildingMaterialPool(scene3, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalog3, pool3);
const builder3 = new CityBuilder(scene3, {
  records: [rec1, rec2], projection, materialCatalog: catalog3,
  seriesPool: pool3, seriesDetails: 'full',
});
const city3 = await builder3.build();

assert.equal(rec1.roofMaterial, 'roof_tiles_dark', '1-447С получает тёмно-серую черепицу');
assert.equal(rec2.roofMaterial, 'roof_tiles_dark', '1-335 (по sidecar) получает скатную кровлю');
for (const key of ['111-90', '97', '1-464d', 'panel_brezh', 'brick_brezh', 'panel_highrise', 'brick_highrise']) {
  const tpl = (await import('../src/city/series/seriesTemplates.js')).getTemplateByKey(key);
  assert.equal(tpl.roof.form, 'flat', `${key} — плоская кровля по шаблону`);
  assert.equal(isPitchedRoofRecord({ recognizedRoofMaterial: 'roof_tiles_red' }, tpl), false);
}
const roofBuckets3 = city3.tileMeshes.filter((m) => m.metadata.part === 'roof');
let roofMaxY = -Infinity;
for (const m of roofBuckets3) {
  const pos = m.getVerticesData('position');
  for (let i = 1; i < pos.length; i += 3) roofMaxY = Math.max(roofMaxY, pos[i]);
}
assert.ok(roofMaxY > 16.5, `вальмовая крыша поднята над карнизом (${roofMaxY})`);

const detailBuckets = city3.tileMeshes.filter((m) => m.metadata.part === 'seriesDetail');
const seriesWallBuckets = city3.tileMeshes.filter((m) => m.metadata.part === 'wall' && m.metadata.series);
assert.ok(seriesWallBuckets.length >= 2, 'стеновые батчи по наборам серий');
assert.ok(detailBuckets.length >= 8, 'детали слиты в батчи по классам (а не по зданиям)');
assert.ok(detailBuckets.length < 30, 'нет отдельного меша на балкон/здание');
const allIds = new Set(city3.tileMeshes.flatMap((m) => m.metadata.records.map((r) => r.id)));
assert.ok(allIds.has('way/900001') && allIds.has('way/900002'), 'оба здания в тайлах');
for (const m of detailBuckets) {
  assert.equal(m.metadata.buildingTile, true);
  assert.ok(m.metadata.starts.length === m.metadata.records.length);
  assert.equal(m.parent, city3.layers.buildings, 'детали в слое зданий');
  assert.equal(m.material, getDetailMaterial(scene3, m.metadata.detailClass));
  assert.ok(m.getTotalIndices() > 0);
}
let detailTrisTotal = 0;
for (const m of detailBuckets) detailTrisTotal += m.getTotalIndices() / 3;
assert.ok(detailTrisTotal > 500 && detailTrisTotal < 60000, `суммарный бюджет деталей (${detailTrisTotal} тр.)`);

// windowGlow-батчи зарегистрированы в NightGlow и подчиняются слою buildings.
const glowBuckets3 = detailBuckets.filter((m) => m.metadata.detailClass === 'windowGlow');
assert.ok(glowBuckets3.length > 0, 'в CityBuilder есть батчи windowGlow');
const glowMat3 = getDetailMaterial(scene3, 'windowGlow');
assert.ok(city3.nightGlow.materials.has(glowMat3), 'материал windowGlow зарегистрирован в NightGlow');
for (const m of glowBuckets3) {
  assert.ok(city3.nightGlow.meshes.has(m), 'windowGlow-батч зарегистрирован в NightGlow');
  assert.equal(m.isEnabled(), false, 'днём windowGlow-батч скрыт');
}
city3.nightGlow.setNight(1);
assert.ok(glowBuckets3.every((m) => m.isEnabled()), 'ночью windowGlow-батчи включены');
assert.ok(glowMat3.emissiveColor.r > 0.9 && glowMat3.alpha > 0.9, 'ночью материал windowGlow светится');
city3.layers.buildings.setEnabled(false);
assert.ok(glowBuckets3.every((m) => !m.isEnabled()), 'слой зданий скрывает светящиеся окна');
city3.layers.buildings.setEnabled(true);
assert.ok(glowBuckets3.every((m) => m.isEnabled()), 'возврат слоя зданий показывает светящиеся окна');
city3.nightGlow.setNight(0);
assert.ok(glowBuckets3.every((m) => !m.isEnabled()), 'днём после ночи windowGlow снова скрыт');
assert.equal(glowMat3.emissiveColor.r, 0, 'днём эмиссия windowGlow 0');

// Скрытие слоя зданий скрывает и детали (общий родитель layers.buildings).
city3.layers.buildings.setEnabled(false);
assert.equal(detailBuckets[0].isEnabled(), false, 'слой зданий скрывает детали');
city3.layers.buildings.setEnabled(true);
assert.equal(detailBuckets[0].isEnabled(), true, 'возврат слоя показывает детали');

const picker3 = new Picker(scene3, city3, {});
for (const m of detailBuckets) {
  m.metadata.records.forEach((r, i) => {
    const faceId = m.metadata.starts[i];
    assert.equal(CityBuilder.resolveFace(m, faceId).id, r.id, 'resolveFace по грани детали');
    assert.equal(picker3.resolvePick({ hit: true, pickedMesh: m, faceId }).id, r.id, 'Picker по детали');
  });
}

// Извлечение серийного здания: уходят стены/крыша/все детальные бакеты, остальные сохраняют детали.
const affected = city3.tileMeshes.filter((m) => m.metadata.records.includes(rec1));
assert.ok(affected.some((m) => m.metadata.part === 'seriesDetail'), 'у записи есть детальные бакеты');
const affectedCount = affected.length;
const affectedGlow = affected.filter((m) => m.metadata.detailClass === 'windowGlow');
assert.ok(affectedGlow.length > 0, 'у записи есть windowGlow-батч');
const standalone = city3.builder.detachRecord(rec1);
assert.ok(affected.every((m) => m.isDisposed()), 'все затронутые бакеты (включая детали) пересобраны');
assert.ok(affectedCount >= 6, 'стена + крыша + несколько классов деталей');
assert.ok(city3.tileMeshes.every((m) => !m.metadata.records.includes(rec1)), 'записи нет ни в одном бакете, включая детали');
for (const gm of affectedGlow) {
  assert.equal(city3.nightGlow.meshes.has(gm), false, 'старый windowGlow-батч снят с NightGlow');
}
assert.ok([...city3.nightGlow.meshes].every((m) => !m.isDisposed()), 'в NightGlow нет disposed-мешей после пересборки');
assert.ok(standalone?.metadata?.editable && standalone.metadata.record === rec1);
assert.ok(standalone.metadata.roofMesh, 'у редактируемого меша есть крыша');
assert.ok(Array.isArray(standalone.metadata.detailMeshes) && standalone.metadata.detailMeshes.length >= 2,
  'редактируемый меш серийного дома содержит детали');
const editableGlow = (standalone.metadata.detailMeshes || []).filter((dm) => dm.metadata.detailClass === 'windowGlow');
assert.ok(editableGlow.length > 0, 'редактируемый дом содержит windowGlow');
for (const dm of editableGlow) {
  assert.ok(city3.nightGlow.meshes.has(dm), 'windowGlow редактируемого меша зарегистрирован в NightGlow');
}
for (const dm of standalone.metadata.detailMeshes) {
  assert.equal(dm.metadata.record, rec1);
  assert.equal(dm.metadata.editable, true);
  assert.equal(picker3.resolvePick({ hit: true, pickedMesh: dm, faceId: 0 }).id, rec1.id, 'picking дочерней детали');
  assert.equal(dm.parent, standalone);
}
assert.ok(Math.abs(standalone.position.x - rec1.centroid.x) < 1e-6 && Math.abs(standalone.position.z - rec1.centroid.z) < 1e-6,
  'редактируемый меш центрирован на центроиде');

const rec2Details = city3.tileMeshes.filter((m) => m.metadata.part === 'seriesDetail' && m.metadata.records.includes(rec2));
assert.ok(rec2Details.length >= 2, 'после извлечения сосед сохраняет детали');
assert.ok(rec2Details.every((m) => m.getTotalIndices() > 0));

// Перестройка высоты серийного дома сохраняет детали.
rec1.height = 18;
rec1.floors = 6;
rec1.centroid.y = 0;
const rebuiltEdit = city3.factory.createEditableMesh(rec1);
assert.ok(rebuiltEdit.metadata.detailMeshes?.length >= 2, 'после смены высоты детали пересобраны');
rebuiltEdit.dispose();

// Переключение режима детализации меняет состав деталей без ошибок.
const prevMode = builder3.seriesDetails;
builder3.seriesDetails = 'off';
const createdOff = builder3._createSeriesDetailBuckets([rec2], '99|99');
assert.equal(createdOff.length, 0, 'off — детальные бакеты не создаются');
builder3.seriesDetails = 'silhouette';
const createdSil = builder3._createSeriesDetailBuckets([rec2], '98|98');
assert.ok(createdSil.length > 0, 'silhouette — детали создаются');
assert.ok(createdSil.every((m) => m.metadata.detailClass !== 'roofEquip'), 'silhouette без кровельного оборудования');
assert.ok(createdSil.some((m) => m.metadata.detailClass === 'glass'), 'silhouette: стекло остаётся');
assert.ok(createdSil.some((m) => m.metadata.detailClass === 'windowGlow'), 'silhouette: windowGlow остаётся');
assert.ok(createdSil.every((m) => m.metadata.detailClass !== 'interiorWall'), 'silhouette без интерьеров');
builder3.seriesDetails = prevMode;

// Режим off: legacy-текстура с окнами и цельные квады стен, деталей нет.
const scene4 = new Scene(new NullEngine());
const catalog4 = await MaterialCatalog.load(scene4, {
  manifest,
  createTexture: async () => new Texture(null, scene4, false, true),
});
const pool4 = new OmskBuildingMaterialPool(scene4, '/textures/omsk', {
  wallVariant: 'windowed',
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalog4, pool4);
const recOff = makeCityRecord('way/900003', 20, { 'design:ref': '1-447С-33' });
const city4 = await new CityBuilder(scene4, {
  records: [recOff], projection, materialCatalog: catalog4,
  seriesPool: pool4, seriesDetails: 'off',
}).build();
assert.equal(city4.tileMeshes.filter((m) => m.metadata.part === 'seriesDetail').length, 0,
  'off: детальных батчей нет');
assert.equal(city4.tileMeshes.filter((m) => m.metadata.detailClass === 'windowGlow').length, 0,
  'off: windowGlow не создаётся');
assert.equal(city4.nightGlow.meshes.size, 0, 'off: NightGlow пуст');
const wallOff = city4.tileMeshes.find((m) => m.metadata.part === 'wall' && m.metadata.series);
assert.ok(wallOff, 'off: серийная стена существует');
assert.equal(wallOff.getVerticesData('position').length / 3, 16,
  'off: legacy-стена — 4 цельных ребра (16 вершин)');
assert.ok(catalog4.getDefinition('series_khrush_brick_447s').maps.albedo.endsWith('/albedo.jpg'));
console.log(`CityBuilder/picking/Edit: батчей деталей ${detailBuckets.length}, суммарно ${detailTrisTotal} тр., извлечение и режимы OK`);

// --- 5. Полная сборка города с sidecar и деталями (бюджет треугольников) ---
const fullGeo = JSON.parse(readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8'));
const fullProjection = createProjection(fullGeo.features, fullGeo.projection);
const fullRecords = buildBuildingRecords(fullGeo, fullProjection, curatedNameSet());
applyFacadeRecognition(fullRecords, JSON.parse(readFileSync(new URL('../public/data/omsk_facades.json', import.meta.url), 'utf8')));
applyRoofRecognition(fullRecords, JSON.parse(readFileSync(new URL('../public/data/omsk_roofs.json', import.meta.url), 'utf8')));
const sidecarData = JSON.parse(readFileSync(new URL('../public/data/omsk_series.json', import.meta.url), 'utf8'));
assert.equal(applySeriesRecognition(fullRecords, sidecarData), sidecarData.stats.matched, 'применён sidecar');
// Районные правила хрущёвок: правый берег Иртыша и магистральные улицы (реальные дороги/вода).
const fullWater = JSON.parse(readFileSync(new URL('../public/data/omsk_water.geojson', import.meta.url), 'utf8'));
const fullRoads = JSON.parse(readFileSync(new URL('../public/data/omsk_roads.geojson', import.meta.url), 'utf8'));
const zoneStats = classifyKhrushchevkaZones(fullRecords, {
  water: fullWater, roads: fullRoads, projection: fullProjection,
});
assert.ok(zoneStats.rightBank > 0 && zoneStats.central > 0, 'зоны правого берега классифицированы');

const sceneFull = new Scene(new NullEngine());
const catalogFull = await MaterialCatalog.load(sceneFull, {
  manifest, createTexture: async () => new Texture(null, sceneFull, false, true),
});
const poolFull = new OmskBuildingMaterialPool(sceneFull, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalogFull, poolFull);
const fullCity = await new CityBuilder(sceneFull, {
  records: fullRecords, projection: fullProjection, materialCatalog: catalogFull,
  seriesPool: poolFull, seriesDetails: 'full',
}).build();

const regularFull = fullRecords.filter((r) => !LANDMARK_MODELS[r.id]);
const wallsFull = fullCity.tileMeshes.filter((m) => m.metadata.part === 'wall');
const roofsFull = fullCity.tileMeshes.filter((m) => m.metadata.part === 'roof');
const detailsFull = fullCity.tileMeshes.filter((m) => m.metadata.part === 'seriesDetail');
const wallIdSet = new Set(wallsFull.flatMap((m) => m.metadata.records.map((r) => r.id)));
const roofIdSet = new Set(roofsFull.flatMap((m) => m.metadata.records.map((r) => r.id)));
assert.equal(wallIdSet.size, regularFull.length, 'все обычные здания в стеновых батчах');
assert.equal(roofIdSet.size, regularFull.length, 'все обычные здания в кровельных батчах');

// Группа высоток Красный Путь 101–105: белый/жёлтый кирпич + 2 нижних этажа красным.
const kp101Ids = new Set([
  'way/377451734', 'way/377451731', 'way/523223110', 'way/523223104',
  'way/377451725', 'way/523223112', 'way/523223106',
  'way/377451726', 'way/377451729', 'way/377451732', 'way/377451728',
  'way/523223108', 'way/478014882', 'way/159965172',
]);
const kpUpper = wallsFull.filter((m) => m.metadata.series === 'kp_white_yellow_brick');
const kpLower = wallsFull.filter((m) => m.metadata.series === 'kp_red_brick');
const kpUpperIds = new Set(kpUpper.flatMap((m) => m.metadata.records.map((r) => r.id)));
const kpLowerIds = new Set(kpLower.flatMap((m) => m.metadata.records.map((r) => r.id)));
assert.equal(kpUpperIds.size, 14, '14 высоток Красный Путь 101–105 (включая 105В): белый/жёлтый кирпич');
assert.equal(kpLowerIds.size, 14, '14 высоток Красный Путь 101–105 (включая 105В): красный кирпич нижних 2 этажей');
assert.ok([...kpUpperIds].every((id) => kp101Ids.has(id)) && [...kpLowerIds].every((id) => kp101Ids.has(id)),
  'текстуры группы назначены только 14 домам участка');
const kpLowerTris = kpLower.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
const kpUpperTris = kpUpper.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
assert.ok(kpLowerTris > 0 && kpUpperTris > kpLowerTris * 2, 'нижняя полоса красного кирпича — 2 этажа, верхняя — остальные');
for (const id of kp101Ids) {
  const rec = fullRecords.find((r) => r.id === id);
  const ser = resolveSeriesForRecord(rec);
  assert.equal(ser?.textureSetId, 'kp_white_yellow_brick', `${id}: верх — белый/жёлтый кирпич`);
  assert.equal(ser?.lowerTextureSetId, 'kp_red_brick', `${id}: низ — красный кирпич`);
  assert.equal(ser?.lowerFloors, 2, `${id}: красные 2 нижних этажа`);
}
const kpAdjacent = fullRecords.find((r) => r.id === 'way/1227277066'); // Красный Путь, 105А — вне группы
assert.notEqual(resolveSeriesForRecord(kpAdjacent)?.textureSetId, 'kp_white_yellow_brick',
  '105А вне группы не перекрашивается');
assert.ok(detailsFull.length > 0 && detailsFull.length < regularFull.length / 10, 'детали слиты в тайловые батчи');
let fullDetailTris = 0;
const detailRecordIds = new Set();
for (const m of detailsFull) {
  assert.ok(m.metadata.buildingTile && m.metadata.starts.length === m.metadata.records.length);
  assert.equal(m.parent, fullCity.layers.buildings);
  fullDetailTris += m.getTotalIndices() / 3;
  for (const r of m.metadata.records) detailRecordIds.add(r.id);
}
assert.ok(detailRecordIds.size > 500, `детализировано серийных домов: ${detailRecordIds.size}`);
assert.ok(fullDetailTris > 500000 && fullDetailTris < 15000000,
  `суммарный бюджет деталей города: ${Math.round(fullDetailTris)} тр.`);
const glowBatchesFull = detailsFull.filter((m) => m.metadata.detailClass === 'windowGlow');
assert.ok(glowBatchesFull.length > 0, 'в полном городе есть батчи windowGlow');
assert.ok(glowBatchesFull.every((m) => fullCity.nightGlow.meshes.has(m)), 'все windowGlow-батчи города в NightGlow');
assert.ok(fullCity.nightGlow.materials.has(getDetailMaterial(sceneFull, 'windowGlow')), 'windowGlow в материалах NightGlow');
const sidecarInCity = regularFull.filter((r) => r.seriesSidecar).length;
assert.equal(sidecarInCity, sidecarData.stats.matched, 'записи sidecar в городе');

// Хрущёвки правого берега: цвет Ленинградской пл., 1 у всех, модель Л1 — у магистралей.
const beigeWalls = fullRecords.filter((r) => String(r.facadeMaterial || '') === 'series_khrush_stucco_beige');
const centralKhrush = beigeWalls.filter((r) => r.khrushZone === 'right-bank-central');
const rightOnlyKhrush = beigeWalls.filter((r) => r.khrushZone === 'right-bank');
assert.ok(centralKhrush.length > 100, `хрущёвок у магистралей правого берега: ${centralKhrush.length}`);
assert.ok(rightOnlyKhrush.length > 200, `хрущёвок правого берега вне магистралей: ${rightOnlyKhrush.length}`);
assert.ok(beigeWalls.every((r) => r.khrushZone), 'бежевая штукатурка только у зданий правого берега');
const leftBeige = fullRecords.filter((r) => !r.khrushZone && String(r.facadeMaterial || '') === 'series_khrush_stucco_beige');
assert.equal(leftBeige.length, 0, 'левый берег не получает бежевую штукатурку');
for (const r of centralKhrush) {
  const s = resolveSeriesForRecord(r);
  assert.equal(s?.templateKey, 'khrush_central_stalin', `${r.id}: у магистрали модель Л1`);
  assert.equal(s?.textureSetId, 'khrush_stucco_beige', `${r.id}: бежевая штукатурка`);
}
for (const r of rightOnlyKhrush) {
  const s = resolveSeriesForRecord(r);
  assert.ok(s?.templateKey && s.templateKey !== 'khrush_central_stalin',
    `${r.id}: вне магистралей исходный шаблон (${s?.templateKey})`);
}
// Красный кирпич по справочнику (khrush_brick) не перекрашивается в бежевый.
const brickMat = (r) => {
  const m = String(r.facadeMaterial || '');
  return m === 'series_fallback_brick_khrush' || m.startsWith('series_khrush_brick_');
};
const isKhrFloor = (r) => {
  const f = Math.round(Number(r.floors) || 0);
  return f >= 4 && f <= 6;
};
const rightBrick = fullRecords.filter((r) => r.khrushZone && isKhrFloor(r) && brickMat(r));
const centralBrick = rightBrick.filter((r) => r.khrushZone === 'right-bank-central');
const rightBrickOnly = rightBrick.filter((r) => r.khrushZone === 'right-bank');
assert.ok(rightBrick.length > 0 && centralBrick.length > 0, 'на правом берегу есть кирпичные хрущёвки');
assert.ok(rightBrickOnly.length > 0, 'есть кирпичные хрущёвки вне магистралей');
for (const r of rightBrick) {
  const s = resolveSeriesForRecord(r);
  assert.ok(isBrickKhrushchevkaTextureSet(s?.textureSetId), `${r.id}: исходный красный кирпич сохранён (${s?.textureSetId})`);
  assert.notEqual(s?.textureSetId, 'khrush_stucco_beige', `${r.id}: кирпич не заменён бежевой штукатуркой`);
}
for (const r of centralBrick) {
  assert.equal(resolveSeriesForRecord(r)?.templateKey, 'khrush_central_stalin', `${r.id}: кирпичная у магистрали — модель Л1`);
}
for (const r of rightBrickOnly) {
  assert.notEqual(resolveSeriesForRecord(r)?.templateKey, 'khrush_central_stalin', `${r.id}: кирпичная вне магистралей без модели Л1`);
}
const leftKhrush = fullRecords.filter((r) => !r.khrushZone
  && isKhrFloor(r)
  && /^series_(khrush_|fallback_(panel|brick)_khrush$)/.test(String(r.facadeMaterial || '')));
assert.ok(leftKhrush.length > 0, 'на левом берегу хрущёвки остались со старыми материалами');
const beigeBuckets = wallsFull.filter((m) => m.metadata.series === 'khrush_stucco_beige');
assert.ok(beigeBuckets.length > 0, 'стеновые батчи бежевой штукатурки в городе');
const brickBuckets = wallsFull.filter((m) => m.metadata.series === 'fallback_brick_khrush' || String(m.metadata.series || '').startsWith('khrush_brick_'));
assert.ok(brickBuckets.length > 0, 'стеновые батчи кирпичных хрущёвок в городе');
const records111 = regularFull.filter((r) => {
  const s = resolveSeriesForRecord(r);
  return resolveSeriesTemplate(r, s)?.template?.key === '111-90';
});
assert.ok(records111.length > 0, 'в полном городе есть дома 111-90');
assert.ok(records111.every((r) => r.roofMaterial === 'roof_flat_light'),
  `111-90 в городе получает светлую плоскую кровлю (${records111.length} домов)`);
assert.ok(records111.every((r) => resolveSeriesForRecord(r)?.textureSetId === 'fallback_panel_brezh'),
  `все дома 111-90 получают текстуру «Брежневка панель» (${records111.length} домов)`);
const records97 = regularFull.filter((r) => resolveSeriesForRecord(r)?.family === '97 / 111-97');
assert.ok(records97.length > 0, 'в полном городе есть дома 111-97');
assert.ok(records97.every((r) => resolveSeriesForRecord(r)?.textureSetId === 'fallback_panel_brezh'),
  `все дома 111-97 получают текстуру «Брежневка панель» (${records97.length} домов)`);
const records464d = regularFull.filter((r) => resolveSeriesForRecord(r)?.family === '1-464Д');
assert.ok(records464d.length > 0, 'в полном городе есть дома 1-464Д');
assert.ok(records464d.every((r) => resolveSeriesForRecord(r)?.textureSetId === 'fallback_panel_brezh'),
  `все дома 1-464Д получают текстуру «Брежневка панель» (${records464d.length} домов)`);
const shopSignBatches = detailsFull.filter((m) => m.metadata.detailClass === 'shopSign');
assert.ok(shopSignBatches.length > 0, 'у центральных хрущёвок есть витрины/синие вывески');
const shopSignIds = new Set(shopSignBatches.flatMap((m) => m.metadata.records.map((r) => r.id)));
assert.ok(centralKhrush.some((r) => shopSignIds.has(r.id)), 'вывески относятся к центральным хрущёвкам');
assert.ok(centralBrick.some((r) => shopSignIds.has(r.id)), 'кирпичные хрущёвки у магистралей тоже с моделью Л1');
assert.ok(rightOnlyKhrush.every((r) => !shopSignIds.has(r.id)), 'вне магистралей витрин/вывесок нет');
assert.ok(rightBrickOnly.every((r) => !shopSignIds.has(r.id)), 'кирпичные вне магистралей без вывесок');
console.log(`хрущёвки правого берега: бежевых ${beigeWalls.length} (у магистралей ${centralKhrush.length}, ` +
  `вне магистралей ${rightOnlyKhrush.length}), красный кирпич сохранён у ${rightBrick.length} ` +
  `(у магистралей ${centralBrick.length}), левый берег без изменений (${leftKhrush.length})`);
console.log(`полный город: серийных домов ${regularFull.filter((r) => String(r.facadeMaterial || '').startsWith('series_')).length}, ` +
  `с деталями ${detailRecordIds.size}, батчей деталей ${detailsFull.length}, бюджет ${Math.round(fullDetailTris)} тр. (среднее ${(fullDetailTris / detailRecordIds.size).toFixed(0)} тр./дом), sidecar ${sidecarInCity}`);

console.log('\nOK: verify-series-details пройден');
