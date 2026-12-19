/**
 * Общие материалы геометрических деталей серийных фасадов (6–8 цветов, без новых текстур).
 */
import { PBRMaterial, Color3, RawTexture, Texture } from '@babylonjs/core';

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
  glass: {
    color: '#a9c7dc', roughness: 0.06, metallic: 0.0,
    transparent: true, alpha: 0.36,
  },
};

const CACHE = new WeakMap();
const ATLAS_CACHE = new WeakMap();

/**
 * Генеративный alpha-атлас оконных рам/переплётов (2×2 ячейки 128×128):
 * 0 — 2×2, 1 — 3×1, 2 — 3×2, 3 — балконная дверь+окно.
 * Рисуется в RGBA-буфер без внешних файлов; альфа-тест оставляет только планки.
 */
function buildFrameAtlasData() {
  const cell = 128;
  const size = cell * 2;
  const data = new Uint8Array(size * size * 4);
  const put = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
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
  ];
  const border = 8;
  cells.forEach((cfg, idx) => {
    const ox = (idx % 2) * cell, oy = Math.floor(idx / 2) * cell;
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
        const x = Math.round(cell * c / cfg.cols);
        fillRect(ox, oy, x - 3, border, x + 3, cell - border, col);
      }
      for (let r = 1; r < cfg.rows; r++) {
        const y = Math.round(cell * r / cfg.rows);
        fillRect(ox, oy, border, y - 3, cell - border, y + 3, col);
      }
    }
  });
  return { data, size };
}

function getFrameAtlas(scene) {
  if (ATLAS_CACHE.has(scene)) return ATLAS_CACHE.get(scene);
  let tex = null;
  try {
    const { data, size } = buildFrameAtlasData();
    tex = RawTexture.CreateRGBATexture(data, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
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

export const FRAME_ATLAS_CELLS = 4;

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
  mat.freeze();
  sceneCache.set(key, mat);
  return mat;
}
