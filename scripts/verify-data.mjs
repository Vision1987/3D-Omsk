/**
 * Проверка задач 1.3/1.4: проекция и модель зданий на реальной выгрузке.
 * Запуск: node scripts/verify-data.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords } from '../src/data/buildingModel.js';
import { curatedNameSet } from '../src/data/landmarks.js';

const geojson = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);

const proj = createProjection(geojson.features, geojson.projection);
console.log('extent, м:', proj.extent.width.toFixed(0), 'x', proj.extent.depth.toFixed(0));
assert.ok(Math.abs(proj.extent.width - 11840) < 60, 'протяжённость по X ~11.8 км (пределы карты)');
assert.ok(Math.abs(proj.extent.depth - 9960) < 60, 'протяжённость по Z ~10 км (пределы карты)');

const curated = curatedNameSet();
const records = buildBuildingRecords(geojson, proj, curated);
const buildingFeatures = geojson.features.filter(
  (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'
);
assert.equal(records.length, buildingFeatures.length, 'каждая Polygon/MultiPolygon-фича стала записью');
console.log('записей:', records.length);

const multi = records.filter((r) => r.polygons.length > 1);
assert.equal(multi.length, 18, '18 MultiPolygon-зданий представлены одной записью с частями');

const byId = new Map(records.map((r) => [r.id, r]));
const withLevels9 = geojson.features.filter((f) => f.properties['building:levels'] === '9');
assert.ok(withLevels9.length > 0);
for (const f of withLevels9.slice(0, 20)) {
  const r = byId.get(String(f.properties['@id']));
  assert.ok(r.height >= 24.3 && r.height <= 29.7, `levels=9 -> ~27 м (получено ${r.height})`);
}

const detachedNoLevels = geojson.features.filter(
  (f) => f.properties.building === 'detached' && !f.properties['building:levels'] && !f.properties.height
);
assert.ok(detachedNoLevels.length > 0);
for (const f of detachedNoLevels.slice(0, 20)) {
  const r = byId.get(String(f.properties['@id']));
  assert.ok(r.height >= 5.4 && r.height <= 6.6, `detached без levels -> ~6 м (получено ${r.height})`);
}

const records2 = buildBuildingRecords(geojson, proj, curated);
for (let i = 0; i < records.length; i += 97) {
  assert.equal(records[i].height, records2[i].height, 'высоты детерминированы');
  assert.ok(records[i].centroid.equals(records2[i].centroid), 'координаты детерминированы');
}

const theater = records.find((r) => r.name === 'Омский государственный академический театр драмы');
const cathedral = records.find((r) => r.name === 'Успенский собор');
assert.ok(theater && theater.category === 'landmark', 'театр драмы найден и помечен как лендмарк');
assert.ok(cathedral && cathedral.category === 'landmark', 'Успенский собор найден и помечен как лендмарк');

// Крупные общественные здания без height/levels не должны получать 2 этажа.
const library = records.find((r) => (r.name || '').includes('научная библиотека им. А. С. Пушкина'));
assert.ok(library, 'библиотека им. Пушкина найдена');
assert.equal(library.type, 'library', 'building=yes + amenity=library → тип library');
assert.equal(library.category, 'landmark', 'библиотека — достопримечательность, не жилой дом');
assert.ok(library.floors >= 4 && library.height > 10, `библиотека выше 10 м (${library.height.toFixed(1)} м, ${library.floors} эт.)`);
const arena = records.find((r) => (r.name || '').includes('G-Drive Арена'));
assert.ok(arena, 'G-Drive Арена найдена');
assert.equal(arena.type, 'stadium');
assert.ok(arena.floors >= 6 && arena.height > 15, `G-Drive Арена выше 15 м (${arena.height.toFixed(1)} м, ${arena.floors} эт.)`);
const kisel = records.find((r) => (r.name || '').includes('Ледовая арена имени Леонида Киселёва'));
assert.ok(kisel && kisel.floors >= 4 && kisel.height > 10,
  `ледовой арене поднята этажность (${kisel.height.toFixed(1)} м, ${kisel.floors} эт.)`);
assert.ok(records.every((r) => Number.isInteger(r.floors)), 'этажность всегда целая');

// Мелкие нежилые здания 10–300 м² — без текстуры (серый примитив).
const smallUntextured = records.filter((r) => r.untextured);
assert.ok(smallUntextured.length > 1000, `мелких нежилых без текстуры: ${smallUntextured.length}`);
assert.ok(smallUntextured.every((r) => r.area >= 10 && r.area <= 300), 'серые только 10–300 м²');
const residentialTypes = new Set(['detached', 'house', 'apartments', 'residential', 'dormitory', 'semidetached_house', 'terrace', 'farm', 'hut', 'cabin', 'bungalow']);
assert.ok(smallUntextured.every((r) => !residentialTypes.has(r.type)), 'жилые дома не попадают в серые');
const smallHouse = records.find((r) => r.type === 'detached' && r.area >= 10 && r.area <= 300);
assert.ok(smallHouse && !smallHouse.untextured, 'частный дом остаётся текстурируемым');
const smallRoof = records.find((r) => r.id === 'relation/3528148');
assert.ok(smallRoof && smallRoof.untextured, 'мелкий нежилой навес/постройка — без текстуры');
console.log(`высоты: библиотека ${library.height.toFixed(1)} м / ${library.floors} эт., G-Drive ${arena.height.toFixed(1)} м / ${arena.floors} эт.; мелких серых: ${smallUntextured.length}`);

const holes = records.filter((r) => r.polygons.some((p) => p.holes.length > 0));
console.log('зданий с дырками:', holes.length);
assert.equal(holes.length, 45);

const withAddr = records.filter((r) => r.address).length;
console.log('с адресом:', withAddr, '| с именем:', records.filter((r) => r.name).length);

console.log('OK: проекция и модель зданий прошли проверку');
