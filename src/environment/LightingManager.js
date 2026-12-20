/**
 * Управление фотореалистичным освещением городской сцены Babylon.js 7+.
 * Модуль на JS + JSDoc: небо/IBL, астрономическое солнце, CSM, туман и пост-обработка.
 * Масштаб сцены: 1 единица = 1 метр, ENU (+X восток, +Z север, +Y высота).
 */
import {
  DirectionalLight, HemisphericLight, Light, Color3, Color4, Vector3,
  MeshBuilder, StandardMaterial, ReflectionProbe, CascadedShadowGenerator,
  ShadowGenerator, DefaultRenderingPipeline, SSAO2RenderingPipeline,
  ImageProcessingConfiguration, RenderTargetTexture, Scene,
} from '@babylonjs/core';
import { SkyMaterial } from '@babylonjs/materials';
import { computeSunPosition } from './solarPosition.js';
import { Skybox } from './Skybox.js';
import { StreetLevelLights } from './StreetLevelLights.js';

export const DEFAULT_OMSK_LAT = 54.98;
export const DEFAULT_OMSK_LON = 73.37;

/**
 * Пресеты качества: карта теней, каскады, SSAO, MSAA, размер probe и
 * переключатели тяжёлых частей photoreal-lighting.
 */
export const QUALITY_PRESETS = {
  high: {
    shadowMapSize: 2048, numCascades: 3, ssao: true, msaa: 4, probeSize: 256, bloom: true, filter: 'pcf',
    shadows: true, ibl: true, skyMaterial: true, postProcessing: true, fog: true,
  },
  // Рабочий пресет по умолчанию: без SSAO2/bloom/MSAA и с облегчёнными CSM-тенями.
  balanced: {
    shadowMapSize: 1024, numCascades: 2, ssao: false, msaa: 1, probeSize: 128, bloom: false, filter: 'pcf',
    shadows: true, ibl: true, skyMaterial: true, postProcessing: true, fog: true,
  },
  low: {
    shadowMapSize: 512, numCascades: 2, ssao: false, msaa: 1, probeSize: 128, bloom: false, filter: 'pcf',
    shadows: true, ibl: true, skyMaterial: true, postProcessing: true, fog: true,
  },
  // Временно облегчённое освещение: только солнце + hemi + простой градиент неба.
  // Отключены CSM/тени, ReflectionProbe/IBL, SkyMaterial, пост-обработка и туман.
  performance: {
    shadowMapSize: 0, numCascades: 0, ssao: false, msaa: 1, probeSize: 0, bloom: false, filter: 'none',
    shadows: false, ibl: false, skyMaterial: false, postProcessing: false, fog: false,
  },
};

const RAD = Math.PI / 180;
// Физическая освещённость солнца (люксы) и калиброванный масштаб для ACES-пайплайна Babylon:
// 100 000 лк нельзя подавать напрямую (сцена мгновенно пересвечивается); 1.0 сцены ≈ 43 750 лк.
const SUN_LUX_MAX = 105000;
const SUN_SCENE_MAX = 2.4;
const OMSK_UTC_OFFSET_MS = 6 * 3600000;
// Летняя опорная дата для совместимого timeOfDay 0..1 (Omsk local 0..24).
const REFERENCE_DAY_UTC = Date.UTC(2026, 5, 21, 0, 0, 0) - OMSK_UTC_OFFSET_MS;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Приблизительный перевод температуры K в RGB (Tanner Helland). */
function kelvinToColor(kelvin) {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  }
  if (t >= 66) b = 255;
  else if (t <= 19) b = 0;
  else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return new Color3(
    clamp(r, 0, 255) / 255,
    clamp(g, 0, 255) / 255,
    clamp(b, 0, 255) / 255
  );
}

function colorTempForElevation(el) {
  if (el <= 0) return 9000;
  if (el >= 30) return 6500;
  if (el >= 10) return 4500 + ((el - 10) / 20) * 2000;
  return 2500 + (el / 10) * 2000;
}

