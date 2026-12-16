/**
 * Headless-проверка экспорта выбранных материалов в GeoJSON (задача 6.1).
 * Запуск: node scripts/verify-texture-export.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Texture } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { exportBuildings } from '../src/edit/geojsonExport.js';

// Минимальная проекция вокруг локального нуля
const frame = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[[0, 0], [0.002, 0], [0.002, 0.002], [0, 0.002], [0, 0]]],
    },
  }],
};
const projection = createProjection(frame.features);
const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});

const v = (x, z) => new Vector3(x, 0, z);
const outer = [v(-10, -10), v(10, -10), v(10, 10), v(-10, 10)];
const lonLatRing = outer.map((p) => projection.unproject(p.x, p.z));
lonLatRing.push([...lonLatRing[0]]);
const featureGeometry = { type: 'Polygon', coordinates: [lonLatRing] };

function baseRecord(id, props, overrides = {}) {
  return {
    id,
    osmId: id,
    feature: {
      type: 'Feature',
      id,
      properties: { '@id': id, ...props },
      geometry: featureGeometry,
    },
    name: props.name || null,
    type: props.building || 'yes',
    category: 'residential',
    floors: 3,
    height: 10,
    polygons: [{ outer: outer.map((p) => p.clone()), holes: [] }],
    centroid: new Vector3(0, 0, 0),
    area: 400,
    street: props['addr:street'] || null,
    houseNumber: props['addr:housenumber'] || null,
    address: null,
    layer: 'buildings',
    description: '',
    facadeMaterial: null,
    roofMaterial: null,
    facadeOverride: null,
    roofOverride: null,
    ...overrides,
  };
}

// 1. Ручное переопределение фасада и кровли
const facadeOverride = baseRecord('test/facade_override', {
  building: 'apartments',
  height: '10',
  'building:levels': '3',
  name: 'Дом с кирпичом',
  'addr:street': 'Ленина',
  'building:material': 'plaster',
}, { facadeOverride: 'facade_brick', roofOverride: 'roof_metal' });

// 2. Возврат к «Авто»: старые omsk3d-свойства удаляются, исходные теги сохраняются
const autoReset = baseRecord('test/auto_reset', {
  building: 'apartments',
  height: '10',
  'building:levels': '3',
  'building:material': 'plaster',
  'roof:material': 'concrete',
  'omsk3d:facade_material': 'facade_brick',
  'omsk3d:roof_material': 'roof_metal',
}, { facadeOverride: null, roofOverride: null });

// 3. Нетронутая фича не меняется
const untouched = baseRecord('test/untouched', {
  building: 'house',
  'building:material': 'brick',
  'roof:material': 'metal',
});

// 4. Новое здание с переопределением кровли
const newRecord = baseRecord('way/-1', {
  building: 'retail',
  height: '9',
  'building:levels': '3',
}, {
  feature: null,
  isNew: true,
  type: 'retail',
  category: 'commercial',
  height: 9,
  floors: 3,
  name: null,
  roofOverride: 'roof_metal',
});
newRecord.feature = null;

const records = [facadeOverride, autoReset, untouched, newRecord];
const dirty = new Set(['test/facade_override', 'test/auto_reset']);
const fc = exportBuildings(records, projection, dirty, catalog);
assert.equal(fc.type, 'FeatureCollection');
assert.equal(fc.features.length, 4, 'все фичи в экспорте');

const byId = new Map(fc.features.map((f) => [f.properties['@id'], f]));

// Переопределения → стандартные теги + точные id
const f1 = byId.get('test/facade_override').properties;
assert.equal(f1['building:material'], 'brick', 'building:material = osmTag выбранного фасада');
assert.equal(f1['omsk3d:facade_material'], 'facade_brick', 'точный id фасада');
assert.equal(f1['roof:material'], 'metal', 'roof:material = osmTag выбранной кровли');
assert.equal(f1['omsk3d:roof_material'], 'roof_metal', 'точный id кровли');
assert.equal(f1['addr:street'], 'Ленина', 'исходные теги сохранены');
assert.equal(f1.name, 'Дом с кирпичом', 'имя сохранено');
assert.equal(f1.height, '10');
assert.equal(f1['building:levels'], '3');
console.log('экспорт переопределений: brick/metal + omsk3d:*');

// Возврат к «Авто»: omsk3d:* удалены, исходные теги целы
const f2 = byId.get('test/auto_reset').properties;
assert.equal('omsk3d:facade_material' in f2, false, 'omsk3d:facade_material удалён при «Авто»');
assert.equal('omsk3d:roof_material' in f2, false, 'omsk3d:roof_material удалён при «Авто»');
assert.equal(f2['building:material'], 'plaster', 'исходный building:material сохранён');
assert.equal(f2['roof:material'], 'concrete', 'исходный roof:material сохранён');
console.log('экспорт «Авто»: переопределения удалены, исходные OSM-теги сохранены');

// Нетронутая фича идентична исходной
const f3 = byId.get('test/untouched');
assert.deepEqual(f3.properties, untouched.feature.properties, 'свойства нетронутой фичи идентичны');
assert.equal(JSON.stringify(f3.geometry), JSON.stringify(untouched.feature.geometry), 'геометрия нетронутой фичи идентична');
console.log('нетронутая фича: без изменений');

// Новое здание
const f4 = byId.get('way/-1');
assert.equal(f4.properties['@id'], 'way/-1');
assert.equal(f4.properties.source, 'edit');
assert.equal(f4.properties.building, 'retail');
assert.equal(f4.properties.height, '9');
assert.equal(f4.properties['building:levels'], '3');
assert.equal(f4.properties['roof:material'], 'metal', 'новая кровля экспортирована стандартным тегом');
assert.equal(f4.properties['omsk3d:roof_material'], 'roof_metal', 'новая кровля экспортирована точным id');
assert.equal('omsk3d:facade_material' in f4.properties, false, 'фасад нового здания без переопределения');
assert.equal('building:material' in f4.properties, false, 'фасад нового здания не получил лишний тег');
assert.equal(f4.geometry.type, 'Polygon');
assert.ok(f4.geometry.coordinates[0].length >= 4, 'геометрия нового здания валидна');
console.log('новое здание: roof-переопределение и атрибуты в экспорте');

engine.dispose();
console.log('OK: экспорт материалов прошёл headless-проверку');
