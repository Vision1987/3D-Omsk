/**
 * Водная поверхность из OSM: плоские сглаженные полигоны natural=water/riverbank.
 * Строится только верхняя плоская поверхность на уровне waterLevel (без extruded
 * боковых/нижних граней и копланарных объёмов), кольца берега сглаживаются Chaikin.
 * Тёмная вода с Fresnel-отражением и planar-отражением города (MirrorTexture:
 * лёгкий proxy зданий + лендмарки, 256 px, раз в 2 кадра).
 */
import {
  StandardMaterial, Color3, Texture, VertexData, Mesh,
  FresnelParameters, MirrorTexture, Plane, Color4,
} from '@babylonjs/core';
import earcut from 'earcut';
import { clipRing } from './clip.js';

export const WATER_BASE_Y = 0.3;
// Уровень воды возвращён на waterLevel: опускание скрывало мелкие участки русла и протоки у островов.
export const WATER_SURFACE_OFFSET = 0;
export const SHORELINE_SMOOTH_ITERATIONS = 2;

function cleanRing(ring, minDist = 0.05) {
  const out = [];
  for (const p of ring || []) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.z)) continue;
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.z - prev.z) < minDist) continue;
    out.push({ x: p.x, z: p.z });
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) < minDist) out.pop();
  }
  return out;
}

/**
 * Chaikin corner cutting для замкнутого кольца береговой линии: убирает
 * зазубренные углы OSM-полилиний, сохраняя общий контур.
 */
export function smoothShorelineRing(ring, iterations = SHORELINE_SMOOTH_ITERATIONS) {
  let pts = cleanRing(ring);
  for (let it = 0; it < iterations; it++) {
    if (pts.length < 3) break;
    const next = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    pts = cleanRing(next, 0.02);
  }
  return pts;
}

// RawTexture оставлен для совместимости импорта, если понадобится текстура неба.

const SKIP_REFLECTION_TYPES = new Set([
  'garage', 'garages', 'shed', 'roof', 'barn', 'greenhouse', 'carport', 'kiosk',
]);

