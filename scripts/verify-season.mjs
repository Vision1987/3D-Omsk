/**
 * Headless-проверка сезонного режима (лето/зима): снег на рельефе/подложке,
 * лёд вместо воды, обратимость, отсутствие перестройки геометрии и UI-проводка.
 * Запуск: node scripts/verify-season.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NullEngine, Scene, TransformNode, FreeCamera, Vector3,
} from '@babylonjs/core';
import { Terrain } from '../src/city/Terrain.js';
import { WaterLayer } from '../src/city/WaterLayer.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { SeasonController } from '../src/environment/SeasonController.js';
import { LightingManager } from '../src/environment/LightingManager.js';

const near = (a, b, eps = 1e-5) => Math.abs(a - b) < eps;
const colorNear = (c, r, g, b) => near(c.r, r) && near(c.g, g) && near(c.b, b);
const rgbIs = (c, r, g, b) => colorNear(c, r, g, b);

const engine = new NullEngine();

// --- 1. UI и проводка ---
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes('id="season-presets"'), 'в UI есть панель сезона');
assert.ok(html.includes('data-season="summer" class="active"'), 'по умолчанию активна кнопка «Лето»');
assert.ok(html.includes('data-season="winter"'), 'в UI есть кнопка «Зима»');
const mainSource = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
assert.ok(mainSource.includes('new SeasonController(city)'), 'main.js создаёт SeasonController');
assert.ok(mainSource.includes('seasonController.setSeason(btn.dataset.season)'), 'кнопки сезона подключены к SeasonController');
assert.ok(mainSource.includes('city.terrain?.material') && mainSource.includes('city.groundMaterial')
  && mainSource.includes('city.waterLayer?.waterMat'), 'сезонные материалы не замораживаются в main.js');
console.log('UI/проводка сезона: OK');

// --- 2. Рельеф: снежный материал без перестройки ---
const terrainScene = new Scene(engine);
const terrainData = {
  width: 3, height: 3, cellSize: 40,
  origin: { x: 0, z: 0 },
  bounds: { minX: 0, maxX: 80, minZ: 0, maxZ: 80 },
  heights: new Float32Array([0, 1, 2, 1, 2, 3, 2, 3, 4]),
  waterLevel: 0,
  getElevationAt: () => 0,
};
const terrain = new Terrain(terrainScene, null, terrainData);
const terrainMesh = terrain.mesh;
const terrainPositionsBefore = Array.from(terrainMesh.getVerticesData('position'));
const terrainBaseDiffuse = terrain.material.diffuseColor.clone();
const terrainBaseSpecular = terrain.material.specularColor.clone();
const terrainBasePower = terrain.material.specularPower;
const terrainSceneMeshCount = terrainScene.meshes.length;

// --- 3. Вода: лёд вместо воды с восстановлением отражения ---
const waterScene = new Scene(engine);
const waterLayer = new WaterLayer(waterScene, new TransformNode('water_test_parent', waterScene));
const waterProj = { project: (lon, lat) => ({ x: lon * 1000, z: lat * 1000 }) };
const waterWin = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };
const waterGeo = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[[0.01, 0.01], [0.02, 0.01], [0.02, 0.02], [0.01, 0.02], [0.01, 0.01]]],
    },
  }],
};
waterLayer.build(waterGeo, waterProj, waterWin, null, {});
assert.ok(waterLayer.meshes.length === 1, 'водный меш создан');
const waterMesh = waterLayer.meshes[0];
const waterPositionsBefore = Array.from(waterMesh.getVerticesData('position'));
const waterPolygonsBefore = JSON.stringify(waterLayer.polygons);
const waterYBefore = waterLayer.waterY;
const waterBaseDiffuse = waterLayer.waterMat.diffuseColor.clone();
const waterBaseSpecular = waterLayer.waterMat.specularColor.clone();
const waterBasePower = waterLayer.waterMat.specularPower;
const waterBaseRoughness = waterLayer.waterMat.roughness;
const waterBaseFresnel = waterLayer.waterMat.reflectionFresnelParameters;
const waterBaseMirror = waterLayer.waterMat.reflectionTexture;
const waterSceneMeshCount = waterScene.meshes.length;
assert.ok(waterBaseFresnel && waterBaseFresnel.isEnabled, 'летом Fresnel включён');

// --- 4. Плоская подложка без DEM и поле в результате CityBuilder ---
const groundScene = new Scene(engine);
const fixtureProjection = {
  bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
  extent: { width: 200, depth: 200 },
  center: { x: 0, z: 0 },
};
const groundBuilder = new CityBuilder(groundScene, {
  records: [], projection: fixtureProjection,
});
const groundCity = await groundBuilder.build();
assert.ok(groundCity.groundMesh && groundCity.groundMaterial, 'city содержит плоскую подложку и её материал');
assert.ok(groundCity.groundMaterial.diffuseColor, 'у mat_ground есть цвет');
const groundBaseDiffuse = groundCity.groundMaterial.diffuseColor.clone();
const groundBaseSpecular = groundCity.groundMaterial.specularColor.clone();
const groundBasePower = groundCity.groundMaterial.specularPower;

// --- 5. SeasonController: зима/лето, идемпотентность, без перестройки ---
const season = new SeasonController({
  terrain,
  groundMaterial: groundCity.groundMaterial,
  waterLayer,
});
assert.equal(season.getSeason(), 'summer', 'по умолчанию лето');
assert.ok(rgbIs(terrain.material.diffuseColor, terrainBaseDiffuse.r, terrainBaseDiffuse.g, terrainBaseDiffuse.b), 'летом цвет рельефа исходный');
assert.ok(rgbIs(waterLayer.waterMat.diffuseColor, waterBaseDiffuse.r, waterBaseDiffuse.g, waterBaseDiffuse.b), 'летом цвет воды исходный');

assert.equal(season.setSeason('winter'), true, 'setSeason(winter)');
assert.equal(season.getSeason(), 'winter');
assert.equal(season.isWinter(), true);
assert.ok(terrain.material.diffuseColor.r > 0.8 && terrain.material.diffuseColor.g > 0.85
  && terrain.material.diffuseColor.b > 0.9, 'рельеф зимой светлый снежный');
assert.ok(terrain.material.specularColor.r < 0.1 && terrain.material.specularPower <= 8, 'снег полуматовый');
assert.equal(terrain.mesh, terrainMesh, 'меш рельефа не пересоздан');
assert.deepEqual(Array.from(terrain.mesh.getVerticesData('position')), terrainPositionsBefore, 'высоты рельефа не изменились');
assert.equal(terrainScene.meshes.length, terrainSceneMeshCount, 'число мешей рельефа не изменилось');

assert.ok(groundCity.groundMaterial.diffuseColor.r > 0.8
  && groundCity.groundMaterial.diffuseColor.g > 0.85
  && groundCity.groundMaterial.diffuseColor.b > 0.9, 'плоская подложка зимой снежная');
assert.ok(groundCity.groundMaterial.specularColor.r < 0.1, 'у снежной подложки слабый блик');

const wm = waterLayer.waterMat;
assert.ok(wm.diffuseColor.r > 0.65 && wm.diffuseColor.g > 0.75 && wm.diffuseColor.b > 0.85, 'вода зимой светлый голубоватый лёд');
assert.ok(wm.diffuseColor.b > wm.diffuseColor.r, 'лёд холодного голубоватого оттенка');
assert.equal(wm.reflectionFresnelParameters?.isEnabled ?? false, false, 'зимой Fresnel отключён');
assert.equal(wm.reflectionTexture, null, 'зимой зеркальное отражение отключено');
assert.equal(waterLayer.frozen, true);
assert.equal(waterLayer.meshes[0], waterMesh, 'водный меш не пересоздан');
assert.deepEqual(Array.from(waterMesh.getVerticesData('position')), waterPositionsBefore, 'геометрия воды не изменилась');
assert.equal(JSON.stringify(waterLayer.polygons), waterPolygonsBefore, 'полигоны воды не изменились');
assert.equal(waterLayer.waterY, waterYBefore, 'уровень воды не изменился');
assert.equal(waterScene.meshes.length, waterSceneMeshCount, 'число мешей воды не изменилось');
const frozenMirrorLevel = waterLayer.mirrorTexture?.level;
waterLayer.advance(1, { r: 0.1, g: 0.2, b: 0.3 });
if (waterBaseMirror) assert.equal(waterLayer.mirrorTexture.level, frozenMirrorLevel, 'advance не трогает невидимое зимой зеркало');

assert.equal(season.setSeason('summer'), true);
assert.equal(season.getSeason(), 'summer');
assert.ok(rgbIs(terrain.material.diffuseColor, terrainBaseDiffuse.r, terrainBaseDiffuse.g, terrainBaseDiffuse.b), 'рельеф восстановлен летом');
assert.ok(near(terrain.material.specularPower, terrainBasePower), 'specularPower рельефа восстановлен');
assert.ok(rgbIs(groundCity.groundMaterial.diffuseColor, groundBaseDiffuse.r, groundBaseDiffuse.g, groundBaseDiffuse.b), 'подложка восстановлена летом');
assert.ok(near(groundCity.groundMaterial.specularPower, groundBasePower), 'specularPower подложки восстановлен');
assert.ok(rgbIs(wm.diffuseColor, waterBaseDiffuse.r, waterBaseDiffuse.g, waterBaseDiffuse.b), 'вода восстановлена летом');
assert.ok(rgbIs(wm.specularColor, waterBaseSpecular.r, waterBaseSpecular.g, waterBaseSpecular.b), 'specular воды восстановлен');
assert.ok(near(wm.specularPower, waterBasePower) && near(wm.roughness, waterBaseRoughness), 'параметры воды восстановлены');
assert.equal(wm.reflectionFresnelParameters, waterBaseFresnel, 'Fresnel-параметры воды восстановлены');
assert.equal(wm.reflectionFresnelParameters.isEnabled, true, 'Fresnel снова включён');
assert.equal(wm.reflectionTexture, waterBaseMirror, 'зеркальное отражение воды восстановлено');
assert.equal(waterLayer.frozen, false);

// Многократное переключение туда-обратно — идемпотентно
for (let i = 0; i < 3; i++) {
  season.setWinter(true);
  season.setWinter(true);
  assert.ok(rgbIs(terrain.material.diffuseColor, 0.88, 0.92, 0.96), 'снег рельефа стабилен');
  assert.ok(rgbIs(wm.diffuseColor, 0.72, 0.83, 0.91), 'лёд стабилен');
  season.setWinter(false);
  assert.ok(rgbIs(terrain.material.diffuseColor, terrainBaseDiffuse.r, terrainBaseDiffuse.g, terrainBaseDiffuse.b), 'лето стабильно');
  assert.ok(rgbIs(wm.diffuseColor, waterBaseDiffuse.r, waterBaseDiffuse.g, waterBaseDiffuse.b), 'вода стабильна');
}
assert.equal(season.setSeason('autumn'), false, 'неизвестный сезон отклоняется');
assert.equal(season.getSeason(), 'summer', 'неизвестный сезон не меняет состояние');

// Разморозка сезонных материалов перед изменением
terrain.material.freeze();
waterLayer.waterMat.freeze();
groundCity.groundMaterial.freeze();
season.setSeason('winter');
assert.equal(terrain.material.isFrozen, false, 'рельеф разморожен для снега');
assert.equal(waterLayer.waterMat.isFrozen, false, 'вода разморожена для льда');
assert.equal(groundCity.groundMaterial.isFrozen, false, 'подложка разморожена для снега');

// --- 6. Отсутствие слоёв (без воды / без рельефа) ---
const emptySeason = new SeasonController({});
assert.equal(emptySeason.setSeason('winter'), true, 'пустой city: зима без ошибок');
assert.equal(emptySeason.setSeason('summer'), true, 'пустой city: лето без ошибок');
const waterOnlySeason = new SeasonController({ waterLayer });
assert.equal(waterOnlySeason.setWinter(true), true);
assert.equal(waterOnlySeason.setWinter(false), true);

// --- 7. Освещение и качество не сбрасываются при смене сезона ---
const lightScene = new Scene(engine);
const lightCam = new FreeCamera('seasonCam', new Vector3(0, 20, -50), lightScene);
lightScene.activeCamera = lightCam;
const lightManager = new LightingManager(lightScene, {
  city: { center: Vector3.Zero(), tileMeshes: [], landmarkMeshes: [] },
  camera: lightCam, quality: 'low',
});
lightManager.init();
lightManager.applyPreset('noon');
lightManager.setQuality('low');
const stateBefore = {
  timeOfDay: lightManager.timeOfDay,
  preset: lightManager.preset,
  quality: lightManager.quality,
  fog: lightScene.fogEnabled,
  fogMode: lightScene.fogMode,
  intensity: lightManager.sunLight.intensity,
  shadows: lightManager.config.shadows,
  meshes: lightScene.meshes.length,
};
season.setSeason('winter');
season.setSeason('summer');
assert.equal(lightManager.timeOfDay, stateBefore.timeOfDay, 'время суток не сброшено');
assert.equal(lightManager.preset, stateBefore.preset, 'пресет света не сброшен');
assert.equal(lightManager.quality, stateBefore.quality, 'качество рендера не сброшено');
assert.equal(lightScene.fogEnabled, stateBefore.fog, 'туман не изменён сезоном');
assert.equal(lightScene.fogMode, stateBefore.fogMode, 'режим тумана не изменён');
assert.ok(near(lightManager.sunLight.intensity, stateBefore.intensity), 'интенсивность солнца не изменена');
assert.equal(lightManager.config.shadows, stateBefore.shadows, 'настройки теней не изменены');
assert.equal(lightScene.meshes.length, stateBefore.meshes, 'сезон не создаёт меши в сцене освещения');

lightManager.dispose();
terrainScene.dispose();
waterScene.dispose();
groundScene.dispose();
lightScene.dispose();
engine.dispose();
console.log('OK: сезонный режим (снег/лёд) прошёл headless-проверку');
