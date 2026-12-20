/**
 * Headless-проверка ночного свечения (trees-night-glow, задачи 3.1–3.2, 4.4).
 * Запуск: node scripts/verify-night-glow.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NullEngine, Scene, Constants, Texture, Vector3, FreeCamera } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { registerSeriesMaterials } from '../src/city/seriesMaterials.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';
import {
  MAX_STREET_POINT_LIGHTS, isStreetLevelCamera,
} from '../src/environment/StreetLevelLights.js';
import { advanceWindowFlicker } from '../src/city/series/detailMaterials.js';
import { buildNonSeriesWindowGlowBatch } from '../src/city/nonSeriesWindowGlow.js';

const buildings = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);
const projection = createProjection(buildings.features, buildings.projection);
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
  ],
};

const engine = new NullEngine();
const scene = new Scene(engine);
const city = await new CityBuilder(scene, {
  records: [], projection, roads: roadsFixture, water: null,
}).build();

const lights = city.streetLights;
assert.ok(lights && lights.count > 0, 'фонари размещены');
assert.equal(lights.glowMeshes.length, 2, '2 дополнительных меша свечения фонарей');
assert.equal(lights.glowMeshes.length, 2, 'ровно пятно + ореол');
assert.ok(lights.poolMesh && lights.haloMesh, 'созданы pool и halo');
assert.equal(lights.poolMesh.getTotalIndices() / 3, lights.count * 64,
  'пятно: рельефная сетка 5×5 и 2 аддитивных слоя (×2 яркость) на каждый фонарь');
assert.equal(lights.haloMesh.getTotalIndices() / 3, 8, 'ореол: 2 аддитивных слоя (×2 яркость)');
assert.equal(lights.poolMesh.parent, city.layers.streetLights, 'пятно в слое фонарей');
assert.equal(lights.haloMesh.parent, city.layers.streetLights, 'ореол в слое фонарей');
assert.equal(lights.poolMesh.isPickable, false, 'пятно не пикается');
assert.equal(lights.haloMesh.isPickable, false, 'ореол не пикается');
assert.equal(lights.count, lights.lamps.length, 'список ламп совпадает с числом инстансов');
const poolInstances = lights.poolInfo.length;
const haloInstances = lights.haloMesh.thinInstanceCount;
assert.equal(poolInstances, lights.count, 'число пятен = числу фонарей');
assert.equal(lights.poolMesh.getTotalVertices(), lights.count * 25,
  'рельефная сетка пятна: 5×5 вершин на фонарь');
assert.equal(haloInstances, lights.count, 'число инстансов ореолов = числу фонарей');

const poolMat = scene.getMaterialByName('mat_street_pool');
const haloMat = scene.getMaterialByName('mat_street_halo');
assert.ok(poolMat && haloMat, 'материалы свечения зарегистрированы в сцене');
for (const mat of [poolMat, haloMat]) {
  assert.equal(mat.alphaMode, Constants.ALPHA_ADD, `${mat.name}: additive blending`);
  assert.equal(mat.transparencyMode, 2, `${mat.name}: прозрачный проход (ALPHABLEND)`);
  assert.equal(mat.disableDepthWrite, true, `${mat.name}: без записи глубины`);
  assert.equal(mat.disableLighting, true, `${mat.name}: unlit`);
  assert.ok(mat.diffuseTexture, `${mat.name}: процедурная текстура-множитель`);
  assert.equal(mat.emissiveTexture, null, `${mat.name}: emissiveTexture не складывается с цветом`);
}
assert.ok(city.nightGlow.materials.has(poolMat) && city.nightGlow.materials.has(haloMat), 'материалы в NightGlow');
assert.ok(city.nightGlow.meshes.has(lights.poolMesh) && city.nightGlow.meshes.has(lights.haloMesh), 'меши в NightGlow');
assert.equal(
  scene.lights.filter((l) => l.getClassName() === 'PointLight' || l.getClassName() === 'SpotLight').length,
  0,
  'фонари не создают PointLight/SpotLight'
);
assert.equal(lights.poolMesh.isEnabled(), false, 'днём (по умолчанию) пятно скрыто');
assert.equal(lights.haloMesh.isEnabled(), false, 'днём (по умолчанию) ореол скрыт');

const dayNight = new DayNightCycle(scene, city, {
  quality: 'performance', preset: 'brightSunnyDay', forceSkyFallback: true,
});
dayNight.init();
assert.equal(lights.poolMesh.isEnabled(), false, 'brightSunnyDay: пятно скрыто');
assert.equal(lights.haloMesh.isEnabled(), false, 'brightSunnyDay: ореол скрыт');
assert.equal(poolMat.emissiveColor.r, 0, 'brightSunnyDay: эмиссия пятна 0');

dayNight.applyPreset('night');
assert.equal(lights.poolMesh.isEnabled(), true, 'night: пятно включено');
assert.equal(lights.haloMesh.isEnabled(), true, 'night: ореол включён');
assert.ok(poolMat.emissiveColor.r > 0.9 && poolMat.emissiveColor.g > 0.6, 'night: тёплый цвет пятна');
assert.ok(haloMat.emissiveColor.r > 0.9, 'night: тёплый цвет ореола');
assert.ok(poolMat.alpha > 0.9 && haloMat.alpha > 0.9, 'night: аддитивные материалы видимы');

// Скрытие слоя фонарей скрывает и пятна/ореолы.
city.layers.streetLights.setEnabled(false);
assert.equal(lights.poolMesh.isEnabled(), false, 'слой streetLights скрыт: пятно скрыто');
assert.equal(lights.haloMesh.isEnabled(), false, 'слой streetLights скрыт: ореол скрыт');
city.layers.streetLights.setEnabled(true);
assert.equal(lights.poolMesh.isEnabled(), true, 'слой streetLights включён: пятно вернулось');
assert.equal(lights.haloMesh.isEnabled(), true, 'слой streetLights включён: ореол вернулся');

dayNight.applyPreset('brightSunnyDay');
dayNight.applyPreset('night');
dayNight.applyPreset('noon');
assert.equal(lights.poolMesh.isEnabled(), false, 'noon после ночи: пятно выключено');
assert.equal(lights.haloMesh.isEnabled(), false, 'noon после ночи: ореол выключен');
assert.equal(poolMat.emissiveColor.r, 0, 'noon после ночи: эмиссия 0');
assert.equal(
  scene.lights.filter((l) => l.getClassName() === 'PointLight' || l.getClassName() === 'SpotLight').length,
  0,
  'после ночи источники света не добавились'
);

// Отсутствие дорог/ламп: пустой слой без ошибок и без свечения.
const sceneEmpty = new Scene(engine);
const emptyCity = await new CityBuilder(sceneEmpty, {
  records: [], projection, roads: null, water: null,
}).build();
assert.equal(emptyCity.streetLights, null, 'без дорог фонарей нет');
assert.equal(emptyCity.nightGlow.meshes.size, 0, 'без фонарей нет ночных мешей');
assert.equal(emptyCity.layers.streetLights.getChildren().length, 0, 'слой фонарей пуст');
assert.equal(sceneEmpty.getMaterialByName('mat_street_pool'), null, 'материалы пятен не созданы');

// --- Секция светящихся окон серийного дома + скрытие слоем buildings ---
const windowScene = new Scene(engine);
const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const windowCatalog = await MaterialCatalog.load(windowScene, {
  manifest,
  createTexture: async () => new Texture(null, windowScene, false, true),
});
const windowPool = new OmskBuildingMaterialPool(windowScene, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(windowCatalog, windowPool);
const v = (x, z) => new Vector3(x, 0, z);
const seriesRecord = {
  id: 'way/night_house', osmId: 'way/night_house', type: 'apartments', category: 'residential',
  floors: 5, height: 15, area: 400, centroid: new Vector3(0, 0, 0),
  polygons: [{
    outer: [v(-10, -5), v(10, -5), v(10, 5), v(-10, 5)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_house', building: 'apartments', 'building:levels': '5', 'design:ref': '1-447С-33' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const smallProjection = {
  bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 },
  center: { x: 0, z: 0 },
  extent: { width: 400, depth: 400 },
};
const commercialRecord = {
  id: 'way/night_shop', osmId: 'way/night_shop', type: 'commercial', category: 'commercial',
  floors: 4, height: 12, area: 600, untextured: false, centroid: new Vector3(34, 0, 0),
  polygons: [{
    outer: [v(24, -5), v(44, -5), v(44, 5), v(24, 5)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_shop', building: 'commercial', 'building:levels': '4' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const hospitalRecord = {
  id: 'way/night_hospital', osmId: 'way/night_hospital', type: 'hospital', category: 'commercial',
  floors: 4, height: 12, area: 600, untextured: false, centroid: new Vector3(64, 0, 0),
  polygons: [{
    outer: [v(54, -5), v(74, -5), v(74, 5), v(54, 5)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_hospital', building: 'hospital', amenity: 'hospital', 'building:levels': '4' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const schoolRecord = {
  id: 'way/night_school', osmId: 'way/night_school', type: 'school', category: 'commercial',
  floors: 3, height: 9, area: 700, untextured: false, centroid: new Vector3(94, 0, 0),
  polygons: [{
    outer: [v(84, -5), v(104, -5), v(104, 5), v(84, 5)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_school', building: 'school', amenity: 'school', 'building:levels': '3' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const kindergartenRecord = {
  id: 'way/night_kindergarten', osmId: 'way/night_kindergarten', type: 'kindergarten', category: 'commercial',
  floors: 2, height: 6, area: 500, untextured: false, centroid: new Vector3(124, 0, 0),
  polygons: [{
    outer: [v(114, -5), v(134, -5), v(134, 5), v(114, 5)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_kindergarten', building: 'kindergarten', amenity: 'kindergarten', 'building:levels': '2' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const privateHouseRecord = {
  id: 'way/night_house_private', osmId: 'way/night_house_private', type: 'house', category: 'residential',
  floors: 2, height: 5.6, area: 90, untextured: false, centroid: new Vector3(154, 0, 0),
  polygons: [{
    outer: [v(150, -3), v(158, -3), v(158, 3), v(150, 3)],
    holes: [],
  }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/night_house_private', building: 'house', 'building:levels': '2' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null,
  seriesSidecar: null, baseElevation: 0,
};
const windowCity = await new CityBuilder(windowScene, {
  records: [
    seriesRecord, commercialRecord, hospitalRecord, schoolRecord, kindergartenRecord, privateHouseRecord,
  ],
  projection: smallProjection,
  materialCatalog: windowCatalog,
  seriesPool: windowPool,
  seriesDetails: 'full',
}).build();
const windowGlowMeshes = windowCity.tileMeshes.filter((m) => m.metadata.detailClass === 'windowGlow');
assert.ok(windowGlowMeshes.length > 0, 'серийный дом получил windowGlow-батч');
const nonSeriesGlowMeshes = windowCity.tileMeshes.filter((m) => m.metadata.nonSeriesWindowGlow);
assert.equal(nonSeriesGlowMeshes.length, 1, 'торговля и больница получили общий windowGlow-батч тайла');
const nonSeriesGlowIds = new Set(nonSeriesGlowMeshes.flatMap((m) => m.metadata.records.map((r) => r.id)));
assert.ok(nonSeriesGlowIds.has('way/night_shop'), 'торговое здание освещается ночью');
assert.ok(nonSeriesGlowIds.has('way/night_hospital'), 'больница освещается ночью');
assert.ok(nonSeriesGlowIds.has('way/night_school'), 'школа освещается ночью');
assert.ok(nonSeriesGlowIds.has('way/night_kindergarten'), 'детский сад освещается ночью');
assert.ok(nonSeriesGlowIds.has('way/night_house_private'), 'частный дом освещается ночью');
assert.ok(!nonSeriesGlowIds.has('way/night_house'), 'серийный дом не попадает в не-серийный батч');
assert.equal(schoolRecord.facadeMaterial, 'facade_brick', 'школа 3 эт. → красный кирпич');
assert.equal(kindergartenRecord.facadeMaterial, 'facade_brick', 'садик 2 эт. → красный кирпич');
for (const [rec, floors, label] of [
  [schoolRecord, 3, 'школа'], [kindergartenRecord, 2, 'садик'], [privateHouseRecord, 2, 'частный дом'],
]) {
  const batch = buildNonSeriesWindowGlowBatch([rec], { catalog: windowCatalog });
  assert.equal(batch.records.length, 1, `${label}: окна построены`);
  const ys = new Set();
  for (let i = 1; i < batch.data.positions.length; i += 3) {
    ys.add(Math.round(batch.data.positions[i] * 1000) / 1000);
  }
  assert.equal(ys.size, floors * 2, `${label}: ${floors} этажа → ровно ${floors} ряда окон (${ys.size / 2})`);
}
assert.ok(nonSeriesGlowMeshes.every((m) => windowCity.nightGlow.meshes.has(m)),
  'не-серийные окна зарегистрированы в NightGlow');
assert.ok(nonSeriesGlowMeshes[0].getTotalIndices() / 3 >= 8,
  'у торговли/больницы есть несколько светящихся окон');
// Нежилые и частные дома 1–3 эт.: палитра только белый/жёлтый (2 оттенка).
const nonSeriesUv = nonSeriesGlowMeshes[0].getVerticesData('uv');
const nonSeriesPaletteCols = new Set();
for (let i = 0; i < nonSeriesUv.length; i += 8) {
  const minU = Math.min(nonSeriesUv[i], nonSeriesUv[i + 2], nonSeriesUv[i + 4], nonSeriesUv[i + 6]);
  const col = Math.min(7, Math.floor(minU * 8 + 1e-6));
  nonSeriesPaletteCols.add(col);
}
assert.ok(nonSeriesPaletteCols.size >= 1 && nonSeriesPaletteCols.size <= 2
  && [...nonSeriesPaletteCols].every((c) => c === 0 || c === 1),
`нежилые и частные дома: только 2 оттенка белого/жёлтого (${[...nonSeriesPaletteCols].join(', ')})`);
assert.ok(windowGlowMeshes.every((m) => m.metadata.buildingTile && m.parent === windowCity.layers.buildings),
  'windowGlow в слое buildings');
assert.ok(windowGlowMeshes.every((m) => windowCity.nightGlow.meshes.has(m)),
  'windowGlow-меши зарегистрированы в NightGlow');
const windowGlowMat = windowGlowMeshes[0].material;
assert.ok(windowCity.nightGlow.materials.has(windowGlowMat), 'материал windowGlow в NightGlow');
assert.equal(windowGlowMat.alphaMode, Constants.ALPHA_ADD, 'windowGlow аддитивный');
assert.equal(windowGlowMat.transparencyMode, 2, 'windowGlow в прозрачном проходе (ALPHABLEND)');
assert.equal(windowGlowMat.disableLighting, true, 'windowGlow unlit');
assert.equal(windowGlowMat.disableDepthWrite, true, 'windowGlow без записи глубины');
assert.ok(windowGlowMat.diffuseTexture, 'windowGlow использует атлас как множитель');
// Динамическое включение/выключение окон: атрибут цикла на каждом окне + shader-плагин.
const windowGlowMetaPresent = windowGlowMeshes.every((m) => m.isVerticesDataPresent('windowMeta'));
assert.ok(windowGlowMetaPresent, 'windowGlow несёт vertex-атрибут windowMeta');
let windowMetaVertices = 0;
const phases = new Set();
let minPeriod = Infinity, maxPeriod = 0, minDuty = Infinity, maxDuty = 0;
for (const m of windowGlowMeshes) {
  const wm = m.getVerticesData('windowMeta');
  assert.ok(wm && wm.length === m.getTotalVertices() * 4, 'windowMeta = vec4 на вершину');
  windowMetaVertices += wm.length / 4;
  for (let i = 0; i < wm.length; i += 4) {
    phases.add(Math.round(wm[i] * 1e4));
    minPeriod = Math.min(minPeriod, wm[i + 1]); maxPeriod = Math.max(maxPeriod, wm[i + 1]);
    minDuty = Math.min(minDuty, wm[i + 2]); maxDuty = Math.max(maxDuty, wm[i + 2]);
  }
}
assert.ok(windowMetaVertices > 0, 'у окон есть данные анимации');
assert.ok(phases.size > 1, 'фазы окон различаются');
assert.ok(minPeriod >= 24 && maxPeriod <= 76, `периоды переключения ${minPeriod.toFixed(1)}..${maxPeriod.toFixed(1)} с`);
assert.ok(minDuty >= 0.78 && maxDuty <= 0.95, `доля включения ${minDuty.toFixed(2)}..${maxDuty.toFixed(2)}`);
assert.ok(windowGlowMat.metadata?.windowFlicker, 'windowGlow использует WindowFlickerPlugin');
assert.equal(windowGlowMat.metadata.windowFlicker.getClassName(), 'WindowFlickerPlugin');
const flickerFrag = windowGlowMat.metadata.windowFlicker.getCustomCode('fragment').CUSTOM_FRAGMENT_DEFINITIONS;
assert.ok(flickerFrag.includes('0.995') && flickerFrag.includes('0.005'),
  'коэффициент динамического мерцания минимальный (±0.5%)');
const pluginAttrs = [];
windowGlowMat.metadata.windowFlicker.getAttributes(pluginAttrs);
assert.ok(pluginAttrs.includes('windowMeta'), 'WindowFlickerPlugin запрашивает атрибут windowMeta');
const flickerController = windowGlowMat.metadata.windowFlickerController;
assert.ok(flickerController, 'контроллер времени окон создан');
const tBefore = flickerController.time;
advanceWindowFlicker(windowScene, 12.5);
assert.ok(flickerController.time >= tBefore + 12.5, 'время анимации окон продвигается');

const windowCycle = new DayNightCycle(windowScene, windowCity, {
  quality: 'performance', preset: 'brightSunnyDay', forceSkyFallback: true,
});
windowCycle.init();
assert.ok(windowGlowMeshes.every((m) => !m.isEnabled()), 'днём окна не светятся');
assert.equal(windowGlowMat.emissiveColor.r, 0, 'днём эмиссия окон 0');
windowCycle.applyPreset('night');
assert.ok(windowGlowMeshes.every((m) => m.isEnabled()), 'ночью окна включены');
assert.ok(windowGlowMat.emissiveColor.r > 0.9 && windowGlowMat.alpha > 0.9, 'ночью окна светятся');
windowCity.layers.buildings.setEnabled(false);
assert.ok(windowGlowMeshes.every((m) => !m.isEnabled()), 'слой buildings скрывает светящиеся окна');
windowCity.layers.buildings.setEnabled(true);
assert.ok(windowGlowMeshes.every((m) => m.isEnabled()), 'возврат слоя buildings показывает окна');
windowCycle.applyPreset('brightSunnyDay');
windowCycle.applyPreset('night');
windowCycle.applyPreset('noon');
assert.ok(windowGlowMeshes.every((m) => !m.isEnabled()), 'noon после ночи выключает окна');
assert.equal(windowGlowMat.emissiveColor.r, 0, 'noon после ночи: эмиссия окон 0');
assert.equal(
  windowScene.lights.filter((l) => l.getClassName() === 'PointLight' || l.getClassName() === 'SpotLight').length,
  0,
  'окна не создают PointLight/SpotLight'
);
const windowTris = windowGlowMeshes.reduce((s, m) => s + m.getTotalIndices() / 3, 0);
assert.ok(windowTris > 0 && windowTris % 2 === 0, `windowGlow: квады (${windowTris} тр.)`);
windowCycle.dispose();

// --- PointLight ≤10 только для уличного ракурса ночью ---
const pointScene = new Scene(engine);
const pointCity = await new CityBuilder(pointScene, {
  records: [], projection, roads: roadsFixture, water: null,
}).build();
const pointLamps = pointCity.streetLights.lamps;
assert.ok(pointLamps.length > 0, 'для точечных фонарей есть лампы');
const pointCam = new FreeCamera('pointCam', new Vector3(
  pointLamps[0].x + 4, pointLamps[0].y + 12, pointLamps[0].z + 4
), pointScene);
pointCam.setTarget(new Vector3(pointLamps[0].x, pointLamps[0].y + 2, pointLamps[0].z));
pointScene.activeCamera = pointCam;
assert.equal(isStreetLevelCamera(pointCam, pointCity.terrainData), true, 'камера у земли — уличный ракурс');
assert.equal(isStreetLevelCamera({ position: new Vector3(0, 300, 0) }, null), false, 'высокая камера — не уличный ракурс');
assert.equal(isStreetLevelCamera({ position: new Vector3(0, 5, 0), beta: 0.2 }, null), false,
  'орбитальная камера сверху — не уличный ракурс');
const pointCycle = new DayNightCycle(pointScene, pointCity, {
  camera: pointCam, quality: 'performance', preset: 'brightSunnyDay', forceSkyFallback: true,
});
pointCycle.init();
const pointLights = pointScene.lights.filter((l) => l.getClassName() === 'PointLight');
assert.ok(pointLights.length > 0 && pointLights.length <= MAX_STREET_POINT_LIGHTS,
  `PointLight не больше 10 (${pointLights.length})`);
assert.ok(pointLights.every((l) => l.intensity === 0), 'днём PointLight выключены');
assert.ok(pointScene.materials.every((m) => !('maxSimultaneousLights' in m)
  || m.maxSimultaneousLights >= pointScene.lights.length),
'material поддерживает все PointLight сцены');
pointCycle.applyPreset('night');
const streetLightsCtl = pointCycle.lighting.streetLevelLights;
assert.ok(streetLightsCtl?.active, 'ночью в уличном ракурсе PointLight активны');
assert.ok(streetLightsCtl.activeCount > 0 && streetLightsCtl.activeCount <= MAX_STREET_POINT_LIGHTS,
  `активных PointLight не больше 10 (${streetLightsCtl.activeCount})`);
assert.equal(pointLights.filter((l) => l.intensity > 0).length, streetLightsCtl.activeCount,
  'число горящих PointLight = activeCount');
assert.ok(pointLights.some((l) => Math.abs(l.position.y - (pointLamps[0].y + 7.2)) < 0.02),
  'PointLight стоит на высоте головы ближайшего фонаря');
pointCam.position.y += 400;
streetLightsCtl.refresh(true);
assert.equal(streetLightsCtl.active, false, 'высокая камера выключает уличные PointLight');
assert.ok(pointLights.every((l) => l.intensity === 0), 'в обзоре PointLight интенсивность 0');
pointCam.position.y -= 400;
streetLightsCtl.refresh(true);
assert.equal(streetLightsCtl.active, true, 'возврат к земле снова включает PointLight');
pointCycle.applyPreset('noon');
assert.ok(pointLights.every((l) => l.intensity === 0), 'днём после ночи PointLight снова 0');
const pointCountAtEnd = pointScene.lights.filter((l) => l.getClassName() === 'PointLight').length;
assert.equal(pointCountAtEnd, pointLights.length, 'набор PointLight не меняется при смене времени суток');
pointCycle.dispose();

dayNight.dispose();
engine.dispose();
console.log(`ночной свет фонарей: ${lights.count} фонарей, ${poolInstances} пятен, ${haloInstances} ореолов, без PointLight в обзорном режиме`);
console.log(`ночные окна: ${windowGlowMeshes.length} батч(ей), ${windowTris} тр., окна динамически переключаются, слой buildings скрывает свечение`);
console.log(`уличный ракурс: ${pointLights.length} PointLight (≤${MAX_STREET_POINT_LIGHTS}), активны ночью у земли`);
console.log('OK: verify-night-glow пройден');
