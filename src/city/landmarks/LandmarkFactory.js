/**
 * Сборка детальных моделей лендмарков (design D3/D5):
 * части -> слияние по материалам -> размещение по футпринту.
 */
import { Mesh, Vector3 } from '@babylonjs/core';
import { createLandmarkMaterials } from './parts.js';
import {
  createLandmarkNightState,
  attachLandmarkNightGlow,
} from './LandmarkNightGlow.js';

/**
 * Канонический фрейм футпринта: габариты W/D вдоль главной оси
 * (самое длинное ребро внешнего кольца) и угол этой оси.
 */
function footprintFrame(record) {
  const ring = record.polygons[0].outer;
  let bestLen = -1, angle = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len > bestLen) {
      bestLen = len;
      angle = Math.atan2(b.z - a.z, b.x - a.x);
    }
  }
  const ax = Math.cos(angle), az = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of ring) {
    const u = p.x * ax + p.z * az;
    const v = -p.x * az + p.z * ax;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const midU = (minU + maxU) / 2, midV = (minV + maxV) / 2;
  return {
    W: maxU - minU,
    D: maxV - minV,
    angle,
    cx: midU * ax - midV * az,
    cz: midU * az + midV * ax,
  };
}

export class LandmarkFactory {
  constructor(scene, parentNode, { nightGlow = null } = {}) {
    this.scene = scene;
    this.parent = parentNode;
    this.nightGlow = nightGlow;
    this.mats = createLandmarkMaterials(scene);
    this.nightState = createLandmarkNightState(scene, this.mats, nightGlow);
  }

  buildLandmark(record, def) {
    const { W, D, angle, cx, cz } = footprintFrame(record);
    const H = def.height;
    const parts = def.build({ scene: this.scene, mats: this.mats, W, D, H });

    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
    merged.name = `landmark_${record.id}`;
    // Канонический X модели должен совпасть с главной осью футпринта:
    // поворот вокруг Y на -angle (левая система координат).
    merged.rotation.y = -angle;
    // Центр футпринта (не вершинный центроид записи — он смещён
    // у неправильных полигонов).
    merged.position = new Vector3(cx, Number(record.baseElevation) || 0, cz);
    merged.metadata = { landmark: true, record };
    merged.parent = this.parent;
    merged.receiveShadows = true;
    const nightGlow = attachLandmarkNightGlow(merged, {
      W, D, H, state: this.nightState,
    });
    if (nightGlow) {
      merged.metadata.nightGlow = nightGlow;
    }
    merged.freezeWorldMatrix();

    record.height = H;
    record.modelHeight = H;
    return merged;
  }
}