function horizonColorForElevation(el) {
  const day = new Color3(0.58, 0.72, 0.92);
  const sunset = new Color3(0.95, 0.55, 0.33);
  const night = new Color3(0.02, 0.03, 0.07);
  if (el >= 15) return day;
  if (el > 0) return Color3.Lerp(sunset, day, smoothstep(0, 15, el));
  if (el > -8) return Color3.Lerp(night, sunset, smoothstep(-8, 0, el));
  return night;
}

/**
 * @typedef {Object} LightingConfig
 * @property {number} [lat]
 * @property {number} [lon]
 * @property {'high'|'balanced'|'low'} [quality]
 * @property {Date|string|number} [initialDate]
 * @property {number} [timeOfDay] 0..1 (0.5 — полдень), по умолчанию 0.65
 * @property {import('@babylonjs/core').Camera|null} [camera]
 * @property {object|null} [city] результат CityBuilder.build()
 * @property {boolean} [forceSkyFallback]
 */

/**
 * @typedef {Object} SunUpdate
 * @property {number} azimuthDeg
 * @property {number} elevationDeg
 * @property {{x:number,y:number,z:number}} vector
 * @property {number} intensity люкс
 * @property {number} colorTemperatureK
 * @property {number} daylight 0..1
 * @property {number} night 0..1
 */

export class LightingManager {
  /**
   * @param {Scene} scene
   * @param {LightingConfig} [options]
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.city = options.city || null;
    this.camera = options.camera || scene.activeCamera || null;
    this.lat = options.lat ?? DEFAULT_OMSK_LAT;
    this.lon = options.lon ?? DEFAULT_OMSK_LON;
    this.quality = options.quality && QUALITY_PRESETS[options.quality] ? options.quality : 'balanced';
    this.config = { ...QUALITY_PRESETS[this.quality] };
    this.forceSkyFallback = Boolean(options.forceSkyFallback);
    this.initialDate = options.initialDate ?? null;
    this.initialPreset = options.preset ?? null;
    this.preset = null;
    this.timeOfDay = options.timeOfDay ?? 0.65;
    this.date = this.initialDate ? new Date(this.initialDate) : new Date(REFERENCE_DAY_UTC);

    this.sunLight = null;
    this.hemiLight = null;
    this.shadowGenerator = null;
    this.skyMesh = null;
    this.skyMaterial = null;
    this.skyFallback = false;
    this.skybox = null;
    this.environmentProbe = null;
    this.environmentTexture = null;
    this.pipeline = null;
    this.ssaoPipeline = null;
    this.lastSun = null;
    this._cameraObserver = null;
    this.isCascadedShadows = false;
    this.shadowConfig = null;
    this.ssaoConfig = { radius: 2.0, totalStrength: 0.85, base: 0.1, samples: 16, maxZ: 450 };
    this.streetLevelLights = null;
  }

  /**
   * Инициализирует свет, небо, IBL, CSM, туман и пост-обработку.
   * Вызывать до первого рендера/заморозки материалов.
   */
  init() {
    const scene = this.scene;
    if (!this.camera) this.camera = scene.activeCamera || null;

    this.sunLight = new DirectionalLight('sun', new Vector3(0, -1, 0), scene);
    this.sunLight.intensityMode = Light.INTENSITYMODE_ILLUMINANCE;
    this.sunLight.intensity = 0;

    this.hemiLight = scene.lights.find((l) => l instanceof HemisphericLight)
      || new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    this.hemiLight.intensityMode = Light.INTENSITYMODE_ILLUMINANCE;
    this.hemiLight.diffuse = new Color3(0.55, 0.7, 0.95);
    this.hemiLight.groundColor = new Color3(0.18, 0.2, 0.24);

    this._initSky();
    this._initEnvironmentProbe();
    this._initShadowGenerator();
    this._initFog();
    this._initPostProcessing();

    // Ограниченные PointLight (≤10) для уличного ракурса: создаём до первой
    // заморозки материалов, чтобы шейдеры сразу знали их число.
    if (this.camera && this.city?.streetLights?.lamps?.length) {
      try {
        this.streetLevelLights = new StreetLevelLights(this.scene, this.city, {
          camera: this.camera,
        });
      } catch (err) {
        console.warn('LightingManager: точечные фонари уличного ракурса недоступны', err);
        this.streetLevelLights = null;
      }
    }

    if (this.initialDate) this.setDate(this.initialDate);
    else if (this.initialPreset) this.applyPreset(this.initialPreset);
    else this.setTimeOfDay(this.timeOfDay);
    return this;
  }

