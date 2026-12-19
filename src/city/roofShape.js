/**
 * Общие параметры формы крыши: используется BuildingFactory (геометрия)
 * и генератором серийных кровельных деталей (парапеты/трубы/шахты).
 */

const PITCHED_TILE_ROOFS = new Set([
  'roof_tiles', 'roof_tiles_dark', 'roof_tiles_red', 'roof_tiles_terracotta', 'roof_tiles_brown',
]);
const PITCHED_METAL_ROOFS = new Set([
  'roof_metal', 'roof_metal_blue', 'roof_metal_green', 'roof_metal_dark_green',
]);
const LOWRISE_TYPES = new Set([
  'detached', 'house', 'yes', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut',
  'shed', 'barn', 'garage', 'garages', 'roof',
]);

export function isPitchedRoofRecord(record, template = null) {
  const form = template?.roof?.form;
  if (form === 'hip') return true;
  if (form === 'flat') return false;
  const mat = record?.recognizedRoofMaterial;
  if (!mat) return false;
  const floors = Number(record.floors) || 1;
  const height = Number(record.height) || 6;
  if (PITCHED_TILE_ROOFS.has(mat)) return height <= 18 && floors <= 6;
  if (PITCHED_METAL_ROOFS.has(mat)) {
    return LOWRISE_TYPES.has(String(record.type || '').toLowerCase())
      && floors <= 3 && (Number(record.area) || 0) <= 500;
  }
  return false;
}

/**
 * Проверяет выпуклый 4-угольный футпринт и возвращает параметры вальмовой крыши:
 * высоту конька, мировые точки конька (ridgeA/ridgeB), упорядоченные углы q.
 * @param {Array<{x:number,z:number}>} corners мировые углы (x,z)
 * @param {number} eaveY абсолютная отметка карниза
 * @returns {{apex:boolean, ridgeA:{x:number,z:number}, ridgeB:{x:number,z:number}, roofHeight:number, eaveY:number, corners:Array<{x:number,z:number}>, L:number, W:number}|null}
 */
function quadAreaXZ(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

function lineIntersectXZ(p1, p2, p3, p4) {
  const d1x = p2.x - p1.x, d1z = p2.z - p1.z;
  const d2x = p4.x - p3.x, d2z = p4.z - p3.z;
  const den = d1x * d2z - d1z * d2x;
  if (Math.abs(den) < 1e-7) return null;
  const t = ((p3.x - p1.x) * d2z - (p3.z - p1.z) * d2x) / den;
  const u = ((p3.x - p1.x) * d1z - (p3.z - p1.z) * d1x) / den;
  return { x: p1.x + d1x * t, z: p1.z + d1z * t, t, u };
}

/**
 * Вальмовые крыши для контура: выпуклый 4-угольник — одна крыша,
 * П-образный 8-угольник (длинный корпус с двумя крыльями) — три крыши по
 * крыльям через разрез по линии внутренней грани.
 * @returns {Array<object>} спецификации computeHipRoofSpec (пусто, если не поддержано)
 */
export function computeHipRoofSpecsForRing(ring, eaveY, options = {}) {
  if (!Array.isArray(ring) || ring.length < 4) return [];
  if (ring.length === 4) {
    const spec = computeHipRoofSpec(ring, eaveY, options);
    return spec ? [spec] : [];
  }
  if (ring.length !== 8) return [];
  const polyArea = Math.abs(quadAreaXZ(ring));
  if (polyArea < 1) return [];
  const tryOrder = (pts) => {
    for (let k = 0; k < 8; k++) {
      const P = [];
      for (let i = 0; i < 8; i++) P.push(pts[(k + i) % 8]);
      const qe = lineIntersectXZ(P[1], P[2], P[4], P[5]);
      const qw = lineIntersectXZ(P[7], P[0], P[4], P[5]);
      if (!qe || !qw) continue;
      // Точки разреза должны лежать на внешних боковых рёбрах P1P2 и P7P0.
      if (qe.t < -0.02 || qe.t > 1.02) continue;
      if (qw.t < -0.02 || qw.t > 1.02) continue;
      const rawQuads = [
        [P[0], P[1], { x: qe.x, z: qe.z }, { x: qw.x, z: qw.z }],
        [{ x: qe.x, z: qe.z }, P[2], P[3], P[4]],
        [{ x: qw.x, z: qw.z }, P[5], P[6], P[7]],
      ];
      const quads = [];
      let areaSum = 0;
      let ok = true;
      for (let q of rawQuads) {
        let a = quadAreaXZ(q);
        if (Math.abs(a) < 1) { ok = false; break; }
        if (a < 0) q = q.slice().reverse();
        const spec = computeHipRoofSpec(q, eaveY, options);
        if (!spec) { ok = false; break; }
        quads.push(spec);
        areaSum += Math.abs(quadAreaXZ(q));
      }
      if (!ok) continue;
      if (Math.abs(areaSum - polyArea) > Math.max(2, polyArea * 0.04)) continue;
      return quads;
    }
    return [];
  };
  const res = tryOrder(ring);
  if (res.length) return res;
  return tryOrder(ring.slice().reverse());
}

export function computeHipRoofSpec(corners, eaveY, options = {}) {
  if (!corners || corners.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (cross < -1e-6) return null;
  }
  const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
  const lens = [0, 1, 2, 3].map((i) => dist(corners[i], corners[(i + 1) % 4]));
  const k = lens.indexOf(Math.max(...lens));
  const q = [0, 1, 2, 3].map((i) => corners[(k + i) % 4]);
  const L1 = dist(q[0], q[1]), L2 = dist(q[2], q[3]);
  const W1 = dist(q[3], q[0]), W2 = dist(q[1], q[2]);
  const L = (L1 + L2) / 2, W = (W1 + W2) / 2;
  if (L < 2 || W < 1.5) return null;
  if (Math.abs(L1 - L2) / L > 0.35 || Math.abs(W1 - W2) / W > 0.35) return null;
  const pitchRatio = Number(options.pitchRatio) > 0 ? Number(options.pitchRatio) : 0.32;
  const roofH = Math.min(5.5, Math.max(1.0, pitchRatio * W));
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  let ridgeA, ridgeB, apex = false;
  if (L <= W * 1.08) {
    const center = {
      x: q.reduce((s, p) => s + p.x, 0) / 4,
      z: q.reduce((s, p) => s + p.z, 0) / 4,
    };
    ridgeA = center; ridgeB = center; apex = true;
  } else {
    const len = dist(q[0], q[1]) || 1;
    const dx = (q[1].x - q[0].x) / len, dz = (q[1].z - q[0].z) / len;
    const inset = Math.min(W / 2, L / 2);
    const c0 = mid(q[0], q[3]), c1 = mid(q[1], q[2]);
    ridgeA = { x: c0.x + dx * inset, z: c0.z + dz * inset };
    ridgeB = { x: c1.x - dx * inset, z: c1.z - dz * inset };
  }
  return { apex, ridgeA, ridgeB, roofHeight: roofH, eaveY, corners: q, L, W };
}
