/**
 * Общие материалы геометрических деталей серийных фасадов (6–8 цветов, без новых текстур).
 */
import {
  PBRMaterial, StandardMaterial, Color3, RawTexture, Texture, Constants, Material, MaterialPluginBase,
} from '@babylonjs/core';

export const DETAIL_MATERIAL_DEFS = {
  concreteLight: { color: '#cdcec8', roughness: 0.86, metallic: 0.0 },
  concreteDark: { color: '#5c5f61', roughness: 0.88, metallic: 0.0 },
  metalDark: { color: '#454a4f', roughness: 0.5, metallic: 0.6 },
  accentLight: { color: '#e4e1d6', roughness: 0.72, metallic: 0.0 },
  accentBlue: { color: '#9db5cb', roughness: 0.7, metallic: 0.0 },
  accentGreen: { color: '#7f9c7e', roughness: 0.72, metallic: 0.0 },
  accentRed: { color: '#a86258', roughness: 0.72, metallic: 0.0 },
  roofEquip: { color: '#8b8d8b', roughness: 0.82, metallic: 0.0 },
  windowFrame: { color: '#e8e5dc', roughness: 0.62, metallic: 0.05, frameAtlas: true },
  frameSolid: { color: '#e8e5dc', roughness: 0.62, metallic: 0.05 },
  interiorWall: { color: '#d9d3c7', roughness: 0.92, metallic: 0.0 },
  interiorFloor: { color: '#77716a', roughness: 0.94, metallic: 0.0 },
  doorDark: { color: '#4d3f35', roughness: 0.72, metallic: 0.05 },
  shopSign: { color: '#25426e', roughness: 0.6, metallic: 0.1 },
  glass: {
    color: '#a9c7dc', roughness: 0.06, metallic: 0.0,
    transparent: true, alpha: 0.36,
  },
  windowGlow: {
    color: '#ffd9a0', roughness: 1.0, metallic: 0.0,
    windowAtlas: true, dynamic: true,
  },
};

const CACHE = new WeakMap();
const ATLAS_CACHE = new WeakMap();
const WINDOW_GLOW_ATLAS_CACHE = new WeakMap();

export const WINDOW_GLOW_ATLAS_COLS = 8;
export const WINDOW_GLOW_ATLAS_ROWS = 4;
export const WINDOW_GLOW_ATLAS_CELLS = WINDOW_GLOW_ATLAS_COLS * WINDOW_GLOW_ATLAS_ROWS;

/** Уровни яркости окна (разброс 0.5–1.4). */
export const WINDOW_GLOW_BRIGHTNESS = [0.5, 0.85, 1.1, 1.4];

/** Палитра реальных источников: 2700K, 4000K, 6000K, ТВ, подъезд. */
export const WINDOW_GLOW_PALETTE = [
  { id: 'warm', color: [255, 173, 89], gain: 1.0 },       // тёплый ламповый / LED 2700K
  { id: 'neutral', color: [255, 230, 199], gain: 1.0 },   // нейтральный белый 4000K
  { id: 'cool', color: [204, 230, 255], gain: 1.0 },      // холодный белый 6000K
  { id: 'tv', color: [115, 166, 255], gain: 0.35 },       // синеватый свет экрана ТВ
  { id: 'stair', color: [217, 224, 191], gain: 0.40 },    // тусклый подъездный свет
];

/**
 * Генеративный атлас светящихся окон (8×4 ячеек 32×32, RGBA):
 * колонки — палитра источников, строки — уровни яркости; в каждой ячейке
 * вертикальный градиент (тёмный подоконник/низ, карниз/верх, пик выше центра).
 */
