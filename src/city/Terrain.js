/**
 * Меш 3D-рельефа из TerrainData: сетка, нормали, UV, юбка по периметру.
 * 1 единица = 1 м; рельеф строится один раз и не пересчитывается в рендер-цикле.
 */
import {
  Mesh, VertexData, StandardMaterial, Color3, Texture,
} from '@babylonjs/core';

export class Terrain {
  /**
   * @param {import('@babylonjs/core').Scene} scene
   * @param {import('@babylonjs/core').TransformNode|null} parent
   * @param {import('./data/terrain/TerrainData.js').TerrainData|any} terrainData
   * @param {{underlayUrl?: string, skirtDepth?: number, materialColor?: Color3}} [options]
   */
  constructor(scene, parent, terrainData, options = {}) {
    this.scene = scene;
    this.parent = parent;
    this.data = terrainData;
    this.mesh = null;
    this.material = null;
    this._winter = false;
    this._baseMaterialState = null;
    this.mesh = this._buildMesh(options);
    this._captureBaseMaterialState();
  }

  _captureBaseMaterialState() {
    const mat = this.material;
    if (!mat) {
      this._baseMaterialState = null;
      return;
    }
    this._baseMaterialState = {
      diffuseColor: mat.diffuseColor?.clone?.() || null,
      specularColor: mat.specularColor?.clone?.() || null,
      specularPower: mat.specularPower,
      diffuseTexture: mat.diffuseTexture || null,
    };
  }

  /**
   * Зимний снежный вид рельефа: меняет только свойства материала (цвет/блик/подложку),
   * не пересоздавая меш и не меняя высоты. Возврат к лету восстанавливает снимок.
   */
  setWinter(enabled) {
    const mat = this.material;
    if (!mat) return false;
    const winter = Boolean(enabled);
    if (!this._baseMaterialState) this._captureBaseMaterialState();
    if (mat.isFrozen && typeof mat.unfreeze === 'function') mat.unfreeze();
    const base = this._baseMaterialState;
    if (winter) {
      if (mat.diffuseColor) {
        mat.diffuseColor.r = 0.88;
        mat.diffuseColor.g = 0.92;
        mat.diffuseColor.b = 0.96;
      }
      if (mat.specularColor) {
        mat.specularColor.r = 0.05;
        mat.specularColor.g = 0.06;
        mat.specularColor.b = 0.07;
      }
      mat.specularPower = 8;
      if (mat.diffuseTexture) mat.diffuseTexture = null;
    } else if (base) {
      if (mat.diffuseColor && base.diffuseColor) {
        mat.diffuseColor.r = base.diffuseColor.r;
        mat.diffuseColor.g = base.diffuseColor.g;
        mat.diffuseColor.b = base.diffuseColor.b;
      }
      if (mat.specularColor && base.specularColor) {
        mat.specularColor.r = base.specularColor.r;
        mat.specularColor.g = base.specularColor.g;
        mat.specularColor.b = base.specularColor.b;
      }
      mat.specularPower = base.specularPower;
      mat.diffuseTexture = base.diffuseTexture;
    }
    this._winter = winter;
    return true;
  }

  setSeason(season) {
    if (season === 'winter') return this.setWinter(true);
    if (season === 'summer') return this.setWinter(false);
    return false;
  }

  _buildMesh(options) {
    const d = this.data;
    const { width, height, cellSize, origin, heights } = d;
    const skirtDepth = options.skirtDepth ?? 30;
    const positions = [];
    const uvs = [];
    const indices = [];
    const minX = d.bounds.minX, maxX = d.bounds.maxX;
    const minZ = d.bounds.minZ, maxZ = d.bounds.maxZ;
    const spanX = maxX - minX || 1;
    const spanZ = maxZ - minZ || 1;

    for (let iz = 0; iz < height; iz++) {
      const z = origin.z + iz * cellSize;
      for (let ix = 0; ix < width; ix++) {
        const x = origin.x + ix * cellSize;
        const h = heights[iz * width + ix];
        positions.push(x, Number.isFinite(h) ? h : 0, z);
        uvs.push((x - minX) / spanX, (z - minZ) / spanZ);
      }
    }
    for (let iz = 0; iz < height - 1; iz++) {
      for (let ix = 0; ix < width - 1; ix++) {
        const a = iz * width + ix;
        const b = a + 1;
        const c = (iz + 1) * width + ix;
        const e = c + 1;
        // CCW в плоскости X/Z (юг-запад -> восток -> север)
        indices.push(a, b, e, a, e, c);
      }
    }

    // Юбка по внешнему периметру
    const perimeter = [];
    for (let ix = 0; ix < width; ix++) perimeter.push(ix);
    for (let iz = 1; iz < height; iz++) perimeter.push(iz * width + width - 1);
    for (let ix = width - 2; ix >= 0; ix--) perimeter.push((height - 1) * width + ix);
    for (let iz = height - 2; iz >= 1; iz--) perimeter.push(iz * width);
    const gridVertCount = width * height;
    const skirtIndices = [];
    for (const gi of perimeter) {
      const x = positions[gi * 3];
      const h = positions[gi * 3 + 1];
      const z = positions[gi * 3 + 2];
      skirtIndices.push(gridVertCount + positions.length / 3 - gridVertCount);
      positions.push(x, h - skirtDepth, z);
      uvs.push(uvs[gi * 2], uvs[gi * 2 + 1]);
    }
    const n = perimeter.length;
    for (let i = 0; i < n; i++) {
      const topA = perimeter[i];
      const topB = perimeter[(i + 1) % n];
      const botA = gridVertCount + i;
      const botB = gridVertCount + ((i + 1) % n);
      indices.push(topA, botA, topB, topB, botA, botB);
    }

    const normals = [];
    VertexData.ComputeNormals(positions, indices, normals);
    // Контроль ориентации: нормали верхней поверхности должны смотреть вверх.
    let upSum = 0;
    for (let i = 0; i < gridVertCount; i++) upSum += normals[i * 3 + 1];
    if (upSum < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const t = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = t;
      }
      VertexData.ComputeNormals(positions, indices, normals);
    }

    const mesh = new Mesh('terrain', this.scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.applyToMesh(mesh);

    const mat = new StandardMaterial('mat_terrain', this.scene);
    mat.diffuseColor = options.materialColor || new Color3(0.16, 0.17, 0.15);
    mat.specularColor = new Color3(0.02, 0.02, 0.02);
    if (options.underlayUrl) {
      try {
        const tex = new Texture(options.underlayUrl, this.scene);
        mat.diffuseTexture = tex;
      } catch (err) {
        console.warn('Terrain: не удалось загрузить подложку', err);
      }
    }
    mesh.material = mat;
    mesh.parent = this.parent;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    this.material = mat;
    return mesh;
  }

  getElevationAt(x, z) {
    return this.data?.getElevationAt?.(x, z) ?? 0;
  }

  getElevationAtLatLon(lat, lon) {
    return this.data?.getElevationAtLatLon?.(lat, lon) ?? 0;
  }

  dispose() {
    this.mesh?.dispose();
    this.material?.dispose();
    this.mesh = null;
    this.material = null;
  }
}
