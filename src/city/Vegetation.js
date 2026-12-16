/**
 * Озеленение: деревья как Thin Instances, rejection sampling по футпринтам (D7).
 * Детерминированный ГПСЧ — город не «прыгает» между сборками.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3,
  Matrix, Quaternion, Mesh,
} from '@babylonjs/core';

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Vegetation {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.positions = [];
  }

  populate(index, bounds, { target = 6000, seed = 20261213, terrainData = null } = {}) {
    const trunk = MeshBuilder.CreateCylinder('tree_trunk', {
      height: 3, diameterTop: 0.25, diameterBottom: 0.45, tessellation: 6,
    }, this.scene);
    trunk.position.y = 1.5;
    const crown = MeshBuilder.CreateSphere('tree_crown', { diameter: 3.4, segments: 5 }, this.scene);
    crown.position.y = 4.2;
    const base = Mesh.MergeMeshes([trunk, crown], true, true, undefined, false, false);
    base.name = 'tree_base';

    const mat = new StandardMaterial('mat_tree', this.scene);
    mat.diffuseColor = new Color3(0.18, 0.35, 0.15);
    mat.specularColor = new Color3(0.02, 0.05, 0.02);
    base.material = mat;
    base.parent = this.parent;
    base.isPickable = false;

    const rand = mulberry32(seed);
    const margin = 100;
    const width = bounds.maxX - bounds.minX + margin * 2;
    const depth = bounds.maxZ - bounds.minZ + margin * 2;
    const matrices = [];
    const maxAttempts = target * 5;
    let attempts = 0;

    while (this.positions.length < target && attempts < maxAttempts) {
      attempts++;
      const x = bounds.minX - margin + rand() * width;
      const z = bounds.minZ - margin + rand() * depth;
      if (index.contains(x, z)) continue;

      const scale = 0.8 + rand() * 0.7;
      const y = terrainData ? terrainData.getElevationAt(x, z) : 0;
      const matrix = Matrix.Compose(
        new Vector3(scale, scale, scale),
        Quaternion.Identity(),
        new Vector3(x, y, z)
      );
      matrices.push(...matrix.toArray());
      this.positions.push({ x, z });
    }

    base.thinInstanceSetBuffer('matrix', new Float32Array(matrices), 16, false);
    base.freezeWorldMatrix();
  }
}