function buildWindowGlowAtlasData() {
  const cell = 32;
  const cols = WINDOW_GLOW_ATLAS_COLS;
  const rows = WINDOW_GLOW_ATLAS_ROWS;
  const width = cols * cell;
  const height = rows * cell;
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  for (let col = 0; col < WINDOW_GLOW_PALETTE.length; col++) {
    const base = WINDOW_GLOW_PALETTE[col];
    for (let row = 0; row < rows; row++) {
      const level = WINDOW_GLOW_BRIGHTNESS[row];
      for (let y = 0; y < cell; y++) {
        const height01 = (y + 0.5) / cell; // 0 — низ окна, 1 — верх
        let grad;
        if (height01 < 0.30) grad = 0.42 + 0.46 * (height01 / 0.30);
        else if (height01 > 0.90) grad = 0.65 + 0.23 * ((1 - height01) / 0.10);
        else grad = 0.88 + 0.12 * Math.sin(Math.PI * ((height01 - 0.30) / 0.60));
        for (let x = 0; x < cell; x++) {
          const px = col * cell + x;
          const py = row * cell + y;
          const i = (py * width + px) * 4;
          // лёгкая горизонтальная неоднородность (мебель/шторы), без пёстрой «гирлянды»
          const u = (x + 0.5) / cell;
          const side = 0.9 + 0.1 * Math.sin(Math.PI * u);
          const k = base.gain * level * grad * side;
          data[i] = Math.min(255, Math.round(base.color[0] * k));
          data[i + 1] = Math.min(255, Math.round(base.color[1] * k));
          data[i + 2] = Math.min(255, Math.round(base.color[2] * k));
        }
      }
    }
  }
  return { data, width, height };
}

function getWindowGlowAtlas(scene) {
  if (WINDOW_GLOW_ATLAS_CACHE.has(scene)) return WINDOW_GLOW_ATLAS_CACHE.get(scene);
  let tex = null;
  try {
    const { data, width, height } = buildWindowGlowAtlasData();
    tex = RawTexture.CreateRGBATexture(
      data, width, height, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE
    );
    tex.name = 'series_window_glow_atlas';
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    try { tex.gammaSpace = true; } catch { /* ignore */ }
  } catch {
    tex = null;
  }
  WINDOW_GLOW_ATLAS_CACHE.set(scene, tex);
  return tex;
}

export const FRAME_ATLAS_COLS = 2;
export const FRAME_ATLAS_ROWS = 4;
export const FRAME_ATLAS_CELLS = FRAME_ATLAS_COLS * FRAME_ATLAS_ROWS;

/**
 * Генеративный alpha-атлас оконных рам/переплётов (2×4 ячейки 128×128):
 * 0 — 2×2, 1 — 3×1, 2 — 3×2, 3 — балконная дверь+окно,
 * 4 — 2×1 (узкая левая створка + широкая, окна 111-90),
 * 5 — 1×2 (два коротких лестничных окна друг над другом, широкая перемычка),
 * 6 — 1×1 (одиночное короткое лестничное окно 111-90; пара ставится рядом).
 * Рисуется в RGBA-буфер без внешних файлов; альфа-тест оставляет только планки.
 */
