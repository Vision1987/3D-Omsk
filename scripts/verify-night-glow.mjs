/**
 * Headless-проверка ночного свечения (trees-night-glow, задачи 3.1–3.2, 4.4).
 * Запуск: node scripts/verify-night-glow.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NullEngine, Scene, Constants, Texture, Vector3 } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { registerSeriesMaterials } from '../src/city/seriesMaterials.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';

const buildings = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);
const projection = createProjection(buildings.features);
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
assert.equal(lights.poolMesh.getTotalIndices() / 3, 4, 'пятно: 2 аддитивных слоя (×2 яркость)');
assert.equal(lights.haloMesh.getTotalIndices() / 3, 8, 'ореол: 2 аддитивных слоя (×2 яркость)');
assert.equal(lights.poolMesh.parent, city.layers.streetLights, 'пятно в слое фонарей');
assert.equal(lights.haloMesh.parent, city.layers.streetLights, 'ореол в слое фонарей');
assert.equal(lights.poolMesh.isPickable, false, 'пятно не пикается');
assert.equal(lights.haloMesh.isPickable, false, 'ореол не пикается');
assert.equal(lights.count, lights.lamps.length, 'список ламп совпадает с числом инстансов');
const poolInstances = lights.poolMesh.thinInstanceCount;
const haloInstances = lights.haloMesh.thinInstanceCount;
assert.equal(poolInstances, lights.count, 'число инстансов пятен = числу фонарей');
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
const windowCity = await new CityBuilder(windowScene, {
  records: [seriesRecord],
  projection: smallProjection,
  materialCatalog: windowCatalog,
  seriesPool: windowPool,
  seriesDetails: 'full',
}).build();
const windowGlowMeshes = windowCity.tileMeshes.filter((m) => m.metadata.detailClass === 'windowGlow');
assert.ok(windowGlowMeshes.length > 0, 'серийный дом получил windowGlow-батч');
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

dayNight.dispose();
engine.dispose();
console.log(`ночной свет фонарей: ${lights.count} фонарей, ${poolInstances} пятен, ${haloInstances} ореолов, без PointLight`);
console.log(`ночные окна: ${windowGlowMeshes.length} батч(ей), ${windowTris} тр., слой buildings скрывает свечение`);
console.log('OK: verify-night-glow пройден');