  _initSky() {
    const scene = this.scene;
    if (!this.forceSkyFallback && this.config.skyMaterial !== false) {
      try {
        const mesh = MeshBuilder.CreateSphere('lighting_sky', { diameter: 18000, segments: 32 }, scene);
        mesh.infiniteDistance = true;
        mesh.isPickable = false;
        mesh.receiveShadows = false;
        const mat = new SkyMaterial('lighting_skyMat', scene);
        mat.backFaceCulling = false;
        mat.fogEnabled = false;
        mat.luminance = 1;
        mat.turbidity = 10;
        mat.rayleigh = 3;
        mat.mieCoefficient = 0.005;
        mat.mieDirectionalG = 0.8;
        mat.useSunPosition = true;
        mat.sunPosition = new Vector3(0, 1, 0);
        mat.dithering = true;
        mesh.material = mat;
        this.skyMesh = mesh;
        this.skyMaterial = mat;
        this.skyFallback = false;
        return;
      } catch (err) {
        console.warn('LightingManager: SkyMaterial недоступен, fallback на градиент', err);
      }
    }
    this.skybox = new Skybox(scene);
    const mesh = this.skybox.create(horizonColorForElevation(30));
    mesh.name = 'lighting_sky_fallback';
    this.skyMesh = mesh;
    this.skyMaterial = this.skybox.material;
    this.skyFallback = true;
  }

  _initEnvironmentProbe() {
    if (this.config.ibl === false || !(this.config.probeSize > 0)) {
      this.environmentProbe = null;
      this.environmentTexture = null;
      this.scene.environmentTexture = null;
      this.scene.environmentIntensity = 0;
      return;
    }
    try {
      const probe = new ReflectionProbe('lighting_skyProbe', this.config.probeSize, this.scene, false);
      probe.renderList = [this.skyMesh];
      probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      this.environmentProbe = probe;
      this.environmentTexture = probe.cubeTexture;
      this.scene.environmentTexture = probe.cubeTexture;
      this.scene.environmentIntensity = 1.0;
    } catch (err) {
      console.warn('LightingManager: ReflectionProbe недоступен', err);
      this.environmentProbe = null;
      this.environmentTexture = null;
    }
  }

