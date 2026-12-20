/**
 * Headless-проверка сцены на NullEngine (задачи 2.1, 2.2, 3.1–3.4, 4.1).
 * Запуск: node scripts/verify-scene.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Ray, Matrix } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords, buildingLabel } from '../src/data/buildingModel.js';
import { curatedNameSet, derivePoi } from '../src/data/landmarks.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { filterRecords } from '../src/ui/SearchFilter.js';
import { Markers } from '../src/ui/Markers.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';
import { VEGETATION_DEFAULTS } from '../src/city/Vegetation.js';

const geojson = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);

const engine = new NullEngine();
const scene = new Scene(engine);

const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curatedNameSet());
const builder = new CityBuilder(scene, { records, projection });

let progressCalls = 0;
const buildStarted = performance.now();
const city = await builder.build(() => progressCalls++);
const buildMs = performance.now() - buildStarted;
console.log('тайлов-мешей:', city.tileMeshes.length, '| шагов прогресса:', progressCalls, `| сборка ${Math.round(buildMs)} мс`);
assert.ok(progressCalls > 10, 'chunked-сборка вызывает прогресс');
assert.ok(city.tileMeshes.length < 1000, 'draw calls ограничены тайлами и материалами, не зданиями');

// 2.2: все здания присутствуют в тайлах (лендмарки — отдельными моделями)
const wallTiles = city.tileMeshes.filter((m) => m.metadata.part === 'wall');
const roofTiles = city.tileMeshes.filter((m) => m.metadata.part === 'roof');
const wallTileIds = new Set(wallTiles.flatMap((m) => m.metadata.records.map((r) => r.id)));
const roofTileIds = new Set(roofTiles.flatMap((m) => m.metadata.records.map((r) => r.id)));
const inWallTiles = wallTileIds.size;
const inRoofTiles = roofTileIds.size;
assert.equal(inWallTiles + city.landmarkMeshes.length, records.length, 'все здания распределены: стены в тайлах + лендмарки');
assert.equal(inRoofTiles, inWallTiles, 'у каждого здания в тайле есть и крыша');

const tilePredicate = (m) => m.isPickable && (m.metadata?.buildingTile || m.metadata?.landmark);
const pickDown = (x, z) => {
  const ray = new Ray(new Vector3(x, 2000, z), new Vector3(0, -1, 0), 5000);
  const pick = scene.pickWithRay(ray, tilePredicate);
  if (!pick?.hit) return null;
  if (pick.pickedMesh.metadata?.landmark) return pick.pickedMesh.metadata.record;
  return CityBuilder.resolveFace(pick.pickedMesh, pick.faceId);
};

// 3.1: picking resolving — луч сверху в центроид здания возвращает это здание.
// Центроид вогнутого футпринта может лежать вне здания — такие записи пропускаем.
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

let matched = 0, sampled = 0, skipped = 0;
for (let i = 0; i < records.length; i += 137) {
  const r = records[i];
  if (!insideOwn(r, r.centroid.x, r.centroid.z)) { skipped++; continue; }
  sampled++;
  const hit = pickDown(r.centroid.x, r.centroid.z);
  if (hit && hit.id === r.id) matched++;
}
console.log(`picking: ${matched}/${sampled} лучей разрешили своё здание (пропущено вогнутых центроидов: ${skipped})`);
assert.ok(matched / sampled >= 0.98, 'picking разрешает здания корректно');

// 2.1: дырки — луч через центр дырки НЕ попадает в это здание,
// луч через внешний контур попадает.
const holeBuilding = records.find(
  (r) => r.polygons.some((p) => p.holes.length > 0) && insideOwn(r, r.centroid.x, r.centroid.z)
);
assert.ok(holeBuilding, 'есть здание с дыркой');
const part = holeBuilding.polygons.find((p) => p.holes.length > 0);
const hole = part.holes[0];
let hx = 0, hz = 0;
for (const v of hole) { hx += v.x; hz += v.z; }
hx /= hole.length; hz /= hole.length;
const throughHole = pickDown(hx, hz);
assert.ok(!throughHole || throughHole.id !== holeBuilding.id, 'луч сквозь дырку не попадает в здание');
const atOuter = pickDown(holeBuilding.centroid.x, holeBuilding.centroid.z);
assert.ok(atOuter && atOuter.id === holeBuilding.id, 'луч через контур попадает в здание');
console.log('дырки: сквозной проём подтверждён лучом');

// 4.1: зелень не внутри футпринтов (независимая PIP-проверка на выборке)
const vegPositions = city.vegetation.positions;
assert.ok(vegPositions.length >= 3000, 'деревьев достаточно');
let violations = 0;
for (let i = 0; i < vegPositions.length; i += 12) {
  const { x, z } = vegPositions[i];
  for (const r of records) {
    const c = r.centroid;
    if (Math.abs(c.x - x) > 300 || Math.abs(c.z - z) > 300) continue;
    for (const p of r.polygons) {
      if (pip(x, z, p.outer) && !p.holes.some((h) => pip(x, z, h))) { violations++; break; }
    }
  }
}
assert.equal(violations, 0, 'ни одно дерево не внутри футпринта');
assert.ok(vegPositions.length <= VEGETATION_DEFAULTS.maxTrees, 'бюджет количества деревьев соблюдён');
assert.ok(vegPositions.length >= 9000, `плотность зелени выросла (${vegPositions.length} деревьев)`);
const veg = city.vegetation;
assert.equal(veg.meshes.length, 6, '3 породы × ствол/крона = 6 thin-instance мешей');
assert.ok(veg.triangleCount <= 1550000, `бюджет треугольников деревьев (${veg.triangleCount})`);
assert.ok(veg.meshes.every((m) => m.thinInstanceGetWorldMatrices().length > 0), 'все thin-instance меши заполнены');
console.log(`зелень: ${vegPositions.length} деревьев, треугольников ${veg.triangleCount}, коллизий нет`);

// 3.3: поиск
const byStreet = filterRecords(records, 'Валиханова', 'all');
assert.ok(byStreet.length > 0);
assert.ok(byStreet.every((r) => r.street && r.street.toLowerCase().includes('валиханова')));
const byAddr = filterRecords(records, 'Валиханова 17', 'all');
assert.ok(byAddr.some((r) => r.street.toLowerCase().includes('валиханова') && r.houseNumber === '17'));
const byName = filterRecords(records, 'театр драмы', 'all');
assert.ok(byName.some((r) => r.name === 'Омский государственный академический театр драмы'));
const byAbbr = filterRecords(records, 'ул. Валиханова, д. 17', 'all');
assert.ok(byAbbr.some((r) => r.street.toLowerCase().includes('валиханова') && r.houseNumber === '17'),
  'поиск: сокращения «ул.» и «д.» в адресе');
const byProsp = filterRecords(records, 'пр-т Комарова 7', 'all');
assert.ok(byProsp.some((r) => r.street.toLowerCase().includes('комарова') && r.houseNumber === '7'),
  'поиск: «пр-т» понимается как проспект');
const byYo = filterRecords(records, 'улица Перелета 7', 'all');
assert.ok(byYo.some((r) => r.houseNumber === '7' && /перел/i.test(r.street)),
  'поиск: ё и е взаимозаменяемы');
console.log('поиск: улица', byStreet.length, '| улица+дом', byAddr.length, '| сокращения', byAbbr.length, '| театр драмы найден');

// 3.2: подписи карточек
const named = records.find((r) => r.name);
const unnamedAddr = records.find((r) => !r.name && r.address);
const unnamedNoAddr = records.find((r) => !r.name && !r.address);
assert.equal(buildingLabel(named), named.name);
assert.ok(buildingLabel(unnamedAddr).includes(unnamedAddr.address));
assert.ok(/эт\.$/.test(buildingLabel(unnamedNoAddr)));
console.log('карточки:', buildingLabel(unnamedAddr), '|', buildingLabel(unnamedNoAddr));

// 3.4: POI из данных
const poi = derivePoi(records);
assert.ok(poi.some((r) => r.name === 'Омский государственный академический театр драмы'));
assert.ok(poi.some((r) => r.name === 'Успенский собор'));
const markers = new Markers(scene, poi, city.layers.markers);
markers.create();
assert.equal(markers.markers.length, poi.length);
const theaterMarker = markers.markers.find((m) => m.mesh.metadata.record.name === 'Омский государственный академический театр драмы');
const theaterRec = poi.find((r) => r.name === 'Омский государственный академический театр драмы');
assert.ok(Math.abs(theaterMarker.mesh.position.x - theaterRec.centroid.x) < 0.01);
markers.setVisible(byName);
assert.ok(theaterMarker.mesh.isEnabled(), 'маркер театра видим при фильтре «театр драмы»');
console.log('POI:', poi.length, 'маркеров на реальных позициях');

// 3.7: день/ночь без ошибок
const dayNight = new DayNightCycle(scene, city);
dayNight.init();
dayNight.setTimeOfDay(0.1);
dayNight.setTimeOfDay(0.65);
dayNight.cycle();
console.log('день/ночь: без ошибок');

// 3.5: слои
city.layers.buildings.setEnabled(false);
assert.ok(city.tileMeshes.every((m) => !m.isEnabled()));
city.layers.buildings.setEnabled(true);
assert.ok(city.tileMeshes.every((m) => m.isEnabled()));
console.log('слои: переключение работает');

// 3.6: камера городского масштаба (fake canvas для attachControl)
const { CameraController, computeInitialCameraPose, INITIAL_CAMERA_ALTITUDE } = await import('../src/interaction/CameraController.js');
engine.setSize(1280, 720);
const fakeCanvas = {
  addEventListener() {}, removeEventListener() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  clientWidth: 1280, clientHeight: 720, width: 1280, height: 720,
  style: {}, focus() {}, setPointerCapture() {}, releasePointerCapture() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {} },
};
let spawnSeed = 12345;
const spawnRandom = () => {
  spawnSeed = (spawnSeed * 16807) % 2147483647;
  return spawnSeed / 2147483647;
};
const camCtl = new CameraController(scene, fakeCanvas, city.center, {
  city,
  streetTarget: theaterRec.centroid,
  random: spawnRandom,
});
scene.activeCamera = camCtl.camera;
assert.equal(camCtl.camera.maxZ, 20000);
assert.equal(camCtl.camera.upperRadiusLimit, 15000);
// Стартовая камера: 50 м над землёй в произвольной точке над городом, а не в 12 км.
const initialCamPos = camCtl.camera.position.clone();
const initialGround = city.terrainData
  ? city.terrainData.getElevationAt(initialCamPos.x, initialCamPos.z)
  : 0;
assert.ok(
  Math.abs((initialCamPos.y - initialGround) - INITIAL_CAMERA_ALTITUDE) < 0.1,
  `стартовая высота камеры ${INITIAL_CAMERA_ALTITUDE} м над землёй (${(initialCamPos.y - initialGround).toFixed(2)})`
);
assert.ok(
  initialCamPos.x >= city.bounds.minX && initialCamPos.x <= city.bounds.maxX
  && initialCamPos.z >= city.bounds.minZ && initialCamPos.z <= city.bounds.maxZ,
  'стартовая точка камеры над городом (в границах)'
);
assert.equal(city.footprintIndex.contains(initialCamPos.x, initialCamPos.z), false, 'стартовая точка вне контура зданий');
assert.ok(camCtl.camera.radius < 500, `стартовая камера рядом со сценой (radius=${camCtl.camera.radius.toFixed(1)} м)`);

// Чистая функция позы соблюдает высоту 50 м и на негоризонтальном рельефе.
const slopeTerrain = { getElevationAt: (x, z) => 100 + x * 0.02 + z * 0.03 };
const slopePose = computeInitialCameraPose({
  city: {
    allObjects: [{ centroid: { x: 120, z: -80 } }],
    bounds: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 },
    terrainData: slopeTerrain,
    footprintIndex: { contains: () => false },
  },
  center: new Vector3(0, 0, 0),
  random: () => 0.5,
});
assert.ok(
  Math.abs(slopePose.position.y - slopeTerrain.getElevationAt(slopePose.position.x, slopePose.position.z) - INITIAL_CAMERA_ALTITUDE) < 1e-6,
  'поза камеры: ровно 50 м над рельефом в точке появления'
);
assert.ok(slopePose.beta > 0.15 && slopePose.beta < Math.PI / 2.1, 'поза камеры: beta в допустимых пределах');
assert.ok(slopePose.radius > 20 && slopePose.radius < 500, 'поза камеры: радиус городского масштаба');
console.log(`стартовая камера: ${INITIAL_CAMERA_ALTITUDE} м над землёй, radius ${camCtl.camera.radius.toFixed(1)} м`);

camCtl.applyPreset('overview');
camCtl.camera.alpha = -Math.PI / 2;
camCtl.camera.beta = 0.6;
camCtl.camera.radius = 12000;
camCtl.camera.target.copyFrom(city.center);
camCtl.camera.getViewMatrix(true);
camCtl.camera.getProjectionMatrix(true);
scene.updateTransformMatrix();
const { Frustum } = await import('@babylonjs/core');
const planes = Frustum.GetPlanes(scene.getTransformMatrix());
const visibleTiles = city.tileMeshes.filter((m) =>
  m.getBoundingInfo().boundingBox.isInFrustum(planes)
);
assert.equal(visibleTiles.length, city.tileMeshes.length, 'при обзоре всего города все тайлы в фрустуме');

// 6.3: стандартная ориентация карты — север сверху, восток справа
const viewport = camCtl.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
const toScreen = (p) => Vector3.Project(p, Matrix.Identity(), scene.getTransformMatrix(), viewport);
const cS = toScreen(city.center);
const nS = toScreen(new Vector3(city.center.x, 0, city.center.z + 1000));
const eS = toScreen(new Vector3(city.center.x + 1000, 0, city.center.z));
assert.ok(nS.y < cS.y, 'север выше центра на экране (карта не перевёрнута)');
assert.ok(eS.x > cS.x, 'восток правее центра на экране (карта не зеркальна)');
console.log('ориентация: север сверху, восток справа');

// 6.3: стены здания смотрят наружу (тестовый квадрат с положительным обходом)
const v3 = (x, z) => new Vector3(x, 0, z);
const squareRecord = {
  id: 'test_square', category: 'residential', height: 10,
  centroid: new Vector3(0, 0, 0),
  polygons: [{ outer: [v3(-5, -5), v3(5, -5), v3(5, 5), v3(-5, 5)], holes: [] }],
};
const sqMesh = city.factory.createBuildingMesh(squareRecord);
const pos = sqMesh.getVerticesData('position');
const nrm = sqMesh.getVerticesData('normal');
let sideVerts = 0, outward = 0;
for (let i = 0; i < pos.length; i += 3) {
  if (Math.abs(nrm[i + 1]) > 0.5) continue; // пропускаем крышу/дно
  sideVerts++;
  const dot = nrm[i] * pos[i] + nrm[i + 2] * pos[i + 2];
  if (dot > 0) outward++;
}
assert.ok(sideVerts > 0 && outward / sideVerts > 0.9, 'нормали стен направлены наружу');
sqMesh.dispose();
console.log('стены: нормали наружу', outward + '/' + sideVerts);

camCtl.applyPreset('street');
// Пресет анимируется ~1.2 с — даём анимации завершиться в реальном времени.
for (let i = 0; i < 30; i++) {
  scene.render();
  await new Promise((r) => setTimeout(r, 60));
}
assert.ok(Math.abs(camCtl.camera.target.x - theaterRec.centroid.x) < 50, 'уличный пресет целится в реальный театр');
console.log('камера: far plane 20000, все', visibleTiles.length, 'тайлов в фрустуме, пресеты на реальных местах');

engine.dispose();
console.log('OK: сцена прошла headless-проверку');
