/**
 * Уличные фонари вдоль магистралей OSM: thin instances столб+лампа.
 * Ночное свечение без PointLight: аддитивные световые пятна на земле/дороге
 * и ореолы вокруг ламп (Thin Instances + процедурные RawTexture).
 * Эмиссией лампы управляет LightingManager (материал mat_lamp).
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3,
  Matrix, Quaternion, Mesh, RawTexture, Texture, Constants, Material, VertexData,
} from '@babylonjs/core';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function createRadialGlowTexture(scene, name, power = 2.2) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const t = Math.max(0, 1 - r);
      const v = Math.round(Math.pow(t, power) * 255);
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = RawTexture.CreateRGBATexture(
    data, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = name;
  tex.wrapU = Texture.CLAMP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  try { tex.gammaSpace = true; } catch { /* ignore */ }
  return tex;
}

function createGlowMaterial(scene, name, texture) {
  const mat = new StandardMaterial(name, scene);
  // StandardMaterial складывает emissiveColor + emissiveTexture; для аддитивного
  // градиента текстура должна умножаться: finalDiffuse = emissiveColor * diffuseTexture.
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

export class StreetLights {
  constructor(scene, parentNode, { nightGlow = null } = {}) {
    this.scene = scene;
    this.parent = parentNode;
    this.nightGlow = nightGlow;
    this.count = 0;
    this.lamps = [];
    this.glowMeshes = [];
    this.poolMesh = null;
    this.haloMesh = null;
    this.poolMaterial = null;
    this.haloMaterial = null;
  }

  populate(paths, { spacing = 40, cap = 10000, terrainData = null, nightGlow = null } = {}) {
    const glow = nightGlow || this.nightGlow || null;
    const pole = MeshBuilder.CreateCylinder('light_pole', {
      height: 8, diameterTop: 0.18, diameterBottom: 0.3, tessellation: 6,
    }, this.scene);
    pole.position.y = 4;
    const poleMat = new StandardMaterial('mat_pole', this.scene);
    poleMat.diffuseColor = new Color3(0.25, 0.25, 0.27);
    poleMat.specularColor = new Color3(0.05, 0.05, 0.05);
    pole.material = poleMat;

    const lamp = MeshBuilder.CreateSphere('light_lamp', { diameter: 0.9, segments: 6 }, this.scene);
    lamp.position.y = 8;
    const lampMat = new StandardMaterial('mat_lamp', this.scene);
    lampMat.emissiveColor = new Color3(0.2, 0.2, 0.18);
    lampMat.disableLighting = true;
    lamp.material = lampMat;

    const base = Mesh.MergeMeshes([pole, lamp], true, true, undefined, false, true);
    base.name = 'streetlight_base';
    base.parent = this.parent;
    base.isPickable = false;

    const matrices = [];
    const lamps = [];
    for (const pathEntry of paths) {
      if (matrices.length / 16 >= cap) break;
      const { points, width } = pathEntry;
      let totalLen = 0;
      for (let i = 0; i < points.length - 1; i++) {
        totalLen += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].z - points[i].z);
      }
      const offset = Number.isFinite(pathEntry.lampOffset) ? pathEntry.lampOffset : width / 2 + 1.5;
      const hasBridgeHeight = typeof pathEntry.lampBaseAt === 'function';
      let next = spacing / 2;
      let acc = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.01) continue;
        // Правостороннее движение: фонари у правого края ленты, а не в разделителе.
        const px = (dz / segLen) * offset, pz = (-dx / segLen) * offset;
        while (next <= acc + segLen && matrices.length / 16 < cap) {
          const t = (next - acc) / segLen;
          const lx = a.x + dx * t + px;
          const lz = a.z + dz * t + pz;
          const frac = totalLen > 0 ? Math.min(1, next / totalLen) : 0;
          let groundY = null;
          let onBridge = false;
          let ly;
          if (hasBridgeHeight) {
            // Фонарь на мосту: основание на уровне деки (с арочным подъёмом), не под водой.
            ly = pathEntry.lampBaseAt(lx, lz, frac);
            onBridge = true;
          } else {
            groundY = terrainData ? terrainData.getElevationAt(lx, lz) : 0;
            ly = terrainData ? groundY + 0.15 : 0;
          }
          const matrix = Matrix.Compose(
            Vector3.One(), Quaternion.Identity(),
            new Vector3(lx, ly, lz)
          );
          matrices.push(...matrix.toArray());
          lamps.push({
            x: lx, z: lz, y: ly, groundY, width, onBridge,
            surfaceY: onBridge ? ly + 0.10 : null,
            bridgeBaseAt: hasBridgeHeight ? pathEntry.lampBaseAt : null,
            frac, pathLen: totalLen,
            dirX: dx / segLen, dirZ: dz / segLen,
          });
          next += spacing;
        }
        acc += segLen;
      }
    }

    this.count = matrices.length / 16;
    this.lamps = lamps;
    if (this.count === 0) {
      base.dispose();
      return;
    }
    base.thinInstanceSetBuffer('matrix', new Float32Array(matrices), 16, false);
    base.freezeWorldMatrix();
    this._createGlow(glow, terrainData);
  }

  _createGlow(glow, terrainData) {
    const scene = this.scene;
    const poolTex = createRadialGlowTexture(scene, 'street_pool_tex', 2.2);
    const haloSphereTex = createRadialGlowTexture(scene, 'street_halo_tex', 2.8);
    const poolMat = createGlowMaterial(scene, 'mat_street_pool', poolTex);
    const haloMat = createGlowMaterial(scene, 'mat_street_halo', haloSphereTex);
    this.poolMaterial = poolMat;
    this.haloMaterial = haloMat;

    const waterLevel = Number.isFinite(terrainData?.waterLevel) ? terrainData.waterLevel : -Infinity;
    const haloMatrices = [];
    // Пятна строятся рельефной сеткой (не плоским thin-instance квадом):
    // на уклонах и арочных деках мостов плоский квад уходил под поверхность
    // и половина светового пятна обрезалась depth-тестом.
    const poolPositions = [];
    const poolNormals = [];
    const poolUvs = [];
    const poolIndices = [];
    const poolInfo = [];
    const poolHeightAt = (lamp, wx, wz) => {
      if (lamp.onBridge) {
        const baseAt = lamp.bridgeBaseAt;
        if (typeof baseAt === 'function') {
          const along = (wx - lamp.x) * (lamp.dirX || 0) + (wz - lamp.z) * (lamp.dirZ || 0);
          const frac = Math.max(0, Math.min(1, (lamp.frac || 0)
            + (lamp.pathLen > 0 ? along / lamp.pathLen : 0)));
          return baseAt(wx, wz, frac) + 0.18;
        }
        const ground = Number.isFinite(lamp.surfaceY) ? lamp.surfaceY : lamp.y + 0.1;
        return ground + 0.08;
      }
      const elevRaw = terrainData ? terrainData.getElevationAt(wx, wz) : 0;
      const elev = Number.isFinite(elevRaw) ? elevRaw : 0;
      return Math.max(elev, waterLevel) + 0.33;
    };
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i];
      const width = Number(lamp.width) || 5;
      // Фонари на мосту кладут пятно на деку (surfaceY), а не на землю/воду под ней.
      const radius = lamp.onBridge
        ? clamp(width * 0.55 + 3, 5, 9)
        : clamp(width * 0.85 + 4.5, 8, 14);
      const gridN = 5;
      const baseVertex = poolPositions.length / 3;
      let minY = Infinity;
      let maxY = -Infinity;
      let centerVertex = baseVertex;
      for (let iz = 0; iz < gridN; iz++) {
        for (let ix = 0; ix < gridN; ix++) {
          const gx = (ix / (gridN - 1)) * 2 - 1;
          const gz = (iz / (gridN - 1)) * 2 - 1;
          const wx = lamp.x + gx * radius;
          const wz = lamp.z + gz * radius;
          const wy = poolHeightAt(lamp, wx, wz);
          if (minY > wy) minY = wy;
          if (maxY < wy) maxY = wy;
          if (gx === 0 && gz === 0) centerVertex = poolPositions.length / 3;
          poolPositions.push(wx, wy, wz);
          poolNormals.push(0, 1, 0);
          poolUvs.push((gx + 1) / 2, (gz + 1) / 2);
        }
      }
      // Два визуально совмещённых слоя (одни вершины, индексы дважды) — ×2 яркость.
      for (let layer = 0; layer < 2; layer++) {
        for (let iz = 0; iz < gridN - 1; iz++) {
          for (let ix = 0; ix < gridN - 1; ix++) {
            const a = baseVertex + iz * gridN + ix;
            const b = a + 1;
            const c = a + gridN;
            const d = c + 1;
            poolIndices.push(a, c, b, b, c, d);
          }
        }
      }
      poolInfo.push({
        x: lamp.x, z: lamp.z, radius, onBridge: Boolean(lamp.onBridge),
        centerVertex, minY, maxY,
      });

      const haloScale = 1.05 + ((i * 37) % 100) / 100 * 0.35;
      const haloMatrix = Matrix.Compose(
        new Vector3(haloScale, haloScale, haloScale),
        Quaternion.Identity(),
        new Vector3(lamp.x, lamp.y + 8, lamp.z)
      );
      const h = haloMatrix.toArray();
      for (let k = 0; k < 16; k++) haloMatrices.push(h[k]);
    }

    let poolMesh = null;
    if (poolPositions.length > 0) {
      poolMesh = new Mesh('streetlight_glow_pool', scene);
      const vd = new VertexData();
      vd.positions = new Float32Array(poolPositions);
      vd.normals = new Float32Array(poolNormals);
      vd.uvs = new Float32Array(poolUvs);
      vd.indices = new Uint32Array(poolIndices);
      vd.applyToMesh(poolMesh);
      poolMesh.material = poolMat;
      poolMesh.parent = this.parent;
      poolMesh.isPickable = false;
      poolMesh.freezeWorldMatrix();
      this.poolMesh = poolMesh;
    }
    this.poolInfo = poolInfo;

    const haloPlanes = [];
    for (let layer = 0; layer < 2; layer++) {
      const planeA = MeshBuilder.CreatePlane(`streetlight_halo_${layer}_a`, { width: 2, height: 2 }, scene);
      const planeB = MeshBuilder.CreatePlane(`streetlight_halo_${layer}_b`, { width: 2, height: 2 }, scene);
      planeB.rotation.y = Math.PI / 2;
      haloPlanes.push(planeA, planeB);
    }
    const haloMesh = Mesh.MergeMeshes(haloPlanes, true, true, undefined, false, false);
    haloMesh.name = 'streetlight_glow_halo';
    haloMesh.material = haloMat;
    haloMesh.parent = this.parent;
    haloMesh.isPickable = false;
    haloMesh.thinInstanceSetBuffer('matrix', new Float32Array(haloMatrices), 16, false);
    haloMesh.freezeWorldMatrix();
    this.haloMesh = haloMesh;
    this.glowMeshes = [poolMesh, haloMesh].filter(Boolean);

    if (glow) {
      glow.registerMaterial(poolMat, 'streetPool', { emissive: [1.0, 0.72, 0.42] });
      glow.registerMaterial(haloMat, 'streetHalo', { emissive: [1.0, 0.78, 0.5] });
      glow.registerMesh(poolMesh);
      glow.registerMesh(haloMesh);
    }
  }
}
