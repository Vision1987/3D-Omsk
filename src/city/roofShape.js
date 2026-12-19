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
