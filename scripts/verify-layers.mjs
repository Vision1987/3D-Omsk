/**
 * Headless-проверка наземных слоёв (задачи 5.1–5.3).
 * Вода и дороги — на реальных выгрузках; ширина лент и обрезка — на OSM-фикстуре.
 * Запуск: node scripts/verify-layers.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords } from '../src/data/buildingModel.js';
import { curatedNameSet } from '../src/data/landmarks.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import {
  WATER_BASE_Y, WATER_SURFACE_OFFSET, smoothShorelineRing,
} from '../src/city/WaterLayer.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';

const buildings = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);
const water = JSON.parse(
  readFileSync(new URL('../public/data/omsk_water.geojson', import.meta.url), 'utf8')
);
const roadsPath = new URL('../public/data/omsk_roads.geojson', import.meta.url);
const roads = existsSync(roadsPath) ? JSON.parse(readFileSync(roadsPath, 'utf8')) : null;

const engine = new NullEngine();
const projection = createProjection(buildings.features);
const win = {
  minX: projection.bounds.minX - 1000, maxX: projection.bounds.maxX + 1000,
  minZ: projection.bounds.minZ - 1000, maxZ: projection.bounds.maxZ + 1000,
};

// --- Секция 1: фикстура — ширина лент, обрезка, фонари, день/ночь (быстро, без зданий)
const [lon0, lat0] = [projection.lon0, projection.lat0];
const roadsFixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature', properties: { highway: 'primary' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.005, lat0], [lon0, lat0], [lon0 + 0.005, lat0]] },
    },
    {
      type: 'Feature', properties: { highway: 'tertiary' },
      geometry: { type: 'LineString', coordinates: [[lon0, lat0 - 0.004], [lon0, lat0 + 0.004]] },
    },
    {
      type: 'Feature', properties: { highway: 'primary' },
      geometry: { type: 'LineString', coordinates: [[lon0, lat0 + 0.001], [lon0 + 0.2, lat0 + 0.001]] },
    },
    {
      type: 'Feature', properties: { highway: 'footway' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.001, lat0 - 0.001], [lon0 + 0.001, lat0 - 0.001]] },
    },
  ],
};
const scene1 = new Scene(engine);
const fixtureCity = await new CityBuilder(scene1, {
  records: [], projection, roads: roadsFixture, water: null,
}).build();
assert.equal(fixtureCity.roadNetwork.meshes.length, 2, 'по мешу на класс; footway отфильтрован');
assert.ok(!scene1.getMeshByName('roads_footway'), 'немагистральные классы не рендерятся');
const tertiaryMesh = scene1.getMeshByName('roads_tertiary');
const bbT = tertiaryMesh.getBoundingInfo().boundingBox;
const ribbonWidth = bbT.maximumWorld.x - bbT.minimumWorld.x;
assert.ok(Math.abs(ribbonWidth - 5) < 0.2, `ширина tertiary ~5 м (получено ${ribbonWidth.toFixed(2)})`);
assert.ok(Math.abs(bbT.minimumWorld.y - 0.25) < 0.01, 'дороги приподняты над землёй (y=0.25)');
const bbP = scene1.getMeshByName('roads_primary').getBoundingInfo().boundingBox;
assert.ok(bbP.maximumWorld.x <= win.maxX + 1, 'дальняя дорога обрезана по границе города');
assert.ok(fixtureCity.streetLights.count > 0, 'фонари размещены');
const lampMat = scene1.getMaterialByName('mat_lamp');
const dn1 = new DayNightCycle(scene1, fixtureCity);
dn1.init();
dn1.setTimeOfDay(0.65);
const dayEmissive = lampMat.emissiveColor.r;
dn1.setTimeOfDay(0.1);
const nightEmissive = lampMat.emissiveColor.r;
assert.ok(nightEmissive > 0.9 && nightEmissive > dayEmissive, 'ночью лампы светятся, днём тусклые');
console.log(`фикстура: ширина tertiary ${ribbonWidth.toFixed(2)} м, обрезка OK, фонари ${fixtureCity.streetLights.count}, день ${dayEmissive.toFixed(2)} -> ночь ${nightEmissive.toFixed(2)}`);

// --- Секция 2: реальные данные (полная сборка города)
const records = buildBuildingRecords(buildings, projection, curatedNameSet());
const scene2 = new Scene(engine);
const city = await new CityBuilder(scene2, { records, projection, roads, water }).build();

// Вода
assert.ok(city.waterLayer, 'водный слой построен');
assert.equal(city.waterLayer.meshes.length, 1, 'вода слита в один меш');
const waterMesh = city.waterLayer.meshes[0];
const waterBB = waterMesh.getBoundingInfo().boundingBox;
const expectedWaterY = WATER_BASE_Y + WATER_SURFACE_OFFSET;
assert.equal(WATER_SURFACE_OFFSET, 0, 'уровень воды возвращён на waterLevel (без опускания)');
assert.ok(Math.abs(waterBB.maximumWorld.y - expectedWaterY) < 0.01,
  `плоская поверхность воды на waterLevel y=${expectedWaterY} (без extruded-объёма)`);
assert.ok(Math.abs(waterBB.minimumWorld.y - expectedWaterY) < 0.01,
  'у воды только верхняя грань (нет боковых/нижних граней)');
const waterPos = waterMesh.getVerticesData('position');
const waterNrm = waterMesh.getVerticesData('normal');
for (let i = 0; i < waterNrm.length; i += 3) {
  assert.ok(Math.abs(waterNrm[i]) < 1e-6 && waterNrm[i + 1] > 0.99 && Math.abs(waterNrm[i + 2]) < 1e-6,
    'нормали воды направлены вверх');
  assert.ok(Math.abs(waterPos[i + 1] - expectedWaterY) < 1e-4, 'все вершины воды на одном уровне');
}
assert.equal(city.waterLayer.waterMat.alpha, 1, 'вода непрозрачная — без артефактов смешивания');
assert.ok(waterBB.maximumWorld.x <= win.maxX + 1 && waterBB.maximumWorld.z <= win.maxZ + 1,
  'вода обрезана по границам города');

// Тёмная вода: без тайловых нормалей, с Fresnel + planar-отражением города (MirrorTexture).
const waterMat = city.waterLayer.waterMat;
assert.equal(waterMat.bumpTexture, null, 'нет процедурной тайловой карты волновых нормалей');
assert.equal(city.waterLayer.bumpTexture, undefined, 'текстура волн не создаётся');
assert.ok(waterMat.diffuseColor.r < 0.03 && waterMat.diffuseColor.g < 0.06 && waterMat.diffuseColor.b < 0.08,
  `вода стала темнее (${waterMat.diffuseColor.r}, ${waterMat.diffuseColor.g}, ${waterMat.diffuseColor.b})`);
assert.ok(waterMat.reflectionTexture, 'у воды есть текстура отражения города');
assert.equal(waterMat.reflectionTexture.isRenderTarget, true, 'отражение города — MirrorTexture (render target)');
assert.equal(waterMat.reflectionTexture.name, 'water_city_mirror');
assert.equal(waterMat.reflectionTexture.refreshRate, 2, 'отражение города обновляется раз в 2 кадра');
const mirror = waterMat.reflectionTexture;
assert.ok(mirror.mirrorPlane, 'у MirrorTexture задана плоскость воды');
assert.ok(mirror.clearColor && Number.isFinite(mirror.clearColor.r), 'фон отражения — цвет горизонта');
assert.ok(mirror.renderList && mirror.renderList.length > 0, 'в отражение добавлены меши');
const proxy = city.waterLayer.reflectionProxy;
assert.ok(proxy && proxy.metadata?.reflectionProxy, 'лёгкий proxy зданий для отражения создан');
assert.ok(proxy.metadata.buildings > 100, `в proxy отражения зданий: ${proxy.metadata?.buildings}`);
assert.equal(proxy.parent, city.layers.water, 'proxy в слое воды');
assert.equal(proxy.layerMask, 0x40000000, 'proxy скрыт от основной камеры (отдельный layerMask)');
assert.ok(mirror.renderList.includes(proxy), 'proxy входит в renderList отражения');
assert.ok(city.landmarkMeshes.every((lm) => mirror.renderList.includes(lm)), 'лендмарки входят в отражение');
assert.ok(waterMat.reflectionFresnelParameters?.isEnabled, 'Fresnel-отражение включено');
assert.ok(waterMat.specularPower >= 100, 'высокая степень солнечного блика');
city.waterLayer.advance(1, { r: 0.8, g: 0.9, b: 1.0 });
const mirrorRDay = mirror.clearColor.r;
const levelDay = mirror.level;
city.waterLayer.advance(1, { r: 0.02, g: 0.03, b: 0.05 });
assert.ok(mirror.clearColor.r < mirrorRDay, 'ночью фон отражения темнеет вместе с горизонтом');
assert.ok(mirror.level >= levelDay, 'ночью яркость отражённых огней не падает');

// Сглаживание береговой линии (Chaikin): меньше резких изломов.
const jagged = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }];
const smoothed = smoothShorelineRing(jagged, 2);
assert.ok(smoothed.length >= 12, `Chaikin увеличивает детализацию берега (${smoothed.length} точек)`);
function maxTurnAngle(ring) {
  let max = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i + ring.length - 1) % ring.length];
    const b = ring[i];
    const c = ring[(i + 1) % ring.length];
    const ax = b.x - a.x, az = b.z - a.z;
    const bx = c.x - b.x, bz = c.z - b.z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-6 || lb < 1e-6) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb))));
    max = Math.max(max, ang);
  }
  return max;
}
assert.ok(maxTurnAngle(smoothed) < maxTurnAngle(jagged) * 0.75,
  'сглаженный берег без прямых 90° изломов');
const waterExtentX = waterBB.maximumWorld.x - waterBB.minimumWorld.x;
const waterExtentZ = waterBB.maximumWorld.z - waterBB.minimumWorld.z;
assert.ok(waterExtentX > 500 && waterExtentZ > 3000, 'Иртыш протяжённый, не заглушка');
const islandHoles = city.waterLayer.polygons.reduce((s, p) => s + (p.holes?.length || 0), 0);
assert.ok(islandHoles > 0, `острова (дырки в водных полигонах) сохранены: ${islandHoles}`);
console.log(`вода: ${waterExtentX.toFixed(0)} x ${waterExtentZ.toFixed(0)} м в пределах города, островов-дырок: ${islandHoles}`);

// Слой vegetation: скрытие/показ всех thin-instance мешей без перезагрузки.
assert.ok(city.vegetation && city.vegetation.meshes.length === 6, 'слой деревьев: 6 thin-instance мешей');
assert.ok(city.vegetation.meshes.every((m) => m.isEnabled()), 'деревья видимы в слое vegetation');
city.layers.vegetation.setEnabled(false);
assert.ok(city.vegetation.meshes.every((m) => !m.isEnabled()), 'скрытие слоя vegetation скрывает деревья');
city.layers.vegetation.setEnabled(true);
assert.ok(city.vegetation.meshes.every((m) => m.isEnabled()), 'показ слоя vegetation возвращает деревья');

// 6.4: деревья не размещаются в водных полигонах
function pip(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const waterPolys = city.waterLayer.polygons.map((p) => {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const v of p.outer) {
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }
  return { ...p, minX, maxX, minZ, maxZ };
});
let inWater = 0;
const veg = city.vegetation.positions;
for (let i = 0; i < veg.length; i += 12) {
  const { x, z } = veg[i];
  for (const p of waterPolys) {
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
    if (pip(x, z, p.outer) && !p.holes.some((h) => pip(x, z, h))) { inWater++; break; }
  }
}
assert.equal(inWater, 0, 'ни одно дерево не в воде');
console.log('деревья вне русла: проверено', Math.ceil(veg.length / 12), 'точек');

// Дороги на реальном файле
if (roads && roads.features.length > 0) {
  assert.ok(city.roadNetwork, 'дорожный слой построен');
  const allowed = new Set([
    'motorway', 'trunk', 'primary', 'secondary', 'tertiary',
    'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
  ]);
  for (const m of city.roadNetwork.meshes) {
    const cls = m.name.replace('roads_', '');
    assert.ok(allowed.has(cls), `отрендерен только магистральный класс: ${cls}`);
    const bb = m.getBoundingInfo().boundingBox;
    assert.ok(bb.minimumWorld.x >= win.minX - 1 && bb.maximumWorld.x <= win.maxX + 1 &&
              bb.minimumWorld.z >= win.minZ - 1 && bb.maximumWorld.z <= win.maxZ + 1,
    `дороги ${cls} в границах города`);
  }
  assert.ok(city.roadNetwork.paths.length > 500, 'магистралей много');
  assert.ok(city.streetLights && city.streetLights.count > 0, 'фонари вдоль реальных магистралей');
  console.log(`дороги: ${city.roadNetwork.meshes.length} классов, ${city.roadNetwork.paths.length} сегментов, фонари ${city.streetLights.count}`);
} else {
  console.log('дороги: файл отсутствует/пуст — слой пустой (проверено в секции 3)');
}

// --- Секция 3: отсутствие/пустой файл = пустые слои без ошибок
const scene3 = new Scene(engine);
const emptyCity = await new CityBuilder(scene3, { records: [], projection, roads: null, water: null }).build();
assert.equal(emptyCity.roadNetwork, null);
assert.equal(emptyCity.waterLayer, null);
assert.equal(emptyCity.streetLights, null);
assert.equal(emptyCity.layers.roads.getChildren().length, 0);
assert.equal(emptyCity.layers.water.getChildren().length, 0);

const scene4 = new Scene(engine);
const emptyFC = await new CityBuilder(scene4, {
  records: [], projection,
  roads: { type: 'FeatureCollection', features: [] },
  water: { type: 'FeatureCollection', features: [] },
}).build();
assert.equal(emptyFC.roadNetwork, null);
assert.equal(emptyFC.waterLayer, null);
console.log('отсутствие/пустой файл: пустые слои без ошибок');

engine.dispose();
console.log('OK: наземные слои прошли проверку');