function buildFrameAtlasData() {
  const cell = 128;
  const cols = FRAME_ATLAS_COLS;
  const rowsCount = FRAME_ATLAS_ROWS;
  const width = cell * cols;
  const height = cell * rowsCount;
  const data = new Uint8Array(width * height * 4);
  const put = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  };
  const fillRect = (ox, oy, x0, y0, x1, y1, col, a = 255) => {
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
      for (let x = Math.floor(x0); x < Math.ceil(x1); x++) put(ox + x, oy + y, col[0], col[1], col[2], a);
    }
  };
  const col = [232, 229, 220];
  const shade = [196, 193, 184];
  const cells = [
    { cols: 2, rows: 2 },
    { cols: 3, rows: 1 },
    { cols: 3, rows: 2 },
    { cols: 2, rows: 1, doorSplit: 0.36, transom: 0.74 },
    { cols: 2, rows: 1, split: 0.38 },
    { cols: 1, rows: 2, mullion: 0.14 },
    { cols: 1, rows: 1 },
  ];
  const border = 8;
  cells.forEach((cfg, idx) => {
    const ox = (idx % cols) * cell, oy = Math.floor(idx / cols) * cell;
    // внешняя рамка
    fillRect(ox, oy, 0, 0, cell, border, col);
    fillRect(ox, oy, 0, cell - border, cell, cell, col);
    fillRect(ox, oy, 0, 0, border, cell, col);
    fillRect(ox, oy, cell - border, 0, cell, cell, col);
    // лёгкая тень по внутреннему краю
    fillRect(ox, oy, border, border, cell - border, border + 2, shade);
    if (cfg.doorSplit) {
      const x = Math.round(cell * cfg.doorSplit);
      fillRect(ox, oy, x - 3, border, x + 3, cell - border, col);
      const y = Math.round(cell * cfg.transom);
      fillRect(ox, oy, x + 3, y - 3, cell - border, y + 3, col);
      fillRect(ox, oy, border, Math.round(cell * 0.22), x - 3, Math.round(cell * 0.22) + 5, col);
    } else {
      for (let c = 1; c < cfg.cols; c++) {
        const frac = cfg.cols === 2 && cfg.split ? cfg.split : c / cfg.cols;
        const x = Math.round(cell * frac);
        const halfBar = cfg.mullion ? Math.round(cell * cfg.mullion / 2) : 3;
        fillRect(ox, oy, x - halfBar, border, x + halfBar, cell - border, col);
      }
      for (let r = 1; r < cfg.rows; r++) {
        const y = Math.round(cell * r / cfg.rows);
        const halfBar = cfg.mullion ? Math.round(cell * cfg.mullion / 2) : 3;
        fillRect(ox, oy, border, y - halfBar, cell - border, y + halfBar, col);
      }
    }
  });
  return { data, width, height };
}

function getFrameAtlas(scene) {
  if (ATLAS_CACHE.has(scene)) return ATLAS_CACHE.get(scene);
  let tex = null;
  try {
    const { data, width, height } = buildFrameAtlasData();
    tex = RawTexture.CreateRGBATexture(data, width, height, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    tex.hasAlpha = true;
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    try { tex.gammaSpace = true; } catch { /* ignore */ }
  } catch {
    tex = null;
  }
  ATLAS_CACHE.set(scene, tex);
  return tex;
}

const WINDOW_FLICKER_CONTROLLERS = new WeakMap();

export function getWindowFlickerController(scene) {
  let c = WINDOW_FLICKER_CONTROLLERS.get(scene);
  if (!c) {
    c = { time: 0 };
    scene.onBeforeRenderObservable.add(() => {
      const delta = scene.getEngine?.()?.getDeltaTime?.() ?? 16.67;
      c.time += Math.min(250, Math.max(0, Number(delta) || 0)) / 1000;
    });
    WINDOW_FLICKER_CONTROLLERS.set(scene, c);
  }
  return c;
}

export function advanceWindowFlicker(scene, seconds) {
  const c = getWindowFlickerController(scene);
  c.time += Math.max(0, Number(seconds) || 0);
  return c.time;
}

/**
 * Shader-плагин динамического включения/выключения света в окнах.
 * windowMeta = (фаза 0..1, период сек, доля включения, seed):
 * у каждого окна свой цикл, плавное включение/выключение и лёгкое «дыхание».
 */
class WindowFlickerPlugin extends MaterialPluginBase {
  constructor(material, controller) {
    super(material, 'WindowFlicker', 200, { WINDOW_FLICKER: true });
    this.controller = controller;
    this._enable(true);
  }

  getClassName() {
    return 'WindowFlickerPlugin';
  }

  prepareDefines(defines) {
    defines.WINDOW_FLICKER = true;
  }

  getAttributes(attributes) {
    attributes.push('windowMeta');
  }

  getUniforms() {
    return {
      ubo: [{ name: 'uWindowTime', size: 1, type: 'float' }],
      fragment: `#ifdef WINDOW_FLICKER
uniform float uWindowTime;
#endif`,
    };
  }

  bindForSubMesh(uniformBuffer) {
    uniformBuffer.updateFloat('uWindowTime', this.controller.time);
  }

  getCustomCode(shaderType) {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: `#ifdef WINDOW_FLICKER
attribute vec4 windowMeta;
varying vec4 vWindowMeta;
#endif`,
        CUSTOM_VERTEX_MAIN_END: `#ifdef WINDOW_FLICKER
vWindowMeta = windowMeta;
#endif`,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef WINDOW_FLICKER
varying vec4 vWindowMeta;
float windowGlowFlicker(vec4 meta, float t) {
  float phase = meta.x;
  float period = max(4.0, meta.y);
  float duty = clamp(meta.z, 0.05, 0.95);
  float cycle = fract(t / period + phase);
  float edge = 0.025;
  float on = smoothstep(0.0, edge, cycle) * (1.0 - smoothstep(duty, duty + edge, cycle));
  float breathe = 0.995 + 0.005 * sin(t * (0.7 + meta.w * 1.3) + phase * 31.0);
  return on * breathe;
}
#endif`,
      CUSTOM_FRAGMENT_BEFORE_FOG: `#ifdef WINDOW_FLICKER
color.rgb *= windowGlowFlicker(vWindowMeta, uWindowTime);
#endif`,
    };
  }
}