  _initShadowGenerator() {
    if (this.config.shadows === false || !(this.config.shadowMapSize > 0)) {
      this.shadowGenerator = null;
      this.isCascadedShadows = false;
      this.shadowConfig = {
        numCascades: 0,
        lambda: 0,
        shadowMaxZ: 0,
        stabilizeCascades: false,
        filter: 'none',
        mapSize: 0,
        disabled: true,
      };
      return;
    }
    const mapSize = this.config.shadowMapSize;
    const canCascade = CascadedShadowGenerator.IsSupported;
    this.shadowConfig = {
      numCascades: this.config.numCascades,
      lambda: 0.85,
      shadowMaxZ: 5000,
      stabilizeCascades: true,
      filter: 'pcf',
      mapSize,
    };
    let generator;
    if (canCascade) {
      generator = new CascadedShadowGenerator(mapSize, this.sunLight, true, this.camera);
      generator.numCascades = this.shadowConfig.numCascades;
      generator.lambda = this.shadowConfig.lambda;
      generator.shadowMaxZ = this.shadowConfig.shadowMaxZ;
      generator.stabilizeCascades = this.shadowConfig.stabilizeCascades;
    } else {
      // Fallback для NullEngine/платформ без CSM (в браузере WebGL2 используется CSM).
      generator = new ShadowGenerator(mapSize, this.sunLight);
      try { generator.usePercentageCloserFiltering = true; } catch { /* ignore */ }
    }
    this.isCascadedShadows = canCascade;
    try {
      if (ShadowGenerator.FILTER_PCF !== undefined) generator.filter = ShadowGenerator.FILTER_PCF;
    } catch { /* опционально для разных сборок Babylon */ }
    try {
      generator.bias = 0.001;
      generator.normalBias = 0.02;
    } catch { /* bias может отсутствовать в некоторых версиях */ }

    const casters = [
      ...(this.city?.tileMeshes || []),
      ...(this.city?.landmarkMeshes || []),
    ];
    for (const mesh of casters) {
      if (!mesh) continue;
      generator.addShadowCaster(mesh);
      mesh.receiveShadows = true;
    }
    for (const mesh of this.scene.meshes) {
      if (mesh !== this.skyMesh) mesh.receiveShadows = true;
    }
    const shadowMap = generator.getShadowMap();
    if (shadowMap) shadowMap.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    if (this.camera?.onViewMatrixChangedObservable) {
      this._cameraObserver = this.camera.onViewMatrixChangedObservable.add(() => {
        shadowMap?.resetRefreshCounter?.();
      });
    }
    this.shadowGenerator = generator;
  }

  _initFog() {
    const scene = this.scene;
    if (this.config.fog === false) {
      scene.fogEnabled = false;
      scene.fogMode = Scene.FOGMODE_NONE;
      scene.fogDensity = 0;
      return;
    }
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.00016;
    scene.fogColor = new Color3(0.58, 0.72, 0.92);
    if (scene.fogEnabled === false) scene.fogEnabled = true;
  }

  _initPostProcessing() {
    const scene = this.scene;
    const engine = scene.getEngine();
    if (this.config.postProcessing === false) {
      this.pipeline = null;
      this.ssaoPipeline = null;
      return;
    }
    try {
      const pipeline = new DefaultRenderingPipeline(
        'lighting-default', true, scene, this.camera ? [this.camera] : undefined
      );
      pipeline.imageProcessingEnabled = true;
      pipeline.imageProcessing.toneMappingEnabled = true;
      pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
      pipeline.imageProcessing.exposure = 1.0;
      pipeline.imageProcessing.contrast = 1.03;
      pipeline.imageProcessing.ditheringEnabled = true;
      try {
        pipeline.imageProcessing.vignetteEnabled = true;
        pipeline.imageProcessing.vignetteWeight = 0.2;
        pipeline.imageProcessing.vignetteStretch = 1.2;
        pipeline.imageProcessing.vignetteColor = new Color4(0, 0, 0, 1);
      } catch { /* vignette может отсутствовать */ }
      pipeline.bloomEnabled = this.config.bloom;
      pipeline.bloomThreshold = 0.9;
      pipeline.bloomWeight = 0.12;
      pipeline.bloomScale = 0.5;
      pipeline.fxaaEnabled = true;
      const caps = engine?.getCaps?.();
      if ((caps?.maxMSAASamples ?? 1) >= 2) {
        pipeline.samples = Math.min(this.config.msaa, caps.maxMSAASamples);
      }
      this.pipeline = pipeline;
    } catch (err) {
      console.warn('LightingManager: DefaultRenderingPipeline недоступен', err);
      this.pipeline = null;
    }

    if (this.config.ssao && this.camera) {
      try {
        const ssao = new SSAO2RenderingPipeline(
          'lighting-ssao2', scene, { ssaoRatio: 0.5, blurRatio: 1.0 }, [this.camera], true
        );
        ssao.radius = this.ssaoConfig.radius;
        ssao.totalStrength = this.ssaoConfig.totalStrength;
        ssao.base = this.ssaoConfig.base;
        ssao.samples = this.ssaoConfig.samples;
        ssao.maxZ = this.ssaoConfig.maxZ;
        this.ssaoPipeline = ssao;
      } catch (err) {
        console.warn('LightingManager: SSAO2 недоступен', err);
        this.ssaoPipeline = null;
      }
    }
  }

