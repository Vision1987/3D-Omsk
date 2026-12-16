/**
 * Уличные фонари вдоль магистралей OSM: thin instances столб+лампа.
 * Эмиссией лампы управляет DayNightCycle (материал mat_lamp).
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3,
  Matrix, Quaternion, Mesh,
} from '@babylonjs/core';

export class StreetLights {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.count = 0;
  }

  populate(paths, { spacing = 40, cap = 10000, terrainData = null } = {}) {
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
    for (const { points, width } of paths) {
      if (matrices.length / 16 >= cap) break;
      const offset = width / 2 + 1.5;
      let next = spacing / 2;
      let acc = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.01) continue;
        const px = (-dz / segLen) * offset, pz = (dx / segLen) * offset;
        while (next <= acc + segLen && matrices.length / 16 < cap) {
          const t = (next - acc) / segLen;
          const lx = a.x + dx * t + px;
          const lz = a.z + dz * t + pz;
          const ly = terrainData ? terrainData.getElevationAt(lx, lz) + 0.15 : 0;
          const matrix = Matrix.Compose(
            Vector3.One(), Quaternion.Identity(),
            new Vector3(lx, ly, lz)
          );
          matrices.push(...matrix.toArray());
          next += spacing;
        }
        acc += segLen;
      }
    }

    this.count = matrices.length / 16;
    if (this.count === 0) {
      base.dispose();
      return;
    }
    base.thinInstanceSetBuffer('matrix', new Float32Array(matrices), 16, false);
    base.freezeWorldMatrix();
  }
}