export function getDetailMaterialKeys() {
  return Object.keys(DETAIL_MATERIAL_DEFS);
}

/**
 * Возвращает (и кэширует на сцене) общий PBR-материал класса детали.
 */
export function getDetailMaterial(scene, classKey) {
  const def = DETAIL_MATERIAL_DEFS[classKey] || DETAIL_MATERIAL_DEFS.concreteLight;
  let sceneCache = CACHE.get(scene);
  if (!sceneCache) {
    sceneCache = new Map();
    CACHE.set(scene, sceneCache);
  }
  const key = classKey in DETAIL_MATERIAL_DEFS ? classKey : 'concreteLight';
  if (sceneCache.has(key)) return sceneCache.get(key);

  if (def.windowAtlas) {
    const mat = new StandardMaterial(`series_detail_${key}`, scene);
    // Текстура-атлас умножается на emissiveColor (ночную яркость), иначе
    // StandardMaterial складывает белый emissiveColor с текстурой в белый квадрат.
    mat.diffuseColor = new Color3(1, 1, 1);
    mat.specularColor = new Color3(0, 0, 0);
    mat.ambientColor = new Color3(0, 0, 0);
    mat.emissiveColor = new Color3(1, 1, 1);
    const atlas = getWindowGlowAtlas(scene);
    if (atlas) mat.diffuseTexture = atlas;
    mat.disableLighting = true;
    mat.alpha = 1;
    mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    mat.alphaMode = Constants.ALPHA_ADD;
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    mat.useLogarithmicDepth = true;
    // dynamic: материал меняет эмиссию в ночном режиме, поэтому не замораживается.
    const controller = getWindowFlickerController(scene);
    const flickerPlugin = new WindowFlickerPlugin(mat, controller);
    mat.metadata = {
      ...(mat.metadata || {}),
      windowFlicker: flickerPlugin,
      windowFlickerController: controller,
    };
    sceneCache.set(key, mat);
    return mat;
  }

  const mat = new PBRMaterial(`series_detail_${key}`, scene);
  mat.albedoColor = Color3.FromHexString(def.color);
  mat.roughness = def.roughness;
  mat.metallic = def.metallic;
  mat.backFaceCulling = false;
  mat.twoSidedLighting = true;
  mat.useLogarithmicDepth = true;
  if (def.frameAtlas) {
    const atlas = getFrameAtlas(scene);
    if (atlas) {
      mat.albedoTexture = atlas;
      mat.albedoColor = new Color3(1, 1, 1);
      mat.useAlphaFromAlbedoTexture = true;
      // В PBRMaterial альфа из albedo включается внутренним флагом.
      mat._useAlphaFromAlbedoTexture = true;
      mat.alphaCutOff = 0.35;
    }
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
    mat.alpha = 1;
  } else if (def.transparent) {
    mat.alpha = def.alpha;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    mat.needDepthPrePass = false;
    mat.separateCullingPass = true;
  } else {
    mat.alpha = 1;
  }
  if (!def.dynamic) mat.freeze();
  sceneCache.set(key, mat);
  return mat;
}