  /**
   * Пересчитывает и применяет положение солнца и все зависимые параметры.
   * @param {Date|string|number} date
   * @param {number} [lat]
   * @param {number} [lon]
   * @returns {SunUpdate}
   */
  updateSunPosition(date, lat = this.lat, lon = this.lon) {
    const d = date instanceof Date ? date : new Date(date);
    const sun = computeSunPosition(d, lat, lon);
    this.date = d;
    this.lat = lat;
    this.lon = lon;
    this.lastSun = sun;

    const el = sun.elevationDeg;
    const sinEl = Math.sin(el * RAD);
    const vec = new Vector3(sun.vector.x, sun.vector.y, sun.vector.z);
    const center = this.city?.center || Vector3.Zero();

    const illuminanceLux = el > 0 ? Math.max(0, SUN_LUX_MAX * sinEl) : 0;
    const intensity = el > 0 ? Math.max(0, SUN_SCENE_MAX * sinEl) : 0;
    const tempK = colorTempForElevation(el);
    const sunColor = kelvinToColor(tempK);
    const daylight = smoothstep(-6, 10, el);
    const night = 1 - smoothstep(-4, 4, el);
    const horizon = horizonColorForElevation(el);

    if (this.sunLight) {
      this.sunLight.direction.copyFrom(vec.scale(-1));
      this.sunLight.position.copyFrom(center.add(vec.scale(6000)));
      this.sunLight.diffuse.copyFrom(sunColor);
      this.sunLight.specular.copyFrom(sunColor);
      this.sunLight.intensity = intensity;
      // Источник не отключаем: смена набора источников меняет defines шейдеров,
      // а замороженные материалы не пересобираются и ломаются при возврате дня.
      if (!this.sunLight.isEnabled()) this.sunLight.setEnabled(true);
    }

    if (this.hemiLight) {
      this.hemiLight.intensity = 0.02 + 0.18 * smoothstep(-6, 12, el);
      const dayAmbient = new Color3(0.55, 0.7, 0.95);
      const nightAmbient = new Color3(0.15, 0.2, 0.38);
      Color3.LerpToRef(nightAmbient, dayAmbient, daylight, this.hemiLight.diffuse);
    }

    if (this.skyMaterial) {
      this._ensureDynamicMaterial(this.skyMaterial);
      if (this.skyFallback) {
        this.skyMaterial.emissiveColor.copyFrom(horizon);
      } else {
        this.skyMaterial.sunPosition = vec;
        this.skyMaterial.useSunPosition = true;
        this.skyMaterial.luminance = 0.05 + 0.95 * smoothstep(-8, 6, el);
        this.skyMaterial.turbidity = 10;
        this.skyMaterial.rayleigh = 3;
        this.skyMaterial.mieCoefficient = 0.005;
        this.skyMaterial.mieDirectionalG = 0.8;
      }
    }

    this.scene.clearColor = new Color4(horizon.r, horizon.g, horizon.b, 1);
    if (this.config.ibl !== false && this.environmentTexture) {
      this.scene.environmentIntensity = 0.05 + 0.55 * daylight;
    } else {
      this.scene.environmentIntensity = 0;
    }
    if (this.config.fog !== false) {
      this.scene.fogMode = Scene.FOGMODE_EXP2;
      this.scene.fogEnabled = true;
      this.scene.fogColor.copyFrom(horizon);
      this.scene.fogDensity = 0.00014 + 0.00004 * (1 - daylight);
    } else {
      this.scene.fogEnabled = false;
      this.scene.fogMode = Scene.FOGMODE_NONE;
      this.scene.fogDensity = 0;
    }

    this._setLamps(night);
    this._setNightGlow(night);
    this._setStreetPointLights(night);

    this.environmentProbe?.cubeTexture?.resetRefreshCounter?.();
    this.environmentProbe?.resetRefreshCounter?.();
    this.shadowGenerator?.getShadowMap()?.resetRefreshCounter?.();

    return {
      ...sun,
      intensity,
      illuminanceLux,
      colorTemperatureK: tempK,
      daylight,
      night,
    };
  }

