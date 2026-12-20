/**
 * Headless-проверка фотореалистичного освещения (photoreal-lighting).
 * Запуск: node scripts/verify-lighting.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NullEngine, Scene, FreeCamera, Vector3, Color3, MeshBuilder, StandardMaterial,
  Light, ShadowGenerator, ImageProcessingConfiguration,
} from '@babylonjs/core';
import { computeSunPosition } from '../src/environment/solarPosition.js';
import { LightingManager } from '../src/environment/LightingManager.js';
import { DayNightCycle } from '../src/environment/DayNightCycle.js';
import { NightGlow } from '../src/environment/NightGlow.js';

const LAT = 54.98;
const LON = 73.37;
const nearly = (a, b, eps = 1e-5) => Math.abs(a - b) < eps;

// --- 1. Солнечная геометрия Omsk ---
const noonDate = new Date(Date.UTC(2026, 5, 21, 7, 10, 0));
const goldenDate = new Date(Date.UTC(2026, 5, 21, 14, 30, 0));
const nightDate = new Date(Date.UTC(2026, 5, 20, 19, 0, 0));
const noon = computeSunPosition(noonDate, LAT, LON);
const golden = computeSunPosition(goldenDate, LAT, LON);
const night = computeSunPosition(nightDate, LAT, LON);
for (const [name, s] of [['noon', noon], ['golden', golden], ['night', night]]) {
  assert.ok(Number.isFinite(s.azimuthDeg) && Number.isFinite(s.elevationDeg), `${name}: конечные углы`);
  assert.ok(s.azimuthDeg >= 0 && s.azimuthDeg < 360, `${name}: азимут 0..360`);
  const len = Math.hypot(s.vector.x, s.vector.y, s.vector.z);
  assert.ok(nearly(len, 1, 1e-5), `${name}: единичный ENU-вектор (${len})`);
}
assert.ok(noon.elevationDeg > 45, `полдень Omsk высоко (${noon.elevationDeg.toFixed(1)}°)`);
assert.ok(noon.azimuthDeg > 150 && noon.azimuthDeg < 210, `полдень на юге (${noon.azimuthDeg.toFixed(1)}°)`);
assert.ok(golden.elevationDeg > 0 && golden.elevationDeg < 20, `золотой час низко (${golden.elevationDeg.toFixed(1)}°)`);
assert.ok(night.elevationDeg < -1, `ночь ниже горизонта (${night.elevationDeg.toFixed(1)}°)`);
assert.ok(noon.vector.y > 0 && night.vector.y < 0, 'ENU Y — вверх');
console.log(`солнце Omsk: полдень ${noon.elevationDeg.toFixed(1)}°/${noon.azimuthDeg.toFixed(1)}°, золотой час ${golden.elevationDeg.toFixed(1)}°, ночь ${night.elevationDeg.toFixed(1)}°`);

// --- 2. LightingManager на NullEngine ---
const engine = new NullEngine();
const scene = new Scene(engine);
const camera = new FreeCamera('verifyCam', new Vector3(0, 20, -50), scene);
camera.setTarget(Vector3.Zero());
scene.activeCamera = camera;

const ground = MeshBuilder.CreateGround('ground', { width: 200, height: 200 }, scene);
const tile = MeshBuilder.CreateBox('tile', { size: 10 }, scene);
const landmark = MeshBuilder.CreateBox('landmark', { size: 15 }, scene);
const lampMat = new StandardMaterial('mat_lamp', scene);
const city = { center: Vector3.Zero(), tileMeshes: [tile], landmarkMeshes: [landmark] };

const manager = new LightingManager(scene, { city, camera, quality: 'balanced' });
manager.init();
assert.ok(manager.sunLight, 'создан DirectionalLight');
assert.equal(manager.sunLight.intensityMode, Light.INTENSITYMODE_ILLUMINANCE, 'физический режим интенсивности (люксы)');
assert.ok(manager.hemiLight, 'создан/найден HemisphericLight');
assert.ok(manager.skyMesh && manager.skyMaterial, 'создано небо');
assert.equal(manager.skyFallback, false, 'используется SkyMaterial');
assert.equal(manager.skyMesh.infiniteDistance, true, 'скайбокс бесконечный');
assert.equal(manager.skyMaterial.fogEnabled, false, 'туман не применяется к небу');
assert.ok(manager.environmentTexture || manager.environmentProbe, 'создан IBL probe/environmentTexture');
assert.ok(manager.shadowGenerator, 'создан генератор теней');
// NullEngine не поддерживает CSM render target — проверяем fallback и полную конфигурацию;
// в браузере WebGL2 создаётся CascadedShadowGenerator с теми же параметрами.
assert.equal(manager.isCascadedShadows, false, 'NullEngine использует fallback теней');
assert.equal(manager.shadowConfig.numCascades, 2, 'balanced: 2 каскада (производительность)');
assert.ok(nearly(manager.shadowConfig.lambda, 0.85), 'lambda ≈ 0.85');
assert.equal(manager.shadowConfig.shadowMaxZ, 5000, 'shadowMaxZ 5000 м');
assert.equal(manager.shadowConfig.stabilizeCascades, true, 'стабилизация каскадов');
assert.equal(manager.shadowConfig.filter, 'pcf', 'фильтрация PCF');
assert.ok(manager.shadowGenerator instanceof ShadowGenerator, 'fallback ShadowGenerator создан');
if (manager.isCascadedShadows) {
  assert.equal(manager.shadowGenerator.numCascades, 2, 'CSM: 2 каскада');
  assert.ok(nearly(manager.shadowGenerator.lambda, 0.85), 'CSM lambda');
  assert.equal(manager.shadowGenerator.shadowMaxZ, 5000, 'CSM shadowMaxZ');
}
assert.equal(ground.receiveShadows, true, 'земля принимает тени');
assert.equal(tile.receiveShadows, true, 'здания принимают тени');
assert.equal(scene.fogMode, Scene.FOGMODE_EXP2, 'экспоненциальный туман EXP2');
assert.ok(scene.fogDensity >= 0.00012 && scene.fogDensity <= 0.00022, `плотность тумана в метрическом диапазоне (${scene.fogDensity})`);
assert.ok(manager.pipeline, 'создан DefaultRenderingPipeline');
assert.equal(manager.pipeline.imageProcessing.toneMappingEnabled, true, 'tone mapping включён');
assert.equal(manager.pipeline.imageProcessing.toneMappingType, ImageProcessingConfiguration.TONEMAPPING_ACES, 'ACES tone mapping');
assert.equal(manager.pipeline.bloomEnabled, false, 'balanced: bloom отключён (производительность)');
assert.equal(manager.config.ssao, false, 'balanced: SSAO2 отключён');
assert.equal(manager.config.msaa, 1, 'balanced: MSAA отключён, остаётся FXAA');
assert.equal(manager.ssaoPipeline, null, 'balanced: SSAO2 pipeline не создаётся');
assert.equal(manager.pipeline.fxaaEnabled, true, 'FXAA включён');
assert.ok(manager.pipeline.imageProcessing.vignetteEnabled, 'виньетка включена');
assert.ok(manager.ssaoConfig.radius >= 1.5 && manager.ssaoConfig.radius <= 2.5, 'SSAO2 radius в метрах');
assert.ok(manager.ssaoConfig.totalStrength >= 0.7 && manager.ssaoConfig.totalStrength <= 1.0, 'SSAO2 strength');
assert.equal(manager.ssaoConfig.samples, 16, 'SSAO2 samples 16');
assert.ok(manager.ssaoConfig.maxZ <= 600, 'SSAO2 maxZ ограничен');
if (manager.ssaoPipeline) {
  assert.ok(manager.ssaoPipeline.radius >= 1.5 && manager.ssaoPipeline.radius <= 2.5, 'SSAO2 pipeline radius');
  assert.ok(manager.ssaoPipeline.totalStrength >= 0.7 && manager.ssaoPipeline.totalStrength <= 1.0, 'SSAO2 pipeline strength');
  assert.equal(manager.ssaoPipeline.samples, 16, 'SSAO2 pipeline samples');
  assert.ok(manager.ssaoPipeline.maxZ <= 600, 'SSAO2 pipeline maxZ');
} else {
  console.log('примечание: NullEngine не создаёт SSAO2 render targets; проверена конфигурация');
}
console.log('менеджер: небо/IBL, CSM, туман, ACES/bloom/vignette/FXAA, SSAO2 настроены');

// --- 3. Пресеты и физические величины ---
const day = manager.setTimeOfDay(0.65);
const meshesBefore = scene.meshes.length;
const materialsBefore = scene.materials.length;
assert.ok(day.illuminanceLux > 20000, `день: физическая освещённость (${Math.round(day.illuminanceLux)} лк)`);
assert.ok(day.intensity > 1.2 && day.intensity < 3.0, `день: сцена откалибрована под ACES (${day.intensity.toFixed(2)})`);
assert.equal(manager.sunLight.intensity, day.intensity, 'sunLight.intensity = калиброванная интенсивность');
assert.ok(day.elevationDeg > 20, 'день: солнце высоко');
const dayFog = scene.fogColor.clone();
const dayEnv = scene.environmentIntensity;
const dayLamp = lampMat.emissiveColor.r;

const goldenRes = manager.applyPreset('goldenHour');
assert.ok(goldenRes.elevationDeg > 0 && goldenRes.elevationDeg < 20, 'золотой час: низкое солнце');
assert.ok(goldenRes.intensity > 0 && goldenRes.intensity < day.intensity, 'золотой час: интенсивность ниже полудня');
assert.ok(goldenRes.colorTemperatureK < day.colorTemperatureK, 'золотой час: теплее полудня');
assert.equal(manager.sunLight.isEnabled(), true, 'на золотом часе солнце включено');

const nightRes = manager.applyPreset('night');
assert.ok(nightRes.elevationDeg < 0, 'ночь: солнце ниже горизонта');
assert.equal(nightRes.intensity, 0, 'ночь: прямой солнечный свет 0');
assert.equal(manager.sunLight.isEnabled(), true, 'ночь: солнце остаётся включённым (defines не меняются)');
assert.ok(manager.sunLight.intensity === 0, 'ночь: интенсивность 0');
assert.ok(lampMat.emissiveColor.r > dayLamp + 0.3, 'ночью фонари ярче');
assert.ok(scene.fogColor.r !== dayFog.r || scene.fogColor.b !== dayFog.b, 'цвет тумана меняется по времени суток');
assert.ok(scene.environmentIntensity < dayEnv, 'ночью environmentIntensity снижается');
assert.equal(scene.meshes.length, meshesBefore, 'смена времени не создаёт меши');
assert.equal(scene.materials.length, materialsBefore, 'смена времени не создаёт материалы');

// Пресет «яркий солнечный день без тумана»
const sunny = manager.applyPreset('brightSunnyDay');
assert.equal(sunny.preset, 'brightSunnyDay');
assert.equal(scene.fogEnabled, false, 'brightSunnyDay: туман полностью отключён');
assert.equal(scene.fogMode, Scene.FOGMODE_NONE, 'brightSunnyDay: FOGMODE_NONE');
assert.equal(scene.fogDensity, 0, 'brightSunnyDay: плотность тумана 0');
assert.ok(sunny.intensity > day.intensity, 'brightSunnyDay ярче обычного дня');
assert.equal(manager.sunLight.isEnabled(), true, 'brightSunnyDay: солнце включено');
// Другой пресет возвращает атмосферный туман
manager.applyPreset('noon');
assert.equal(scene.fogEnabled, true, 'noon снова включает туман');
assert.equal(scene.fogMode, Scene.FOGMODE_EXP2, 'noon возвращает EXP2');

assert.ok(manager.setQuality('low'), 'setQuality(low)');
assert.equal(manager.config.ssao, false, 'low: SSAO отключён');
assert.equal(manager.ssaoPipeline, null, 'low: SSAO pipeline удалён');
assert.equal(manager.quality, 'low');
console.log('пресеты: день > золотой час > ночь; фонари/туман/IBL синхронизированы, геометрия не пересоздаётся');

// --- 4. Fallback неба и совместимость DayNightCycle ---
const scene2 = new Scene(engine);
const cam2 = new FreeCamera('verifyCam2', new Vector3(0, 10, -30), scene2);
scene2.activeCamera = cam2;
const fallbackManager = new LightingManager(scene2, {
  city, camera: cam2, forceSkyFallback: true, quality: 'low',
});
fallbackManager.init();
assert.equal(fallbackManager.skyFallback, true, 'fallback неба сработал');
assert.ok(fallbackManager.skyMesh && fallbackManager.skyMaterial, 'fallback-небо создано');
fallbackManager.dispose();

const scene3 = new Scene(engine);
const dn = new DayNightCycle(scene3, city);
dn.init();
dn.setTimeOfDay(0.1);
dn.setTimeOfDay(0.65);
assert.ok(dn.sunLight && dn.shadowGenerator, 'DayNightCycle сохраняет sunLight/shadowGenerator');
assert.equal(dn.timeOfDay, 0.65, 'DayNightCycle timeOfDay сохраняется');
assert.ok(dn.setQuality('high'), 'DayNightCycle.setQuality(high)');
assert.equal(dn.lighting.quality, 'high', 'DayNightCycle переключает качество');
assert.ok(dn.shadowGenerator, 'DayNightCycle после high сохраняет актуальный shadowGenerator');
dn.dispose();

// --- 5. Облегчённый пресет performance (тяжёлое освещение временно выключено) ---
const scenePerf = new Scene(engine);
const camPerf = new FreeCamera('verifyCamPerf', new Vector3(0, 20, -50), scenePerf);
scenePerf.activeCamera = camPerf;
const perfLampMat = new StandardMaterial('mat_lamp', scenePerf);
const perf = new LightingManager(scenePerf, { city, camera: camPerf, quality: 'performance' });
perf.init();
assert.equal(perf.quality, 'performance');
assert.equal(perf.shadowGenerator, null, 'performance: теней/CSM нет');
assert.equal(perf.isCascadedShadows, false);
assert.equal(perf.shadowConfig.disabled, true, 'performance: shadowConfig помечен disabled');
assert.equal(perf.environmentProbe, null, 'performance: ReflectionProbe не создаётся');
assert.equal(scenePerf.environmentTexture ?? null, null, 'performance: IBL отключён');
assert.equal(scenePerf.environmentIntensity, 0, 'performance: environmentIntensity = 0');
assert.equal(perf.pipeline, null, 'performance: пост-обработка отключена');
assert.equal(perf.ssaoPipeline, null, 'performance: SSAO2 отключён');
assert.equal(perf.skyFallback, true, 'performance: простой градиентный скайбокс вместо SkyMaterial');
assert.ok(perf.skyMesh && perf.skyMaterial, 'performance: скайбокс-заглушка есть');
assert.equal(scenePerf.fogEnabled, false, 'performance: туман отключён');
assert.equal(scenePerf.fogMode, Scene.FOGMODE_NONE);
const perfDay = perf.applyPreset('brightSunnyDay');
assert.ok(perfDay.intensity > 1.2 && perfDay.intensity < 3.0, 'performance: солнце/ACES-масштаб сохранены');
assert.equal(perf.sunLight.isEnabled(), true);
assert.equal(scenePerf.environmentIntensity, 0, 'brightSunnyDay в performance не включает IBL');
assert.equal(scenePerf.fogEnabled, false);
perf.setTimeOfDay(0.1);
assert.ok(perf.sunLight.intensity >= 0);
// Замороженные материалы (как в main.js после сборки города) не должны ломаться
// при переключении ночь → день: набор источников света остаётся неизменным,
// а динамические материалы неба и фонарей размораживаются для обновления UBO.
const perfTile = MeshBuilder.CreateBox('perfTile', { size: 10 }, scenePerf);
const frozenTileMat = new StandardMaterial('frozenTileMat', scenePerf);
perfTile.material = frozenTileMat;
frozenTileMat.freeze();
perf.skyMaterial.freeze();
perfLampMat.freeze();
assert.ok(perfTile.lightSources.includes(perf.sunLight), 'до ночи солнце есть в источниках меша');

const perfNight = perf.applyPreset('night');
assert.equal(perfNight.intensity, 0, 'performance: ночью прямой свет 0');
assert.equal(perf.sunLight.isEnabled(), true, 'performance: ночью солнце остаётся включённым');
assert.equal(frozenTileMat.isFrozen, true, 'замороженный материал здания не размораживается');
assert.ok(perfTile.lightSources.includes(perf.sunLight), 'ночью солнце остаётся в источниках меша');
assert.equal(perf.skyMaterial.isFrozen, false, 'fallback-небо разморожено для смены цвета');
assert.equal(perfLampMat.isFrozen, false, 'материал фонарей разморожен для смены эмиссии');
assert.ok(perf.skyMaterial.emissiveColor.r < 0.1 && perf.skyMaterial.emissiveColor.b < 0.15, 'ночное небо тёмное');
assert.ok(perfLampMat.emissiveColor.r > 0.9, 'ночью фонари яркие');

const perfDayAgain = perf.applyPreset('brightSunnyDay');
assert.equal(perf.sunLight.isEnabled(), true, 'возврат в день: солнце включено');
assert.ok(perfDayAgain.intensity > 1.2 && perfDayAgain.intensity < 3.0, 'возврат в день: яркость солнца восстановлена');
assert.ok(perfTile.lightSources.includes(perf.sunLight), 'после возврата дня солнце в источниках меша');
assert.ok(perf.skyMaterial.emissiveColor.r > 0.55 && perf.skyMaterial.emissiveColor.b > 0.85, 'небо вернулось к дневному цвету');
assert.ok(perfLampMat.emissiveColor.r < 0.3, 'днём фонари снова приглушены');
assert.equal(frozenTileMat.isFrozen, true, 'замороженный материал здания остаётся замороженным');

// Циклическое переключение пресетов: после каждой ночи день снова видимый.
for (const dayPreset of ['noon', 'goldenHour', 'brightSunnyDay', 'brightSunnyDay']) {
  perf.applyPreset('night');
  assert.equal(perf.sunLight.isEnabled(), true, `night не выключает солнце перед ${dayPreset}`);
  const back = perf.applyPreset(dayPreset);
  assert.equal(perf.sunLight.isEnabled(), true, `${dayPreset}: солнце включено после ночи`);
  assert.ok(back.intensity > 0.3, `${dayPreset}: интенсивность солнца > 0 после ночи`);
  assert.ok(perf.skyMaterial.emissiveColor.r > 0.3, `${dayPreset}: небо снова дневное после ночи`);
}

// --- 5b. Переключение качества освещения на лету (UI-переключатель) ---
assert.ok(perf.setQuality('high'), 'setQuality(performance -> high)');
assert.equal(perf.quality, 'high');
assert.ok(perf.shadowGenerator, 'high после performance: генератор теней пересоздан');
assert.equal(perf.isCascadedShadows, false);
assert.equal(perf.shadowConfig.numCascades, 3, 'high: 3 каскада');
assert.ok(perf.pipeline, 'high после performance: пост-обработка пересоздана');
assert.ok(perf.environmentProbe || perf.environmentTexture, 'high после performance: IBL пересоздан');
assert.equal(perf.skyFallback, false, 'high после performance: SkyMaterial восстановлен');
assert.equal(perf.config.ssao, true, 'high: SSAO2 включён в конфиге');
assert.equal(perf.pipeline.bloomEnabled, true, 'high: bloom включён');
assert.ok(perf.setQuality('performance'), 'setQuality(high -> performance)');
assert.equal(perf.shadowGenerator, null, 'performance после high: тени убраны');
assert.equal(perf.pipeline, null, 'performance после high: пост-обработка убрана');
assert.equal(perf.environmentProbe, null, 'performance после high: IBL убран');
assert.equal(perf.skyFallback, true, 'performance после high: fallback неба');
perf.applyPreset('noon');
assert.equal(scenePerf.fogEnabled, false, 'performance: туман не включается');
assert.ok(perf.setQuality('high'), 'setQuality(performance -> high) повторно');
perf.applyPreset('noon');
assert.equal(perf.quality, 'high');
assert.ok(perf.shadowGenerator && perf.pipeline, 'high: тени и пост-обработка восстановлены');
assert.equal(scenePerf.fogEnabled, true, 'high: атмосферный туман включён');
perf.dispose();

const scenePerf2 = new Scene(engine);
const dnPerf = new DayNightCycle(scenePerf2, city, { quality: 'performance', preset: 'brightSunnyDay' });
dnPerf.init();
assert.equal(dnPerf.lighting.quality, 'performance', 'DayNightCycle прокидывает quality');
assert.equal(dnPerf.shadowGenerator, null, 'DayNightCycle performance без теней');
assert.equal(dnPerf.lighting.pipeline, null, 'DayNightCycle performance без пост-обработки');
dnPerf.dispose();
console.log('performance: без CSM/IBL/SkyMaterial/пост-обработки/тумана, солнце и фонари работают');

// --- 6. NightGlow: день/ночь, frozen-материалы, интеграция с LightingManager ---
const glowScene = new Scene(engine);
const glowCam = new FreeCamera('glowCam', new Vector3(0, 20, -50), glowScene);
glowScene.activeCamera = glowCam;
const glowMat = new StandardMaterial('glowTestMat', glowScene);
glowMat.emissiveColor = new Color3(1, 1, 1);
glowMat.alpha = 1;
const glowMesh = MeshBuilder.CreateBox('glowTestMesh', { size: 2 }, glowScene);
const nightGlow = new NightGlow(glowScene);
nightGlow.registerMaterial(glowMat, 'streetPool');
nightGlow.registerMesh(glowMesh);
assert.ok(nightGlow.materials.has(glowMat) && nightGlow.meshes.has(glowMesh), 'NightGlow: реестры материалов/мешей');
assert.equal(glowMesh.isEnabled(), false, 'NightGlow: днём по умолчанию меш скрыт');

glowMat.freeze();
nightGlow.setNight(1);
assert.equal(glowMesh.isEnabled(), true, 'NightGlow: ночью меш включён');
assert.equal(glowMat.isFrozen, false, 'NightGlow: frozen-материал разморожен для обновления');
assert.ok(glowMat.emissiveColor.r > 0.99 && glowMat.emissiveColor.g > 0.99, 'NightGlow: ночная эмиссия');
assert.ok(glowMat.alpha > 0.99, 'NightGlow: ночная прозрачность');

nightGlow.setNight(0);
assert.equal(glowMesh.isEnabled(), false, 'NightGlow: днём меш выключен');
assert.equal(glowMat.emissiveColor.r, 0, 'NightGlow: днём эмиссия 0');
assert.equal(glowMat.alpha, 0, 'NightGlow: днём alpha 0');

glowMat.freeze();
nightGlow.setNight(1);
nightGlow.setNight(0);
nightGlow.setNight(1);
assert.equal(glowMesh.isEnabled(), true, 'NightGlow: повторный цикл день→ночь→день→ночь');
assert.ok(glowMat.emissiveColor.r > 0.99, 'NightGlow: эмиссия восстановлена после цикла');

const glowCity = {
  center: Vector3.Zero(),
  tileMeshes: [],
  landmarkMeshes: [],
  nightGlow,
};
const glowManager = new LightingManager(glowScene, {
  city: glowCity, camera: glowCam, quality: 'performance', forceSkyFallback: true,
});
glowManager.init();
glowManager.applyPreset('night');
assert.equal(glowMesh.isEnabled(), true, 'LightingManager: night включает ночное свечение');
glowManager.applyPreset('brightSunnyDay');
assert.equal(glowMesh.isEnabled(), false, 'LightingManager: день выключает ночное свечение');
assert.equal(glowMat.emissiveColor.r, 0, 'LightingManager: днём эмиссия окна/фонаря 0');
for (const preset of ['night', 'noon', 'night', 'goldenHour', 'brightSunnyDay']) {
  glowManager.applyPreset(preset);
}
assert.equal(glowMesh.isEnabled(), false, 'LightingManager: цикл пресетов заканчивается днём');
assert.equal(
  glowScene.lights.filter((l) => l.getClassName() === 'PointLight' || l.getClassName() === 'SpotLight').length,
  0,
  'NightGlow: в сцене нет PointLight/SpotLight'
);
glowManager.dispose();
nightGlow.dispose();

// --- 7. UI-переключатель качества освещения ---
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes('id="quality-presets"'), 'в UI есть панель качества освещения');
for (const q of ['high', 'balanced', 'low', 'performance']) {
  assert.ok(html.includes(`data-quality="${q}"`), `в UI есть кнопка качества ${q}`);
}
assert.ok(html.includes('data-quality="high" class="active"'), 'по умолчанию активен максимум');
const mainSource = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
assert.ok(mainSource.includes("dayNight.setQuality(btn.dataset.quality)"), 'кнопки качества подключены к dayNight.setQuality');

manager.dispose();
engine.dispose();
console.log('OK: освещение прошло headless-проверку');