function buildReflectionProxy(scene, records, landmarkMeshes) {
  const skipIds = new Set();
  for (const lm of landmarkMeshes || []) {
    const id = lm?.metadata?.record?.id;
    if (id) skipIds.add(id);
  }
  const positions = [], normals = [], indices = [];
  const addQuad = (a, b, c, d, nx, ny, nz) => {
    const base = positions.length / 3;
    for (const p of [a, b, c, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx, ny, nz);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  let count = 0;
  for (const r of records || []) {
    if (!r || skipIds.has(r.id)) continue;
    const type = String(r.type || '').toLowerCase();
    if (SKIP_REFLECTION_TYPES.has(type)) continue;
    const polys = r.polygons || [];
    if (!polys.length) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const poly of polys) {
      for (const p of poly.outer || []) {
        if (!Number.isFinite(p?.x) || !Number.isFinite(p?.z)) continue;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }
    if (!Number.isFinite(minX) || maxX - minX < 0.5 || maxZ - minZ < 0.5) continue;
    let h = Number(r.height);
    if (!Number.isFinite(h) || h <= 0) h = Math.max(3, (Number(r.floors) || 1) * 3);
    if (h < 5) continue; // мелочь (сараи/гаражи) в отражении не нужна
    const y0 = Number(r.baseElevation) || 0;
    const y1 = y0 + h;
    // 4 стены + крыша; нормали наружу, порядок обхода не важен (backFaceCulling=false).
    addQuad([minX, y0, minZ], [maxX, y0, minZ], [maxX, y1, minZ], [minX, y1, minZ], 0, 0, -1);
    addQuad([maxX, y0, maxZ], [minX, y0, maxZ], [minX, y1, maxZ], [maxX, y1, maxZ], 0, 0, 1);
    addQuad([minX, y0, maxZ], [minX, y0, minZ], [minX, y1, minZ], [minX, y1, maxZ], -1, 0, 0);
    addQuad([maxX, y0, minZ], [maxX, y0, maxZ], [maxX, y1, maxZ], [maxX, y1, minZ], 1, 0, 0);
    addQuad([minX, y1, minZ], [maxX, y1, minZ], [maxX, y1, maxZ], [minX, y1, maxZ], 0, 1, 0);
    count++;
  }
  if (!positions.length) return null;

  const mesh = new Mesh('water_reflection_proxy', scene);
  const vd = new VertexData();
  vd.positions = new Float32Array(positions);
  vd.normals = new Float32Array(normals);
  vd.indices = new Uint32Array(indices);
  vd.applyToMesh(mesh);
  const mat = new StandardMaterial('mat_water_reflection_proxy', scene);
  mat.diffuseColor = new Color3(0.07, 0.09, 0.11);
  mat.emissiveColor = new Color3(0.018, 0.016, 0.013);
  mat.specularColor = new Color3(0.02, 0.02, 0.02);
  mat.backFaceCulling = false;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.isVisible = true;
  // Скрыт от основной камеры (бит 30 вне default layerMask), но виден в MirrorTexture.renderList.
  mesh.layerMask = 0x40000000;
  mesh.metadata = { reflectionProxy: true, buildings: count };
  mesh.freezeWorldMatrix();
  return mesh;
}

export class WaterLayer {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.meshes = [];
    this.polygons = []; // сглаженные полигоны для индекса коллизий зелени

    this.waterMat = new StandardMaterial('mat_water', scene);
    // Более тёмная вода: глубокий сине-зелёный, яркость даёт Fresnel-отражение.
    this.waterMat.diffuseColor = new Color3(0.012, 0.038, 0.052);
    this.waterMat.specularColor = new Color3(0.85, 0.92, 1.0);
    this.waterMat.specularPower = 180;
    this.waterMat.backFaceCulling = false;
    this.waterMat.alpha = 1;
    this.waterMat.roughness = 0.06;
    const fresnel = new FresnelParameters();
    fresnel.isEnabled = true;
    fresnel.bias = 0.045;
    fresnel.power = 3.4;
    fresnel.leftColor = new Color3(0.09, 0.13, 0.16);
    fresnel.rightColor = new Color3(1, 1, 1);
    this.waterMat.reflectionFresnelParameters = fresnel;

    this.reflectionTexture = null;
    this.mirrorTexture = null;
    this.reflectionProxy = null;
    this._animateObserver = null;
    this.frozen = false;
    this._baseWaterState = {
      diffuseColor: this.waterMat.diffuseColor.clone(),
      specularColor: this.waterMat.specularColor.clone(),
      specularPower: this.waterMat.specularPower,
      roughness: this.waterMat.roughness,
      alpha: this.waterMat.alpha,
      reflectionFresnelParameters: this.waterMat.reflectionFresnelParameters,
      reflectionTexture: this.waterMat.reflectionTexture || null,
    };
  }

  /**
   * Зимний лёд вместо воды: только свойства материала, без изменения меша,
   * полигонов и уровня воды. На зиме отключаются летний Fresnel и зеркало города.
   */
  setFrozen(enabled) {
    const mat = this.waterMat;
    if (!mat) return false;
    const frozen = Boolean(enabled);
    if (mat.isFrozen && typeof mat.unfreeze === 'function') mat.unfreeze();
    if (frozen) {
      mat.diffuseColor.r = 0.72;
      mat.diffuseColor.g = 0.83;
      mat.diffuseColor.b = 0.91;
      mat.specularColor.r = 0.45;
      mat.specularColor.g = 0.55;
      mat.specularColor.b = 0.62;
      mat.specularPower = 32;
      mat.roughness = 0.34;
      mat.alpha = 1;
      if (mat.reflectionFresnelParameters) mat.reflectionFresnelParameters.isEnabled = false;
      mat.reflectionTexture = null;
    } else {
      const base = this._baseWaterState;
      if (base) {
        mat.diffuseColor.r = base.diffuseColor.r;
        mat.diffuseColor.g = base.diffuseColor.g;
        mat.diffuseColor.b = base.diffuseColor.b;
        mat.specularColor.r = base.specularColor.r;
        mat.specularColor.g = base.specularColor.g;
        mat.specularColor.b = base.specularColor.b;
        mat.specularPower = base.specularPower;
        mat.roughness = base.roughness;
        mat.alpha = base.alpha;
        if (mat.reflectionFresnelParameters && base.reflectionFresnelParameters) {
          mat.reflectionFresnelParameters = base.reflectionFresnelParameters;
        }
        if (mat.reflectionFresnelParameters) mat.reflectionFresnelParameters.isEnabled = true;
        mat.reflectionTexture = this.mirrorTexture || base.reflectionTexture || null;
      }
    }
    this.frozen = frozen;
    return true;
  }

  setSeason(season) {
    if (season === 'winter') return this.setFrozen(true);
    if (season === 'summer') return this.setFrozen(false);
    return false;
  }

  build(geojson, projection, win, terrainData = null, options = {}) {
    const baseY = terrainData && Number.isFinite(terrainData.waterLevel)
      ? terrainData.waterLevel : WATER_BASE_Y;
    const waterY = baseY + WATER_SURFACE_OFFSET;
    this.waterY = waterY;
    const positions = [], normals = [], indices = [];

    for (const f of geojson.features) {
      const t = f.geometry?.type;
      const polys =
        t === 'Polygon' ? [f.geometry.coordinates] :
        t === 'MultiPolygon' ? f.geometry.coordinates : null;
      if (!polys) continue;

      for (const rings of polys) {
        const toLocal = (ring) => ring.map(([lon, lat]) => {
          const { x, z } = projection.project(lon, lat);
          return { x, z };
        });
        // Overpass отдаёт отношения целиком — режем по границам города,
        // затем сглаживаем зазубренные участки берега (Chaikin).
        const outerClipped = clipRing(toLocal(rings[0]), win);
        if (outerClipped.length < 3) continue;
        const outer = smoothShorelineRing(outerClipped, SHORELINE_SMOOTH_ITERATIONS);
        if (outer.length < 3) continue;
        const holes = rings.slice(1)
          .map((h) => smoothShorelineRing(clipRing(toLocal(h), win), SHORELINE_SMOOTH_ITERATIONS))
          .filter((h) => h.length >= 3);
        this.polygons.push({ outer, holes });

        const flat = [];
        for (const p of outer) flat.push(p.x, p.z);
        const holeIdx = [];
        for (const h of holes) {
          holeIdx.push(flat.length / 2);
          for (const p of h) flat.push(p.x, p.z);
        }
        const tris = earcut(flat, holeIdx, 2);
        if (!tris.length) continue;

        const base = positions.length / 3;
        for (let i = 0; i < flat.length; i += 2) {
          const x = flat[i], z = flat[i + 1];
          positions.push(x, waterY, z);
          normals.push(0, 1, 0);
        }
        for (let i = 0; i < tris.length; i += 3) {
          const ia = base + tris[i], ib = base + tris[i + 1], ic = base + tris[i + 2];
          const ax = positions[ia * 3], az = positions[ia * 3 + 2];
          const bx = positions[ib * 3], bz = positions[ib * 3 + 2];
          const cx = positions[ic * 3], cz = positions[ic * 3 + 2];
          const cy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
          if (cy < 0) indices.push(ia, ic, ib);
          else indices.push(ia, ib, ic);
        }
      }
    }

    if (positions.length === 0) return;

    const mesh = new Mesh('water_surface', this.scene);
    const vd = new VertexData();
    vd.positions = new Float32Array(positions);
    vd.normals = new Float32Array(normals);
    vd.indices = new Uint32Array(indices);
    vd.applyToMesh(mesh);
    mesh.material = this.waterMat;
    mesh.parent = this.parent;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    this.meshes.push(mesh);

    this._buildCityReflection(waterY, options);
    this._attachAnimation();
  }

  _buildCityReflection(waterY, { records = [], landmarkMeshes = [] } = {}) {
    const scene = this.scene;
    try {
      const proxy = buildReflectionProxy(scene, records, landmarkMeshes);
      if (proxy) proxy.parent = this.parent;
      this.reflectionProxy = proxy;

      const mirror = new MirrorTexture(
        'water_city_mirror', 256, scene, true, 0, Texture.BILINEAR_SAMPLINGMODE, true
      );
      mirror.mirrorPlane = new Plane(0, -1, 0, waterY);
      mirror.refreshRate = 2;
      const c = scene.clearColor;
      mirror.clearColor = new Color4(c?.r ?? 0.3, c?.g ?? 0.4, c?.b ?? 0.5, 1);
      mirror.renderList.length = 0;
      if (proxy) mirror.renderList.push(proxy);
      for (const lm of landmarkMeshes || []) {
        if (!lm) continue;
        mirror.renderList.push(lm);
        for (const child of lm.getChildMeshes(false)) mirror.renderList.push(child);
      }
      mirror.level = 0.88;
      this.mirrorTexture = mirror;
      this.reflectionTexture = mirror;
      if (this._baseWaterState) this._baseWaterState.reflectionTexture = mirror;
      if (!this.frozen) this.waterMat.reflectionTexture = mirror;
    } catch (err) {
      console.warn('WaterLayer: отражение города недоступно', err);
    }
  }

  _attachAnimation() {
    if (this._animateObserver || !this.scene?.onBeforeRenderObservable) return;
    this._animateObserver = this.scene.onBeforeRenderObservable.add(() => {
      this.advance(0, this.scene.clearColor);
    });
  }

  /** Синхронизирует фон отражения с горизонтом (день/ночь); вынесено для тестов. */
  advance(_dtSeconds, clearColor = null) {
    if (this.frozen) return;
    if (this.mirrorTexture && clearColor) {
      const lum = 0.2126 * (clearColor.r ?? 0) + 0.7152 * (clearColor.g ?? 0) + 0.0722 * (clearColor.b ?? 0);
      const cc = this.mirrorTexture.clearColor;
      cc.r = Math.max(0, Math.min(1, clearColor.r ?? 0));
      cc.g = Math.max(0, Math.min(1, clearColor.g ?? 0));
      cc.b = Math.max(0, Math.min(1, clearColor.b ?? 0));
      cc.a = 1;
      // Ночью фон темнеет, но отражённые огни/лендмарки остаются заметными.
      this.mirrorTexture.level = Math.max(0.82, Math.min(0.98, 0.82 + (1 - lum) * 0.16));
    }
  }
}