  /** Установить точную дату/время (JS Date, UTC-момент). */
  setDate(date) {
    this.initialDate = date;
    return this.updateSunPosition(date, this.lat, this.lon);
  }

  /**
   * Совместимое время суток 0..1 (0.5 — полдень Omsk local, 0.65 — день).
   * @param {number} t
   */
  setTimeOfDay(t) {
    this.timeOfDay = clamp(Number(t) || 0, 0, 1);
    const date = new Date(REFERENCE_DAY_UTC + this.timeOfDay * 24 * 3600000);
    return this.updateSunPosition(date, this.lat, this.lon);
  }

  /**
   * Пресеты для примеров/демонстрации.
   * @param {'noon'|'goldenHour'|'night'|'brightSunnyDay'} preset
   */
  applyPreset(preset) {
    if (preset === 'brightSunnyDay') {
      this.timeOfDay = 13 / 24;
      this.preset = 'brightSunnyDay';
      const result = this.updateSunPosition(new Date(Date.UTC(2026, 5, 21, 7, 10, 0)), this.lat, this.lon);
      // Яркий солнечный день: усиливаем солнце и чистим небо, полностью убираем туман.
      if (this.sunLight) this.sunLight.intensity = result.intensity * 1.2;
      this.scene.environmentIntensity = (this.config.ibl !== false && this.environmentTexture) ? 0.65 : 0;
      if (this.skyMaterial) {
        this._ensureDynamicMaterial(this.skyMaterial);
        if (!this.skyFallback) {
          this.skyMaterial.turbidity = 4;
          this.skyMaterial.rayleigh = 2.2;
          this.skyMaterial.mieCoefficient = 0.002;
          this.skyMaterial.luminance = 1;
        } else {
          this.skyMaterial.emissiveColor = new Color3(0.62, 0.78, 0.96);
        }
      }
      this.scene.fogEnabled = false;
      this.scene.fogMode = Scene.FOGMODE_NONE;
      this.scene.fogDensity = 0;
      return {
        ...result,
        intensity: this.sunLight?.intensity ?? result.intensity,
        preset: 'brightSunnyDay',
        fog: false,
      };
    }
    if (preset === 'noon') {
      this.timeOfDay = 13 / 24;
      this.preset = 'noon';
      return this.updateSunPosition(new Date(Date.UTC(2026, 5, 21, 7, 10, 0)), this.lat, this.lon);
    }
    if (preset === 'goldenHour') {
      this.timeOfDay = 20.5 / 24;
      this.preset = 'goldenHour';
      return this.updateSunPosition(new Date(Date.UTC(2026, 5, 21, 14, 30, 0)), this.lat, this.lon);
    }
    if (preset === 'night') {
      this.timeOfDay = 1 / 24;
      this.preset = 'night';
      return this.updateSunPosition(new Date(Date.UTC(2026, 5, 20, 19, 0, 0)), this.lat, this.lon);
    }
    throw new Error(`Неизвестный пресет освещения: ${preset}`);
  }

  _disposeQualityEffects() {
    if (this._cameraObserver) {
      this.camera?.onViewMatrixChangedObservable?.remove(this._cameraObserver);
      this._cameraObserver = null;
    }
    this.ssaoPipeline?.dispose?.();
    this.ssaoPipeline = null;
    this.pipeline?.dispose?.();
    this.pipeline = null;
    if (this.scene.environmentTexture === this.environmentTexture) {
      this.scene.environmentTexture = null;
    }
    this.environmentProbe?.dispose?.();
    this.environmentProbe = null;
    this.environmentTexture = null;
    this.scene.environmentIntensity = 0;
    this.shadowGenerator?.dispose?.();
    this.shadowGenerator = null;
    this.isCascadedShadows = false;
    if (this.skyMesh) {
      this.skyMesh.dispose();
      this.skyMesh = null;
    }
    if (this.skyMaterial) {
      this.skyMaterial.dispose?.();
      this.skyMaterial = null;
    }
    this.skybox = null;
    this.skyFallback = false;
  }

