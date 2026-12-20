/**
 * Headless-проверка автоназначения материалов (задачи 2.1–2.2).
 * Запуск: node scripts/verify-material-rules.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import {
  resolveBuildingMaterials, resolveAllBuildingMaterials, resolveAutoChannelMaterial,
  resolveSeriesForRecord, KHRUSH_BEIGE_TEXTURE_SET, CENTRAL_KHRUSH_TEMPLATE_KEY,
} from '../src/city/materialResolver.js';
import { classifyKhrushchevkaZones } from '../src/data/khrushchevkaZone.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords, categorize } from '../src/data/buildingModel.js';
import { curatedNameSet } from '../src/data/landmarks.js';

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});

function record(type, extra = {}) {
  return {
    id: extra.id || 'test/way/1',
    type,
    category: categorize(type, extra.name || null),
    feature: { properties: extra.props || {} },
    facadeMaterial: null,
    roofMaterial: null,
    facadeOverride: null,
    roofOverride: null,
    recognizedRoofMaterial: null,
    recognizedRoofConfidence: 0,
    recognizedRoofColor: null,
    ...extra.overrides,
  };
}

// Правила по типам: фасад — точное правило, кровля — палитра Esri (выбор по id)
const PRIVATE = [
  'roof_tiles', 'roof_tiles_dark', 'roof_tiles_red', 'roof_tiles_terracotta',
  'roof_tiles_brown', 'roof_metal', 'roof_metal_blue', 'roof_metal_green', 'roof_metal_dark_green',
];
const FLAT = [
  'roof_flat', 'roof_flat_light', 'roof_flat_dark', 'roof_tiles_red',
  'roof_tiles_terracotta', 'roof_metal_green', 'roof_metal_dark_green', 'roof_metal_blue',
];
const LIGHT_FLAT = [
  'roof_flat_light', 'roof_flat', 'roof_flat_dark', 'roof_tiles_red',
  'roof_tiles_terracotta', 'roof_metal_green', 'roof_metal_dark_green', 'roof_metal_blue',
];
const INDUSTRIAL = ['roof_metal', 'roof_flat_light', 'roof_metal_blue', 'roof_flat', 'roof_flat_dark', 'roof_tiles_red', 'roof_metal_green', 'roof_metal_dark_green'];
const OTHER = ['roof_flat', 'roof_flat_light', 'roof_flat_dark', 'roof_metal', 'roof_metal_green'];
const cases = [
  ['detached', 'facade_plaster', PRIVATE],
  ['house', 'facade_plaster', PRIVATE],
  ['yes', 'facade_plaster', PRIVATE],
  ['apartments', 'facade_panel', FLAT],
  ['retail', 'facade_panel', LIGHT_FLAT],
  ['office', 'facade_glass', LIGHT_FLAT],
  ['garages', 'facade_metal', INDUSTRIAL],
  ['industrial', 'facade_metal', INDUSTRIAL],
  ['shed', 'facade_wood', ['roof_metal', 'roof_metal_blue', 'roof_flat', 'roof_tiles_dark']],
];
for (const [type, facade, roofs] of cases) {
  const r = resolveBuildingMaterials(record(type), catalog);
  assert.equal(r.facadeMaterial, facade, `${type}: фасад`);
  assert.ok(roofs.includes(r.roofMaterial), `${type}: кровля ${r.roofMaterial} из палитры ${roofs.join('/')}`);
  assert.ok(catalog.hasMaterial(r.roofMaterial, 'roof'));
  assert.equal(r.facadeOverride, null);
  assert.equal(r.roofOverride, null);
}
console.log('правила типов:', cases.length, 'проверено');

// Школы 3 эт. и садики 2 эт. до 1991 — красный кирпич (важнее распознанного фасада/тега,
// но уступает ручному переопределению).
function social(type, floors, props = {}, overrides = {}) {
  const r = record(type, { props, overrides });
  r.floors = floors;
  return r;
}
const oldSchool = resolveBuildingMaterials(social('school', 3, { start_date: '1980' }, {
  recognizedFacadeMaterial: 'facade_concrete',
}), catalog);
assert.equal(oldSchool.facadeMaterial, 'facade_brick', 'школа 3 эт. 1980 → красный кирпич');
const oldSchoolTagConcrete = resolveBuildingMaterials(social('school', 3, { 'building:material': 'concrete' }), catalog);
assert.equal(oldSchoolTagConcrete.facadeMaterial, 'facade_brick', 'школа 3 эт. (год неизвестен) → красный кирпич');
const newSchool = resolveBuildingMaterials(social('school', 3, { start_date: '2005' }), catalog);
assert.equal(newSchool.facadeMaterial, 'facade_concrete', 'школа 3 эт. 2005 → не кирпич');
const oldSchool4 = resolveBuildingMaterials(social('school', 4, { start_date: '1975' }), catalog);
assert.equal(oldSchool4.facadeMaterial, 'facade_concrete', 'школа 4 эт. 1975 → не кирпич');
const oldKg = resolveBuildingMaterials(social('kindergarten', 2, { start_date: '1975' }), catalog);
assert.equal(oldKg.facadeMaterial, 'facade_brick', 'садик 2 эт. 1975 → красный кирпич');
const newKg = resolveBuildingMaterials(social('kindergarten', 2, { start_date: '2017' }), catalog);
assert.equal(newKg.facadeMaterial, 'facade_concrete', 'садик 2 эт. 2017 → не кирпич');
const oldKg3 = resolveBuildingMaterials(social('kindergarten', 3, { start_date: '1975' }), catalog);
assert.equal(oldKg3.facadeMaterial, 'facade_concrete', 'садик 3 эт. → не кирпич');
const manualSchool = resolveBuildingMaterials(social('school', 3, { start_date: '1980' }, {
  facadeOverride: 'facade_concrete_light',
}), catalog);
assert.equal(manualSchool.facadeMaterial, 'facade_concrete_light', 'ручной выбор важнее кирпичного правила');
console.log('школы 3 эт. / садики 2 эт. до 1991 → facade_brick (ручной выбор и свежие годы учтены)');

// Неизвестный тип → категория «прочее» → default
const unknown = resolveBuildingMaterials(record('space_station'), catalog);
assert.equal(unknown.category, 'other');
assert.equal(unknown.facadeMaterial, 'facade_concrete', 'неизвестный тип → default фасад');
assert.ok(OTHER.includes(unknown.roofMaterial), 'неизвестный тип → палитра категории «прочее»');
assert.equal(unknown.facadeMaterial, manifest.rules.facade.default);
console.log('неизвестный тип → fallback «прочее»');

// Детерминированность и разнообразие кровельной палитры по id
const varied = new Set();
for (let i = 0; i < 40; i++) {
  const r1 = resolveBuildingMaterials(record('detached', { id: `test/roof/${i}` }), catalog);
  const r2 = resolveBuildingMaterials(record('detached', { id: `test/roof/${i}` }), catalog);
  assert.equal(r1.roofMaterial, r2.roofMaterial, 'выбор кровли детерминирован по id');
  varied.add(r1.roofMaterial);
}
assert.ok(varied.size >= 3, `палитра частного сектора даёт разнообразие (${[...varied].join(', ')})`);
console.log('палитра кровель: детерминирована по id, вариантов', [...varied].join(', '));

// Приоритет OSM-тега
const brickApt = resolveBuildingMaterials(
  record('apartments', { props: { 'building:material': 'Brick' } }), catalog
);
assert.equal(brickApt.facadeMaterial, 'facade_brick', 'building:material=brick важнее типа');
const roofMetalHouse = resolveBuildingMaterials(
  record('house', { props: { 'roof:material': 'metal' } }), catalog
);
assert.equal(roofMetalHouse.roofMaterial, 'roof_metal', 'roof:material=metal важнее типа');
const unknownTag = resolveBuildingMaterials(
  record('apartments', { props: { 'building:material': 'unobtainium' } }), catalog
);
assert.equal(unknownTag.facadeMaterial, 'facade_panel', 'неизвестный тег → правило типа');
console.log('OSM-теги: brick/metal учтены, неизвестный тег проигнорирован');

// Распознанная по снимкам кровля важнее OSM-тега и типа, но уступает ручному выбору
const recognized = resolveBuildingMaterials(record('house', {
  props: { 'roof:material': 'metal' },
  overrides: { recognizedRoofMaterial: 'roof_metal_blue', recognizedRoofConfidence: 0.8 },
}), catalog);
assert.equal(recognized.roofMaterial, 'roof_metal_blue', 'распознанная кровля важнее roof:material и типа');
const recognizedOverridden = resolveBuildingMaterials(record('house', {
  overrides: {
    recognizedRoofMaterial: 'roof_metal_blue',
    roofOverride: 'roof_metal_green',
  },
}), catalog);
assert.equal(recognizedOverridden.roofMaterial, 'roof_metal_green', 'ручной выбор важнее распознанной кровли');
const recognizedInvalid = resolveBuildingMaterials(record('house', {
  overrides: { recognizedRoofMaterial: 'no_such_roof' },
}), catalog);
assert.ok(PRIVATE.includes(recognizedInvalid.roofMaterial), 'неизвестный распознанный id → правило типа');
console.log('распознанная кровля: приоритет над OSM/типом и подчинение ручному выбору');

// Ручное переопределение важнее тега и типа
const overridden = resolveBuildingMaterials(record('house', {
  props: { 'building:material': 'brick' },
  overrides: { facadeOverride: 'facade_brick_dark', roofOverride: 'roof_tiles' },
}), catalog);
assert.equal(overridden.facadeMaterial, 'facade_brick_dark');
assert.equal(overridden.roofMaterial, 'roof_tiles');

// Смена типа пересчитывает только канал без переопределения
const changing = record('house');
resolveBuildingMaterials(changing, catalog);
changing.roofOverride = 'roof_metal';
resolveBuildingMaterials(changing, catalog);
changing.type = 'office';
changing.category = categorize(changing.type, null);
resolveBuildingMaterials(changing, catalog);
assert.equal(changing.facadeMaterial, 'facade_glass', 'незафиксированный канал получил новый авто-материал');
assert.equal(changing.roofMaterial, 'roof_metal', 'ручное переопределение сохранилось');
assert.equal(resolveAutoChannelMaterial(changing, 'facade', catalog), 'facade_glass', 'авто-подсказка учитывает тип');
console.log('переопределения: приоритет и сохранение при смене типа');

// Лендмарки исключены из массового текстурирования
const landmarkId = Object.keys(LANDMARK_MODELS)[0];
const landmark = resolveBuildingMaterials({
  id: landmarkId,
  type: 'cathedral',
  category: 'landmark',
  feature: { properties: {} },
  facadeOverride: 'facade_brick',
  roofOverride: 'roof_metal',
}, catalog);
assert.equal(landmark.facadeMaterial, null, 'лендмарк без фасадного материала');
assert.equal(landmark.roofMaterial, null, 'лендмарк без кровельного материала');
assert.equal(landmark.facadeOverride, null, 'переопределение лендмарка сброшено');
assert.equal(landmark.roofOverride, null, 'переопределение кровли лендмарка сброшено');
console.log('лендмарки: массовые материалы не назначаются');

// Районные правила хрущёвок: правый берег / магистральные улицы (модель Ленинградской пл., 1)
{
  // Синтетическая проекция вокруг (0,0): 1° ≈ 111 км; река идёт на север по x=0.
  const square = {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [[[-0.05, -0.05], [0.05, -0.05], [0.05, 0.05], [-0.05, 0.05], [-0.05, -0.05]]],
    },
    properties: {},
  };
  const zoneProjection = createProjection([square]);
  const water = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { '@id': 'relation/2098340', waterway: 'river', name: 'Иртыш' },
      geometry: { type: 'MultiLineString', coordinates: [[[0, -0.05], [0, 0.05]]] },
    }],
  };
  const roads = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { highway: 'primary', name: 'проспект Карла Маркса' },
      geometry: { type: 'LineString', coordinates: [[0, 0], [0.001, 0]] },
    }],
  };
  const zoneRecords = [
    { id: 'zone/central', centroid: { x: 50, z: 0 } },     // правый берег, 50 м до магистрали
    { id: 'zone/far', centroid: { x: 600, z: 0 } },        // правый берег, далеко от магистрали
    { id: 'zone/left', centroid: { x: -60, z: 0 } },       // левый берег
  ];
  const zoneStats = classifyKhrushchevkaZones(zoneRecords, { water, roads, projection: zoneProjection });
  assert.equal(zoneRecords[0].khrushZone, 'right-bank-central', 'правый берег у магистрали → central');
  assert.equal(zoneRecords[1].khrushZone, 'right-bank', 'правый берег вдали от магистрали → right-bank');
  assert.equal(zoneRecords[2].khrushZone, undefined, 'левый берег не получает зону');
  assert.equal(zoneStats.rightBank, 2);
  assert.equal(zoneStats.central, 1);
  // Без water классификация не выполняется и флаги не трогает
  const untouched = { id: 'zone/untouched', centroid: { x: 50, z: 0 } };
  assert.equal(classifyKhrushchevkaZones([untouched], { projection: zoneProjection }).rightBank, 0);
  assert.equal(untouched.khrushZone, undefined, 'без water зоны не назначаются');
  console.log('зоны хрущёвок: правый берег / магистрали классифицируются');

  function khrushRecord(extra = {}) {
    const r = record('apartments', { props: { 'building:levels': '5' }, id: extra.id || 'zone/khr/1' });
    r.floors = extra.floors ?? 5;
    r.height = extra.height ?? 15;
    if (extra.zone) r.khrushZone = extra.zone;
    if (extra.sidecar) r.seriesSidecar = extra.sidecar;
    if (extra.props) Object.assign(r.feature.properties, extra.props);
    return r;
  }
  const central = resolveSeriesForRecord(khrushRecord({ zone: 'right-bank-central' }));
  assert.equal(central.textureSetId, KHRUSH_BEIGE_TEXTURE_SET, 'центр правого берега → бежевая штукатурка');
  assert.equal(central.templateKey, CENTRAL_KHRUSH_TEMPLATE_KEY, 'центр правого берега → модель Л1');
  const rightOnly = resolveSeriesForRecord(khrushRecord({ zone: 'right-bank' }));
  assert.equal(rightOnly.textureSetId, KHRUSH_BEIGE_TEXTURE_SET, 'правый берег вне магистралей → бежевый цвет');
  assert.equal(rightOnly.templateKey, 'panel_khrush', 'вне магистралей сохраняется исходный шаблон');
  const left = resolveSeriesForRecord(khrushRecord({}));
  assert.equal(left.textureSetId, 'fallback_panel_khrush', 'левый берег без изменений');
  assert.ok(!left.templateKey, 'левый берег без подмены шаблона');
  const brickLeft = resolveSeriesForRecord(khrushRecord({
    props: { 'building:material': 'brick' },
  }));
  assert.equal(brickLeft.textureSetId, 'fallback_brick_khrush', 'кирпичная хрущёвка левого берега без изменений');
  const brickRight = resolveSeriesForRecord(khrushRecord({
    zone: 'right-bank',
    props: { 'building:material': 'brick' },
  }));
  assert.equal(brickRight.textureSetId, 'fallback_brick_khrush', 'красный кирпич на правом берегу сохраняется');
  assert.notEqual(brickRight.textureSetId, KHRUSH_BEIGE_TEXTURE_SET, 'кирпич не заменяется бежевой штукатуркой');
  assert.ok(!brickRight.templateKey, 'вне магистралей кирпичная хрущёвка без подмены шаблона');
  const brickCentral = resolveSeriesForRecord(khrushRecord({
    zone: 'right-bank-central',
    props: { 'building:material': 'brick' },
  }));
  assert.equal(brickCentral.textureSetId, 'fallback_brick_khrush', 'у магистрали кирпич тоже сохраняется');
  assert.equal(brickCentral.templateKey, CENTRAL_KHRUSH_TEMPLATE_KEY, 'у магистрали кирпичная хрущёвка получает модель Л1');
  const brickExact = resolveSeriesForRecord(khrushRecord({
    zone: 'right-bank',
    sidecar: {
      seriesRaw: '1-447С-33', family: '1-447С', mapperCanonical: '1-447С',
      textureSetId: 'khrush_brick_447s',
    },
  }));
  assert.equal(brickExact.textureSetId, 'khrush_brick_447s', 'точная кирпичная серия сохраняет кирпич');
  const exact = resolveSeriesForRecord(khrushRecord({
    zone: 'right-bank',
    sidecar: {
      seriesRaw: '1-335-А', family: '1-335 / 1-335А', mapperCanonical: '1-335',
      textureSetId: 'khrush_panel_335',
    },
  }));
  assert.equal(exact.textureSetId, KHRUSH_BEIGE_TEXTURE_SET);
  assert.equal(exact.templateKey, '1-335', 'точный шаблон серии сохраняется');
  const brezh = khrushRecord({ zone: 'right-bank-central', floors: 9, height: 27, props: { 'building:levels': '9' } });
  const brezhSeries = resolveSeriesForRecord(brezh);
  assert.equal(brezhSeries.textureSetId, 'fallback_panel_brezh', '9-этажка не считается хрущёвкой');
  assert.ok(!brezhSeries.templateKey);
  const low = khrushRecord({ zone: 'right-bank-central', floors: 2, height: 6 });
  const lowSeries = resolveSeriesForRecord(low);
  assert.ok(lowSeries.textureSetId !== KHRUSH_BEIGE_TEXTURE_SET, '2-этажный fallback не считается хрущёвкой');
  console.log('резолвер: правый берег/магистрали → Л1, левый берег и не-хрущёвки без изменений');
}

// Реальная выгрузка: у всех обычных зданий материалы заполнены
const geojson = JSON.parse(readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8'));
const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curatedNameSet());
resolveAllBuildingMaterials(records, catalog);
let regular = 0;
let landmarks = 0;
let untextured = 0;
for (const r of records) {
  if (LANDMARK_MODELS[r.id]) {
    landmarks++;
    assert.equal(r.facadeMaterial, null, `лендмарк ${r.id}: без фасада`);
    assert.equal(r.roofMaterial, null, `лендмарк ${r.id}: без кровли`);
    continue;
  }
  if (r.untextured) {
    untextured++;
    assert.equal(r.facadeMaterial, null, `мелкое нежилое ${r.id}: без фасада`);
    assert.equal(r.roofMaterial, null, `мелкое нежилое ${r.id}: без кровли`);
    assert.ok(r.area >= 10 && r.area <= 300, `${r.id}: серая зона 10–300 м²`);
    continue;
  }
  regular++;
  assert.ok(catalog.hasMaterial(r.facadeMaterial, 'facade'), `${r.id}: facadeMaterial валиден (${r.facadeMaterial})`);
  assert.ok(catalog.hasMaterial(r.roofMaterial, 'roof'), `${r.id}: roofMaterial валиден (${r.roofMaterial})`);
  assert.equal(r.facadeOverride, null);
  assert.equal(r.roofOverride, null);
}
assert.ok(untextured > 1000, `мелкие нежилые без текстур: ${untextured}`);
const brickTagged = records.filter((r) => !LANDMARK_MODELS[r.id] && !r.untextured && r.feature?.properties?.['building:material'] === 'brick');
assert.ok(brickTagged.length > 0, 'в выгрузке есть building:material=brick');
assert.ok(brickTagged.every((r) => r.facadeMaterial === 'facade_brick'), 'все brick-теги получили facade_brick');
const roofUsage = new Map();
for (const r of records) {
  if (LANDMARK_MODELS[r.id]) continue;
  roofUsage.set(r.roofMaterial, (roofUsage.get(r.roofMaterial) || 0) + 1);
}
assert.ok(roofUsage.size >= 10, `в городе используется палитра кровель (${roofUsage.size} материалов)`);
assert.ok((roofUsage.get('roof_tiles_red') || 0) > 0, 'есть красно-коричневые кровли');
assert.ok((roofUsage.get('roof_tiles_terracotta') || 0) > 0, 'есть терракотовые кровли');
assert.ok((roofUsage.get('roof_flat_light') || 0) > 0, 'есть светлые плоские кровли');
assert.ok((roofUsage.get('roof_flat_dark') || 0) > 0, 'есть тёмные плоские кровли');
assert.ok((roofUsage.get('roof_metal_blue') || 0) > 0, 'есть синие металлические кровли');
assert.ok((roofUsage.get('roof_metal_green') || 0) > 0, 'есть зелёные металлические кровли');
assert.ok((roofUsage.get('roof_metal_dark_green') || 0) > 0, 'есть тёмно-зелёные металлические кровли');
const socialBrick = records.filter((r) => !LANDMARK_MODELS[r.id] && !r.untextured
  && ((r.type === 'school' && Math.round(Number(r.floors)) === 3)
    || (r.type === 'kindergarten' && Math.round(Number(r.floors)) === 2)));
assert.ok(socialBrick.length > 20, `школ 3 эт. и садиков 2 эт.: ${socialBrick.length}`);
const socialBrickApplied = socialBrick.filter((r) => r.facadeMaterial === 'facade_brick');
assert.ok(socialBrickApplied.length > 20, `получили красный кирпич: ${socialBrickApplied.length}`);
const kg2017 = records.find((r) => r.type === 'kindergarten' && String(r.feature?.properties?.start_date || '') === '2017');
if (kg2017) assert.notEqual(kg2017.facadeMaterial, 'facade_brick', 'садик 2017 не красный кирпич');
console.log(`реальная выгрузка: ${regular} обычных зданий с материалами, ${untextured} мелких серых без текстур, ${landmarks} лендмарков без массовой текстуры, brick-тегов ${brickTagged.length}, школ/садиков кирпич ${socialBrickApplied.length}/${socialBrick.length}`);
console.log('кровли:', [...roofUsage.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id}=${n}`).join(', '));

engine.dispose();
console.log('OK: правила материалов прошли headless-проверку');
