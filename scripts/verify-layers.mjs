/**
 * Headless-проверка наземных слоёв (задачи 5.1–5.3).
 * Вода и дороги — на реальных выгрузках; ширина лент и обрезка — на OSM-фикстуре.
 * Запуск: node scripts/verify-layers.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture, TransformNode } from '@babylonjs/core';
import { StreetLights } from '../src/city/StreetLights.js';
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
const railwaysPath = new URL('../public/data/omsk_railways.geojson', import.meta.url);
const railways = existsSync(railwaysPath) ? JSON.parse(readFileSync(railwaysPath, 'utf8')) : null;
const embankmentsPath = new URL('../public/data/omsk_embankments.geojson', import.meta.url);
const embankments = existsSync(embankmentsPath) ? JSON.parse(readFileSync(embankmentsPath, 'utf8')) : null;

const engine = new NullEngine();
const projection = createProjection(buildings.features, buildings.projection);
const win = projection.boundsFromFrame
  ? { ...projection.bounds }
  : {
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
    {
      type: 'Feature', properties: { highway: 'residential', name: 'Тестовый переулок' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.002, lat0 - 0.002], [lon0 + 0.002, lat0 - 0.002]] },
    },
    {
      type: 'Feature', properties: { highway: 'primary', bridge: 'yes', layer: '1' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.002, lat0 + 0.002], [lon0 + 0.002, lat0 + 0.002]] },
    },
    {
      type: 'Feature', properties: { highway: 'footway', bridge: 'yes', layer: '1' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.001, lat0 + 0.003], [lon0 + 0.001, lat0 + 0.003]] },
    },
    {
      type: 'Feature', properties: { highway: 'primary', bridge: 'yes', layer: '1', name: 'Парный мост' },
      geometry: { type: 'LineString', coordinates: [[lon0 + 0.003, lat0 + 0.004], [lon0 + 0.005, lat0 + 0.004]] },
    },
    {
      type: 'Feature', properties: { highway: 'primary', bridge: 'yes', layer: '1', name: 'Парный мост' },
      geometry: { type: 'LineString', coordinates: [[lon0 + 0.005, lat0 + 0.0041], [lon0 + 0.003, lat0 + 0.0041]] },
    },
    {
      type: 'Feature', properties: { highway: 'footway', bridge: 'yes', layer: '1' },
      geometry: { type: 'LineString', coordinates: [[lon0 + 0.003, lat0 + 0.003915], [lon0 + 0.005, lat0 + 0.003915]] },
    },
    {
      type: 'Feature', properties: { highway: 'footway', bridge: 'yes', layer: '1' },
      geometry: { type: 'LineString', coordinates: [[lon0 + 0.005, lat0 + 0.004185], [lon0 + 0.003, lat0 + 0.004185]] },
    },
  ],
};
const railwaysFixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature', properties: { railway: 'rail' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.003, lat0 - 0.003], [lon0 + 0.003, lat0 - 0.003]] },
    },
    {
      type: 'Feature', properties: { railway: 'rail', bridge: 'yes', layer: '1' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.003, lat0 + 0.004], [lon0 + 0.003, lat0 + 0.004]] },
    },
  ],
};
const embankmentsFixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { role: 'promenade', highway: 'footway', bankSide: 1 },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.002, lat0 - 0.004], [lon0 + 0.002, lat0 - 0.004]] },
    },
    {
      type: 'Feature',
      properties: { role: 'retaining_wall', barrier: 'retaining_wall' },
      geometry: { type: 'LineString', coordinates: [[lon0 - 0.001, lat0 + 0.005], [lon0 + 0.001, lat0 + 0.005]] },
    },
    {
      type: 'Feature',
      properties: { role: 'stairs', highway: 'steps', handrail: 'yes' },
      geometry: { type: 'LineString', coordinates: [[lon0 + 0.0015, lat0 - 0.003], [lon0 + 0.0015, lat0 - 0.004]] },
    },
  ],
};
const scene1 = new Scene(engine);
const fixtureCity = await new CityBuilder(scene1, {
  records: [], projection, roads: roadsFixture, railways: railwaysFixture,
  embankments: embankmentsFixture, water: null,
}).build();
assert.equal(fixtureCity.roadNetwork.roadMeshes.length, 2, 'по мешу проезжей части на класс');
assert.ok(!scene1.getMeshByName('roads_footway'), 'немагистральные классы не идут в roads_*');
const sidewalkMesh = fixtureCity.roadNetwork.sidewalkMesh;
const pedestrianMesh = fixtureCity.roadNetwork.pedestrianMesh;
const localRoadMesh = fixtureCity.roadNetwork.localRoadMesh;
assert.ok(sidewalkMesh && sidewalkMesh.name === 'sidewalks', 'тротуары созданы в слое дорог');
assert.ok(pedestrianMesh && pedestrianMesh.name === 'pedestrian_paths', 'пешеходный слой создан в слое дорог');
assert.ok(localRoadMesh && localRoadMesh.name === 'local_roads', 'переулки/местные проезды созданы');
assert.equal(localRoadMesh.material.name, 'mat_road_local');
assert.equal(localRoadMesh.parent, fixtureCity.layers.roads, 'переулки в слое roads');
const localMinY = Math.min(...Array.from(localRoadMesh.getVerticesData('position')).filter((_, i) => i % 3 === 1));
assert.ok(Math.abs(localMinY - 0.235) < 0.01, `переулки чуть ниже магистралей (${localMinY.toFixed(3)})`);
assert.equal(sidewalkMesh.material.name, 'mat_sidewalk');
assert.equal(pedestrianMesh.material.name, 'mat_pedestrian');
assert.equal(sidewalkMesh.parent, fixtureCity.layers.roads, 'тротуары в слое roads');
assert.equal(pedestrianMesh.parent, fixtureCity.layers.roads, 'пешеходные пути в слое roads');
// Мосты: дека с арочным подъёмом, пешеходный мост, ограждения и опоры.
for (const nm of ['bridge_roads', 'bridge_pedestrian', 'bridge_rails', 'bridge_supports']) {
  const bm = scene1.getMeshByName(nm);
  assert.ok(bm, `мост: меш ${nm} создан`);
  assert.equal(bm.parent, fixtureCity.layers.roads, `мост ${nm} в слое roads`);
  assert.ok(bm.getTotalVertices() > 0, `мост ${nm} не пустой`);
}
assert.equal(fixtureCity.roadNetwork.bridgeMergedCount, 1,
  'сдвоенные односторонние полотна моста слиты в одну деку');
const pairedLampPaths = fixtureCity.roadNetwork.bridgeLampPaths.filter((p) => p.width > 12);
assert.equal(pairedLampPaths.length, 2, 'у сдвоенного моста два ряда фонарей по внешним краям');
assert.ok(pairedLampPaths.some((p) => p.lampOffset < 0) && pairedLampPaths.some((p) => p.lampOffset > 0),
  'фонари сдвоенного моста разнесены на противоположные края');
assert.ok(pairedLampPaths.every((p) => Math.abs(p.lampOffset) > p.width / 2),
  'фонари сдвоенного моста вынесены за пределы проезжей части');
assert.ok(pairedLampPaths.every((p) => p.width > 25),
  `дека моста расширена до отдельных тротуаров без щели (${pairedLampPaths[0].width.toFixed(1)} м)`);
const bridgeDeck = scene1.getMeshByName('bridge_roads');
const bridgeBB = bridgeDeck.getBoundingInfo().boundingBox;
assert.ok(bridgeBB.maximumWorld.y > 2.0, `дека моста приподнята аркой (${bridgeBB.maximumWorld.y.toFixed(2)} м)`);
assert.ok(bridgeBB.minimumWorld.y >= 0.24 && bridgeBB.minimumWorld.y < 0.3, 'концы моста на уровне дороги');
assert.equal(bridgeDeck.material.name, 'mat_road');
const bridgePed = scene1.getMeshByName('bridge_pedestrian');
assert.ok(bridgePed.getBoundingInfo().boundingBox.maximumWorld.y > 1.0, 'пешеходный мост приподнят');
assert.ok(!fixtureCity.roadNetwork.paths.some((p) => p.points.some((q) => Math.abs(q.z - (lat0 + 0.002) * projection.kz) < 1)),
  'мосты не попадают в paths (без деревьев под декой)');
// Железнодорожные пути: балласт + рельсы, включая ж/д мост.
for (const nm of ['railways_ballast', 'railways_rails']) {
  const rm = scene1.getMeshByName(nm);
  assert.ok(rm, `ж/д путь: меш ${nm} создан`);
  assert.equal(rm.parent, fixtureCity.layers.roads, `${nm} в слое roads`);
  assert.ok(rm.getTotalVertices() > 0, `${nm} не пустой`);
}
assert.equal(scene1.getMeshByName('railways_ballast').material.name, 'mat_rail_ballast');
assert.equal(scene1.getMeshByName('railways_rails').material.name, 'mat_rail_steel');
const railBB = scene1.getMeshByName('railways_ballast').getBoundingInfo().boundingBox;
assert.ok(railBB.maximumWorld.y > 1.0, 'ж/д мост приподнят аркой');
assert.ok(Math.abs(railBB.minimumWorld.y - 0.265) < 0.02, `балласт на уровне земли (${railBB.minimumWorld.y.toFixed(3)})`);
// Набережные: подпорная стенка + парапет + перила + лестницы.
for (const nm of ['embankment_walls', 'embankment_parapets', 'embankment_railings', 'embankment_stairs']) {
  const em = scene1.getMeshByName(nm);
  assert.ok(em, `набережная: меш ${nm} создан`);
  assert.equal(em.parent, fixtureCity.layers.roads, `${nm} в слое roads`);
  assert.ok(em.getTotalVertices() > 0, `${nm} не пустой`);
}
assert.equal(scene1.getMeshByName('embankment_walls').material.name, 'mat_embankment_wall');
assert.equal(scene1.getMeshByName('embankment_parapets').material.name, 'mat_embankment_parapet');
assert.equal(scene1.getMeshByName('embankment_railings').material.name, 'mat_embankment_railing');
assert.equal(scene1.getMeshByName('embankment_stairs').material.name, 'mat_embankment_stairs');
const embWallBB = scene1.getMeshByName('embankment_walls').getBoundingInfo().boundingBox;
const embParapetBB = scene1.getMeshByName('embankment_parapets').getBoundingInfo().boundingBox;
const embRailingBB = scene1.getMeshByName('embankment_railings').getBoundingInfo().boundingBox;
assert.ok(embWallBB.minimumWorld.y < -1.0, `стенка набережной уходит ниже воды/земли (${embWallBB.minimumWorld.y.toFixed(2)})`);
assert.ok(embParapetBB.maximumWorld.y - embWallBB.maximumWorld.y > 0.4,
  `парапет выше стенки набережной (стенка ${embWallBB.maximumWorld.y.toFixed(2)}, парапет ${embParapetBB.maximumWorld.y.toFixed(2)})`);
assert.ok(embRailingBB.maximumWorld.y - embWallBB.maximumWorld.y > 1.1,
  `перила поднимаются над стенкой набережной (${embRailingBB.maximumWorld.y.toFixed(2)})`);
assert.ok(fixtureCity.roadNetwork.embankmentSegments >= 2, 'сегменты набережных построены');
assert.ok(fixtureCity.roadNetwork.embankmentStairCount >= 1, 'лестница набережной построена');

// Фонари в зоне мостов: стоят на деке (не под водой/мостом), пятно кладётся на деку.
const bridgeLamps = fixtureCity.streetLights.lamps.filter((l) => l.onBridge);
const groundLamps = fixtureCity.streetLights.lamps.filter((l) => !l.onBridge);
assert.ok(bridgeLamps.length > 0, `на мостах есть фонари (${bridgeLamps.length})`);
assert.ok(Math.max(...bridgeLamps.map((l) => l.y)) > 1.0,
  `фонари на мосту подняты вместе с декой (${Math.max(...bridgeLamps.map((l) => l.y)).toFixed(2)} м)`);
assert.ok(bridgeLamps.every((l) => l.y > 0.2), 'ни один фонарь моста не под водой/землёй');
assert.equal(fixtureCity.streetLights.haloMesh.thinInstanceCount, fixtureCity.streetLights.count,
  'ореолы у всех фонарей, включая мостовые');
const fixtureLights = fixtureCity.streetLights;
assert.equal(fixtureLights.poolInfo?.length ?? 0, fixtureLights.count,
  'световые пятна у всех фонарей, включая мостовые');
const fixturePoolPos = fixtureLights.poolMesh.getVerticesData('position');
let bridgePoolConformed = false;
for (const lamp of bridgeLamps) {
  const lampIndex = fixtureLights.lamps.indexOf(lamp);
  const info = fixtureLights.poolInfo[lampIndex];
  assert.ok(info && info.onBridge, 'пятно привязано к мостовому фонарю');
  const cy = fixturePoolPos[info.centerVertex * 3 + 1];
  assert.ok(Math.abs(cy - (lamp.surfaceY + 0.08)) < 0.02,
    'центр пятна мостового фонаря лежит на деке, а не под мостом');
  if (info.maxY - info.minY > 0.02) bridgePoolConformed = true;
}
assert.ok(bridgePoolConformed, 'пятна на арочной деке повторяют подъём деки, а не плоский квад');
// Пятно на уклоне повторяет рельеф (не плоский горизонтальный квад, который режется поверхностью).
const slopeScene = new Scene(engine);
const slopeRoot = new TransformNode('lights_slope', slopeScene);
const slopeTerrain = { getElevationAt: (x, z) => x * 0.08 + z * 0.04 };
const slopeLights = new StreetLights(slopeScene, slopeRoot);
slopeLights.populate([{ points: [{ x: 0, z: 0 }, { x: 100, z: 0 }], width: 8 }], {
  spacing: 50, terrainData: slopeTerrain,
});
const slopePos = slopeLights.poolMesh.getVerticesData('position');
let slopeMin = Infinity, slopeMax = -Infinity;
for (let i = 0; i < slopePos.length; i += 3) {
  const x = slopePos[i], y = slopePos[i + 1], z = slopePos[i + 2];
  const expected = slopeTerrain.getElevationAt(x, z) + 0.33;
  assert.ok(Math.abs(y - expected) < 1e-4,
    `вершина пятна на уклоне следует рельефу (${y.toFixed(3)} vs ${expected.toFixed(3)})`);
  slopeMin = Math.min(slopeMin, y);
  slopeMax = Math.max(slopeMax, y);
}
assert.ok(slopeMax - slopeMin > 1.0, 'пятно на уклоне не плоское и не режется наполовину');
slopeScene.dispose();
const sidePos = sidewalkMesh.getVerticesData('position');
let sideMinY = Infinity, sideMaxY = -Infinity;
for (let i = 1; i < sidePos.length; i += 3) { sideMinY = Math.min(sideMinY, sidePos[i]); sideMaxY = Math.max(sideMaxY, sidePos[i]); }
assert.ok(Math.abs(sideMinY - 0.27) < 0.01,
  `обычные тротуары на 2 см выше дороги (${sideMinY.toFixed(3)})`);
assert.ok(sideMaxY > 1.0, 'тротуары на мосту повторяют подъём деки');
const pedPos = pedestrianMesh.getVerticesData('position');
let pedMinY = Infinity;
for (let i = 1; i < pedPos.length; i += 3) pedMinY = Math.min(pedMinY, pedPos[i]);
assert.ok(Math.abs(pedMinY - 0.29) < 0.01, `пешеходные дорожки на 4 см выше дороги (${pedMinY.toFixed(3)})`);
const tertiaryMesh = scene1.getMeshByName('roads_tertiary');
const bbT = tertiaryMesh.getBoundingInfo().boundingBox;
const ribbonWidth = bbT.maximumWorld.x - bbT.minimumWorld.x;
assert.ok(Math.abs(ribbonWidth - 5) < 0.2, `ширина tertiary ~5 м (получено ${ribbonWidth.toFixed(2)})`);
assert.ok(Math.abs(bbT.minimumWorld.y - 0.25) < 0.01, 'дороги приподняты над землёй (y=0.25)');
const bbP = scene1.getMeshByName('roads_primary').getBoundingInfo().boundingBox;
assert.ok(bbP.maximumWorld.x <= win.maxX + 1, 'дальняя дорога обрезана по границе города');
assert.ok(fixtureCity.streetLights.count > 0, 'фонари размещены');
// Фонари на сдвоенной дороге: каждый ряд у своего внешнего края, а не в разделителе.
const sceneLights = new Scene(engine);
const lightsRoot = new TransformNode('lights_check', sceneLights);
const lightsCheck = new StreetLights(sceneLights, lightsRoot);
lightsCheck.populate([
  { points: [{ x: 0, z: 0 }, { x: 100, z: 0 }], width: 8 },
  { points: [{ x: 100, z: 12 }, { x: 0, z: 12 }], width: 8 },
], { spacing: 50 });
assert.equal(lightsCheck.lamps.length, 4, 'по два фонаря на каждой проезжей части');
const rowSouth = lightsCheck.lamps.filter((l) => l.z < 2);
const rowNorth = lightsCheck.lamps.filter((l) => l.z > 10);
assert.equal(rowSouth.length, 2, 'ряд фонарей у южного внешнего края');
assert.equal(rowNorth.length, 2, 'ряд фонарей у северного внешнего края');
assert.ok(rowSouth.every((l) => l.z < -5 && l.z > -6), 'фонари восточного направления справа (внешний край)');
assert.ok(rowNorth.every((l) => l.z > 17 && l.z < 18), 'фонари западного направления справа (внешний край)');
assert.ok(lightsCheck.lamps.every((l) => l.z < 0 || l.z > 17),
  'в разделителе между полотнами фонарей нет');
sceneLights.dispose();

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
const city = await new CityBuilder(scene2, {
  records, projection, roads, railways, embankments, water,
}).build();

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
  for (const m of city.roadNetwork.roadMeshes) {
    const cls = m.name.replace('roads_', '');
    assert.ok(allowed.has(cls), `отрендерен только магистральный класс: ${cls}`);
    const bb = m.getBoundingInfo().boundingBox;
    assert.ok(bb.minimumWorld.x >= win.minX - 1 && bb.maximumWorld.x <= win.maxX + 1 &&
              bb.minimumWorld.z >= win.minZ - 1 && bb.maximumWorld.z <= win.maxZ + 1,
    `дороги ${cls} в границах города`);
  }
  assert.ok(city.roadNetwork.sidewalkMesh, 'тротуары вдоль магистралей построены');
  const swMesh = city.roadNetwork.sidewalkMesh;
  const swVerts = swMesh.getTotalVertices();
  assert.ok(swVerts > 5000, `тротуаров много (${swVerts} вершин)`);
  const swBB = swMesh.getBoundingInfo().boundingBox;
  assert.ok(swBB.minimumWorld.x >= win.minX - 1 && swBB.maximumWorld.x <= win.maxX + 1 &&
            swBB.minimumWorld.z >= win.minZ - 1 && swBB.maximumWorld.z <= win.maxZ + 1,
  'тротуары в границах города');
  const pedMesh = city.roadNetwork.pedestrianMesh;
  assert.ok(pedMesh, 'пешеходный слой OSM построен');
  const pedVerts = pedMesh.getTotalVertices();
  assert.ok(pedVerts > 5000, `пешеходных путей/площадей много (${pedVerts} вершин)`);
  const pedBB = pedMesh.getBoundingInfo().boundingBox;
  assert.ok(pedBB.minimumWorld.x >= win.minX - 1 && pedBB.maximumWorld.x <= win.maxX + 1 &&
            pedBB.minimumWorld.z >= win.minZ - 1 && pedBB.maximumWorld.z <= win.maxZ + 1,
  'пешеходный слой в границах города');
  const localMesh = city.roadNetwork.localRoadMesh;
  assert.ok(localMesh, 'переулки/местные проезды построены');
  const localVerts = localMesh.getTotalVertices();
  assert.ok(localVerts > 10000, `переулков много (${localVerts} вершин)`);
  const localBB = localMesh.getBoundingInfo().boundingBox;
  assert.ok(localBB.minimumWorld.x >= win.minX - 1 && localBB.maximumWorld.x <= win.maxX + 1 &&
            localBB.minimumWorld.z >= win.minZ - 1 && localBB.maximumWorld.z <= win.maxZ + 1,
  'переулки в границах города');
  assert.equal(city.roadNetwork.bridgeMeshes.length, 4, 'мосты: авто-дека, пешеходная дека, ограждения, опоры');
  const bRoad = city.roadNetwork.bridgeMeshes.find((m) => m.name === 'bridge_roads');
  const bPed = city.roadNetwork.bridgeMeshes.find((m) => m.name === 'bridge_pedestrian');
  const bRail = city.roadNetwork.bridgeMeshes.find((m) => m.name === 'bridge_rails');
  const bSup = city.roadNetwork.bridgeMeshes.find((m) => m.name === 'bridge_supports');
  assert.ok(bRoad && bPed && bRail && bSup, 'все типы мостовых мешей созданы');
  assert.ok(bRoad.getTotalVertices() > 1000, `мостовые деки: ${bRoad.getTotalVertices()} вершин`);
  assert.ok(bPed.getTotalVertices() > 500, `пешеходные мосты: ${bPed.getTotalVertices()} вершин`);
  assert.ok(bRail.getTotalVertices() > 1000, `ограждения мостов: ${bRail.getTotalVertices()} вершин`);
  assert.ok(bSup.getTotalVertices() > 100, `опоры мостов: ${bSup.getTotalVertices()} вершин`);
  assert.ok(bRoad.getBoundingInfo().boundingBox.maximumWorld.y > 2.0, 'деки мостов приподняты над рельефом');
  assert.ok(city.roadNetwork.bridgeMergedCount >= 8,
    `сдвоенные мосты города слиты в единые деки (${city.roadNetwork.bridgeMergedCount})`);
  const mergedLampPaths = city.roadNetwork.bridgeLampPaths.filter((p) => p.width >= 15);
  assert.ok(mergedLampPaths.length >= 16,
    `у сдвоенных мостов по два ряда фонарей (${mergedLampPaths.length})`);
  assert.ok(mergedLampPaths.some((p) => p.lampOffset > 0) && mergedLampPaths.some((p) => p.lampOffset < 0),
    'ряды фонарей сдвоенных мостов на противоположных внешних краях');
  const railBallast = city.roadNetwork.railBallastMesh;
  const railSteel = city.roadNetwork.railSteelMesh;
  assert.ok(railBallast && railSteel, 'железнодорожные пути построены');
  assert.ok(railBallast.getTotalVertices() > 5000, `ж/д пути: ${railBallast.getTotalVertices()} вершин балласта`);
  assert.ok(railSteel.getTotalVertices() > railBallast.getTotalVertices(), 'две рельсовые нити длиннее балласта');
  assert.ok(city.roadNetwork.railwaySegments > 200, `ж/д сегментов: ${city.roadNetwork.railwaySegments}`);
  const railBounds = railBallast.getBoundingInfo().boundingBox;
  assert.ok(railBounds.minimumWorld.x >= win.minX - 1 && railBounds.maximumWorld.x <= win.maxX + 1 &&
            railBounds.minimumWorld.z >= win.minZ - 1 && railBounds.maximumWorld.z <= win.maxZ + 1,
  'ж/д пути в границах города');
  const realBridgeLamps = city.streetLights.lamps.filter((l) => l.onBridge);
  const realGroundLamps = city.streetLights.lamps.filter((l) => !l.onBridge);
  assert.ok(realBridgeLamps.length > 0, `на реальных мостах есть фонари (${realBridgeLamps.length})`);
  assert.ok(Math.max(...realBridgeLamps.map((l) => l.y)) > 1.0, 'фонари на мостах подняты на деки');
  assert.equal(city.streetLights.haloMesh.thinInstanceCount, city.streetLights.count,
    'ореолы всех фонарей включают мостовые');
  assert.equal(city.streetLights.poolInfo?.length ?? 0, city.streetLights.count,
    'пятна у всех фонарей, включая мостовые');
  assert.ok(city.streetLights.poolMesh.getTotalVertices() >= city.streetLights.count * 25,
    'рельефные пятна построены для всего города');
  assert.ok(city.roadNetwork.paths.length > 500, 'магистралей много');
  assert.ok(city.streetLights && city.streetLights.count > 0, 'фонари вдоль реальных магистралей');
  console.log(`дороги: ${city.roadNetwork.roadMeshes.length} классов, ${city.roadNetwork.paths.length} сегментов, фонари ${city.streetLights.count}`);
  console.log(`тротуары: ${swVerts} вершин; пешеходный слой: ${pedVerts} вершин; переулки: ${localVerts} вершин; мосты: ${bRoad.getTotalVertices()} дек + ${bRail.getTotalVertices()} ограждений + ${bSup.getTotalVertices()} опор`);
  console.log(`ж/д: ${city.roadNetwork.railwaySegments} сегментов, ${railBallast.getTotalVertices()} вершин балласта, ${railSteel.getTotalVertices()} вершин рельсов; фонари на мостах: ${realBridgeLamps.length}`);

  // Набережные вдоль Иртыша: подпорные стенки, парапеты, перила и лестницы.
  const embWalls = city.roadNetwork.embankmentWallsMesh;
  const embParapets = city.roadNetwork.embankmentParapetsMesh;
  const embRailings = city.roadNetwork.embankmentRailingsMesh;
  const embStairs = city.roadNetwork.embankmentStairsMesh;
  assert.ok(embankments && embankments.features.length > 0, 'файл набережных загружен');
  assert.ok(embWalls && embParapets && embRailings && embStairs,
    'набережные: стенки, парапеты, перила и лестницы построены');
  for (const m of [embWalls, embParapets, embRailings, embStairs]) {
    assert.equal(m.parent, city.layers.roads, `${m.name} в слое roads`);
  }
  assert.equal(embWalls.material.name, 'mat_embankment_wall');
  assert.equal(embParapets.material.name, 'mat_embankment_parapet');
  assert.equal(embRailings.material.name, 'mat_embankment_railing');
  assert.equal(embStairs.material.name, 'mat_embankment_stairs');
  assert.ok(embWalls.getTotalVertices() > 1000, `стенки набережных: ${embWalls.getTotalVertices()} вершин`);
  assert.ok(embParapets.getTotalVertices() > 1000, `парапеты набережных: ${embParapets.getTotalVertices()} вершин`);
  assert.ok(embRailings.getTotalVertices() > 10000, `перила набережных: ${embRailings.getTotalVertices()} вершин`);
  assert.ok(embStairs.getTotalVertices() > 1000, `лестницы набережных: ${embStairs.getTotalVertices()} вершин`);
  assert.ok(city.roadNetwork.embankmentSegments > 30, `сегментов набережных: ${city.roadNetwork.embankmentSegments}`);
  assert.ok(city.roadNetwork.embankmentStairCount > 10, `лестниц на набережных: ${city.roadNetwork.embankmentStairCount}`);
  const embWallsBB = embWalls.getBoundingInfo().boundingBox;
  const embParapetsBB = embParapets.getBoundingInfo().boundingBox;
  const embRailingsBB = embRailings.getBoundingInfo().boundingBox;
  assert.ok(embWallsBB.minimumWorld.x >= win.minX - 1 && embWallsBB.maximumWorld.x <= win.maxX + 1 &&
            embWallsBB.minimumWorld.z >= win.minZ - 1 && embWallsBB.maximumWorld.z <= win.maxZ + 1,
  'стенки набережных в границах города');
  assert.ok(embWallsBB.minimumWorld.y < -1.0, 'стенки набережных уходят ниже уровня воды');
  assert.ok(embParapetsBB.maximumWorld.y - embWallsBB.maximumWorld.y > 0.4,
    'парапет поднимается над стенкой набережной');
  assert.ok(embRailingsBB.maximumWorld.y - embWallsBB.maximumWorld.y > 1.1,
    'перила поднимаются над стенкой и парапетом набережной');
  console.log(`набережные: ${city.roadNetwork.embankmentSegments} сегментов, ${embWalls.getTotalVertices()} вершин стен, ${embParapets.getTotalVertices()} парапетов, ${embRailings.getTotalVertices()} перил, ${embStairs.getTotalVertices()} лестниц (${city.roadNetwork.embankmentStairCount} маршей)`);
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