  /**
   * Изменить пресет качества на лету: пересоздаёт только эффекты освещения
   * (небо, IBL, CSM, пост-обработку, туман), геометрия города не трогается.
   * Работает в обе стороны, включая performance → high.
   */
  setQuality(quality) {
    if (!QUALITY_PRESETS[quality]) return false;
    this.quality = quality;
    this.config = { ...QUALITY_PRESETS[quality] };
    if (!this.sunLight) return true;

    // Замороженные материалы не пересобирают шейдеры при смене числа каскадов
    // или набора эффектов — размораживаем и замораживаем обратно после кадра.
    const refreeze = [];
    for (const mat of this.scene.materials || []) {
      if (mat && mat.isFrozen && typeof mat.unfreeze === 'function') {
        mat.unfreeze();
        refreeze.push(mat);
      }
    }

    this._disposeQualityEffects();
    this._initSky();
    this._initEnvironmentProbe();
    this._initShadowGenerator();
    this._initFog();
    this._initPostProcessing();

    if (this.preset) this.applyPreset(this.preset);
    else this.updateSunPosition(this.date, this.lat, this.lon);

    if (refreeze.length && this.scene.onAfterRenderObservable) {
      this.scene.onAfterRenderObservable.addOnce(() => {
        for (const mat of refreeze) {
          if (mat && !mat.isDisposed?.()) {
            try { mat.freeze(); } catch { /* ignore */ }
          }
        }
      });
    }
    return true;
  }

  /**
   * Динамически меняемые материалы (небо, фонари) нельзя держать замороженными:
   * frozen-материал с UBO пропускает обновление цветов при bindForSubMesh.
   */
  _ensureDynamicMaterial(material) {
    if (!material) return;
    if (material.isFrozen && typeof material.unfreeze === 'function') {
      material.unfreeze();
    }
  }

  /** Ночное свечение фонарей/окон без динамических источников света. */
  _setNightGlow(k) {
    if (this.city?.nightGlow && typeof this.city.nightGlow.setNight === 'function') {
      this.city.nightGlow.setNight(k);
    }
  }

  /** Ограниченный набор PointLight (≤10) только для уличного ракурса ночью. */
  _setStreetPointLights(k) {
    this.streetLevelLights?.setNight?.(k);
  }

  /** Эмиссия фонарей: 0 днём, 1 ночью. */
  _setLamps(k) {
    const lampMat = this.scene.getMaterialByName('mat_lamp');
    if (lampMat) {
      this._ensureDynamicMaterial(lampMat);
      lampMat.emissiveColor = new Color3(0.2 + 0.8 * k, 0.2 + 0.65 * k, 0.18 + 0.32 * k);
    }
  }

  dispose() {
    if (this._cameraObserver) {
      this.camera?.onViewMatrixChangedObservable?.remove(this._cameraObserver);
      this._cameraObserver = null;
    }
    this.streetLevelLights?.dispose?.();
    this.streetLevelLights = null;
    this.ssaoPipeline?.dispose?.();
    this.pipeline?.dispose?.();
    this.environmentProbe?.dispose?.();
    if (this.scene.environmentTexture === this.environmentTexture) {
      this.scene.environmentTexture = null;
    }
    if (this.skyMesh) this.skyMesh.dispose();
    if (this.skyMaterial) this.skyMaterial.dispose();
    this.skybox = null;
    this.shadowGenerator?.dispose?.();
    this.sunLight?.dispose?.();
    this.hemiLight?.dispose?.();
    this.ssaoPipeline = null;
    this.pipeline = null;
    this.environmentProbe = null;
    this.environmentTexture = null;
    this.skyMesh = null;
    this.skyMaterial = null;
    this.shadowGenerator = null;
    this.sunLight = null;
    this.hemiLight = null;
  }
}
