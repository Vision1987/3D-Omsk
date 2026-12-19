/**
 * Архитектурная ночная подсветка лендмарков без динамических источников света:
 * - тёплые аддитивные wash-плоскости на фасадах (прожекторы снизу вверх);
 * - мягкое световое пятно на земле вокруг здания;
 * - ореолы у купола/кровли;
 * - ночная эмиссия материалов (золото куполов, стёкла, стены, камень, дерево).
 * Всё через NightGlow: днём выключено/эмиссия 0, ночью плавно включается.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Mesh, RawTexture, Texture,
  Constants, Material,
} from '@babylonjs/core';

function createRadialTexture(scene) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const t = Math.max(0, 1 - Math.hypot(dx, dy));
      const v = Math.round(Math.pow(t, 2.1) * 255);
      const i = (y * size + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const tex = RawTexture.CreateRGBATexture(
    data, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = 'landmark_night_radial_tex';
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  try { tex.gammaSpace = true; } catch { /* ignore */ }
  return tex;
}

function createWashTexture(scene) {
  const w = 32, h = 64;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const v = (y + 0.5) / h; // 0 — низ фасада, 1 — верх
      const edge = Math.min(1, Math.min(u, 1 - u) / 0.18);
      const horizontal = edge * edge * (3 - 2 * edge);
      const vertical = 0.12 + 0.88 * Math.pow(1 - v, 1.45);
      const val = Math.round(horizontal * vertical * 255);
      const i = (y * w + x) * 4;
      data[i] = val; data[i + 1] = val; data[i + 2] = val; data[i + 3] = 255;
    }
  }
  const tex = RawTexture.CreateRGBATexture(
    data, w, h, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = 'landmark_night_wash_tex';
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  try { tex.gammaSpace = true; } catch { /* ignore */ }
  return tex;
}

function createAdditiveMaterial(scene, name, texture) {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor = new Color3(1, 1, 1);
  mat.diffuseTexture = texture;
  mat.emissiveColor = new Color3(1, 1, 1);
  mat.specularColor = new Color3(0, 0, 0);
  mat.ambientColor = new Color3(0, 0, 0);
  mat.disableLighting = true;
  mat.alpha = 1;
  mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
  mat.alphaMode = Constants.ALPHA_ADD;
  mat.disableDepthWrite = true;
  mat.backFaceCulling = false;
  mat.useLogarithmicDepth = true;
  return mat;
}

const SOLID_NIGHT_EMISSIVE = [
  ['walls', [0.34, 0.27, 0.18]],
  ['stone', [0.36, 0.30, 0.22]],
  ['wood', [0.45, 0.28, 0.14]],
  ['roof', [0.12, 0.14, 0.10]],
  ['gold', [1.0, 0.70, 0.24]],
  ['glass', [1.0, 0.78, 0.42]],
];

export function createLandmarkNightState(scene, mats, nightGlow) {
  const washMat = createAdditiveMaterial(scene, 'mat_landmark_wash', createWashTexture(scene));
  const glowMat = createAdditiveMaterial(scene, 'mat_landmark_glow', createRadialTexture(scene));
  if (nightGlow) {
    nightGlow.registerMaterial(washMat, 'landmarkWash');
    nightGlow.registerMaterial(glowMat, 'landmarkGlow');
    for (const [key, emissive] of SOLID_NIGHT_EMISSIVE) {
      if (mats[key]) {
        nightGlow.registerMaterial(mats[key], 'landmarkSolid', { emissive, controlAlpha: false });
      }
    }
  }
  return { washMat, glowMat, nightGlow };
}

/**
 * Создаёт дочерние аддитивные меши подсветки в каноническом фрейме модели
 * (X — ширина, Z — глубина, база y=0): wash-фасады + земное пятно/ореолы.
 */
export function attachLandmarkNightGlow(root, { W, D, H, state }) {
  if (!root || !state) return null;
  const scene = root.getScene();
  const width = Math.max(2, W), depth = Math.max(2, D), height = Math.max(2, H);

  const washPlanes = [];
  const washW = width * 0.92;
  const washD = depth * 0.92;
  const washH = height * 0.76;
  const washY = Math.max(0.6, washH * 0.5 + 0.12);
  const offset = 0.22;
  const addWash = (w, x, z, rotY) => {
    const p = MeshBuilder.CreatePlane('lm_wash_part', { width: w, height: washH }, scene);
    p.position.set(x, washY, z);
    p.rotation.y = rotY;
    washPlanes.push(p);
  };
  addWash(washW, 0, -depth / 2 - offset, 0);
  addWash(washW, 0, depth / 2 + offset, Math.PI);
  addWash(washD, -width / 2 - offset, 0, -Math.PI / 2);
  addWash(washD, width / 2 + offset, 0, Math.PI / 2);
  const washMesh = Mesh.MergeMeshes(washPlanes, true, true, undefined, false, false);
  washMesh.name = `landmark_night_wash_${root.metadata?.record?.id || ''}`;
  washMesh.material = state.washMat;
  washMesh.parent = root;
  washMesh.isPickable = false;
  washMesh.metadata = { landmarkNightGlow: true, part: 'wash' };

  const radialParts = [];
  const pool = MeshBuilder.CreateGround('lm_pool', { width: 1, height: 1, subdivisions: 1 }, scene);
  pool.scaling.set(width * 1.85, 1, depth * 1.85);
  pool.position.set(0, 0.24, 0);
  radialParts.push(pool);

  const haloSize = Math.max(width, depth) * 0.34;
  const haloY = height * 0.80;
  for (const rotY of [0, Math.PI / 2]) {
    const p = MeshBuilder.CreatePlane('lm_halo', { width: haloSize, height: haloSize }, scene);
    p.position.set(0, haloY, 0);
    p.rotation.y = rotY;
    radialParts.push(p);
  }
  const glowMesh = Mesh.MergeMeshes(radialParts, true, true, undefined, false, false);
  glowMesh.name = `landmark_night_glow_${root.metadata?.record?.id || ''}`;
  glowMesh.material = state.glowMat;
  glowMesh.parent = root;
  glowMesh.isPickable = false;
  glowMesh.metadata = { landmarkNightGlow: true, part: 'glow' };

  if (state.nightGlow) {
    state.nightGlow.registerMesh(washMesh);
    state.nightGlow.registerMesh(glowMesh);
  }
  return { washMesh, glowMesh };
}
