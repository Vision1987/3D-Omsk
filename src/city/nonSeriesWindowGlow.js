/**
 * Ночное свечение окон для не-серийных торговых зданий и больниц/поликлиник.
 * Квады ложатся на окна, запечённые в фасадные текстуры (тайл 3×3 м),
 * и используют тот же атлас/материал/анимацию, что и серийные дома.
 */
import { seriesHash01 } from './series/facadeLayout.js';
import {
  WINDOW_GLOW_ATLAS_COLS, WINDOW_GLOW_ATLAS_ROWS,
} from './series/detailMaterials.js';

export const NON_SERIES_NIGHT_GLOW_TYPES = new Set([
  'retail', 'commercial', 'shop', 'supermarket', 'service', 'office', 'hotel',
  'restaurant', 'cafe', 'fast_food', 'bank', 'pharmacy', 'hospital', 'clinic',
  'school', 'kindergarten',
  'detached', 'house', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut',
]);

export const PRIVATE_HOUSE_TYPES = new Set([
  'detached', 'house', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut',
]);

function samePoint(a, b) {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.z - b.z) < 1e-9;
}

function openRing(ring) {
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    if (i > 0 && i === ring.length - 1 && samePoint(ring[i], ring[0])) continue;
    pts.push({ x: ring[i].x, z: ring[i].z });
  }
  return pts;
}

function signedAreaXZ(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

function ringWithWinding(ring, wantCCW) {
  const pts = openRing(ring || []);
  if (pts.length < 3) return [];
  const area = signedAreaXZ(pts);
  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) pts.reverse();
  return pts;
}

/** Прямоугольник окна в UV-тайле 3×3 м (как в scripts/add_windows.py). */
function facadeWindowRect(materialId) {
  const id = String(materialId || '').toLowerCase();
  if (id.includes('glass')) return { u0: 0.06, u1: 0.94, v0: 0.06, v1: 0.94, style: 'glass' };
  if (id.includes('panel')) return { u0: 0.14, u1: 0.86, v0: 0.18, v1: 0.82, style: 'panel' };
  if (id.includes('metal')) return { u0: 0.12, u1: 0.88, v0: 0.28, v1: 0.70, style: 'metal' };
  if (id.includes('brick')) return { u0: 0.24, u1: 0.76, v0: 0.26, v1: 0.80, style: 'brick' };
  if (id.includes('wood')) return { u0: 0.25, u1: 0.75, v0: 0.25, v1: 0.78, style: 'wood' };
  return { u0: 0.24, u1: 0.76, v0: 0.25, v1: 0.80, style: 'classic' };
}

export function isNonSeriesNightGlowBuilding(record) {
  if (!record || record.untextured || !record.facadeMaterial) return false;
  if (record.category === 'landmark') return false;
  const type = String(record.type || '').trim().toLowerCase();
  if (type === 'yes') return record.category === 'residential';
  return NON_SERIES_NIGHT_GLOW_TYPES.has(type);
}

function appendRecordGlow(record, target, ctx) {
  const { catalog, center, relativeToBase } = ctx;
  const def = catalog?.getDefinition?.(record.facadeMaterial);
  const tileW = Number(def?.tileWidth) > 0 ? Number(def.tileWidth) : 3;
  const tileH = Number(def?.tileHeight) > 0 ? Number(def.tileHeight) : 3;
  const rect = facadeWindowRect(record.facadeMaterial);
  const height = Number(record.height) > 0 ? Number(record.height) : 6;
  const base = Number(record.baseElevation) || 0;
  const topY = base + height;
  const type = String(record.type || '').toLowerCase();
  const isMedical = type === 'hospital' || type === 'clinic';
  const isSchool = type === 'school' || type === 'kindergarten';
  const isPrivateHouse = type === 'yes'
    ? record.category === 'residential' : PRIVATE_HOUSE_TYPES.has(type);
  const floorCount = Math.max(1, Math.round(Number(record.floors) || 0)
    || Math.ceil(height / Math.max(tileH, 0.5)));
  const floorH = height / floorCount;
  const groundChance = isPrivateHouse ? 0.32 : (isSchool ? 0.5 : (isMedical ? 0.62 : 0.78));
  const upperChance = isPrivateHouse ? 0.22 : (isSchool ? 0.32 : (isMedical ? 0.5 : 0.56));
  const chanceScale = rect.style === 'glass' ? 0.72 : 1;
  // Частный сектор < 12 м получает целые ряды/байки (как в BuildingFactory._buildWallData).
  const alignedHouseBays = height < 12 && record.category === 'residential'
    && floorCount > 0 && !record.untextured;
  // Нежилые здания и частные дома 1–3 этажей: только 2 оттенка — тёплый жёлтый (0)
  // и тёплый белый (1), без холодного/синего/ТВ-света.
  const restrictedPalette = !isPrivateHouse || floorCount <= 3;
  const offX = center ? -center.x : 0;
  const offZ = center ? -center.z : 0;
  const offY = relativeToBase ? -base : 0;
  const id = record.id || '';
  const maxQuads = 700;
  let quadCount = 0;
  let edgeSlot = 0;

  for (const part of record.polygons || []) {
    const rings = [
      ringWithWinding(part.outer, true),
      ...(part.holes || []).map((h) => ringWithWinding(h, false)),
    ];
    for (const ring of rings) {
      if (ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x, dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        const slot = edgeSlot++;
        if (len < 1e-6) continue;
        const ux = dx / len, uz = dz / len;
        const nx = dz / len, nz = -dx / len;
        const colSpecs = [];
        if (alignedHouseBays) {
          const cols = Math.max(1, Math.round(len / tileW));
          const bayW = len / cols;
          for (let j = 0; j < cols; j++) {
            const t0 = (j + rect.u0) * bayW;
            const t1 = (j + rect.u1) * bayW;
            if (t1 - t0 >= 0.25) colSpecs.push({ j, t0, t1 });
          }
        } else {
          const cols = Math.max(1, Math.ceil(len / tileW));
          for (let j = 0; j < cols; j++) {
            const t0 = Math.max(0, j * tileW + rect.u0 * tileW);
            const t1 = Math.min(len, j * tileW + rect.u1 * tileW);
            if (t1 - t0 >= 0.4) colSpecs.push({ j, t0, t1 });
          }
        }
        if (!colSpecs.length) continue;
        // Ровно по одному оконному ряду на этаж — число рядов = этажности здания.
        for (let f = 0; f < floorCount; f++) {
          const y0 = Math.max(base + 0.04, base + (f + rect.v0) * floorH);
          const y1 = Math.min(topY - 0.06, base + (f + rect.v1) * floorH);
          if (y1 - y0 < 0.3) continue;
          const ground = f === 0;
          const chance = (ground ? groundChance : upperChance) * chanceScale;
          const forcedIndex = (isSchool || isPrivateHouse)
            ? Math.min(colSpecs.length - 1, Math.floor(seriesHash01(id, slot, f, 777) * colSpecs.length))
            : -1;
          for (let c = 0; c < colSpecs.length; c++) {
            const { j, t0, t1 } = colSpecs[c];
            const bayIdx = j + f * 53;
            const forced = c === forcedIndex;
            if (!forced && seriesHash01(id, slot, bayIdx, 611) > chance) continue;
            if (quadCount >= maxQuads) break;
            const hp = seriesHash01(id, slot, bayIdx, 131);
            let col;
            if (restrictedPalette) {
              col = hp < 0.62 ? 0 : 1;
            } else if (isMedical) {
              if (hp < 0.38) col = 1;
              else if (hp < 0.72) col = 2;
              else if (hp < 0.94) col = 0;
              else col = 3;
            } else if (hp < 0.34) col = 1;
            else if (hp < 0.66) col = 2;
            else if (hp < 0.86) col = 0;
            else if (hp < 0.95) col = 3;
            else col = 0;
            const row = Math.min(3, Math.floor(seriesHash01(id, slot, bayIdx, 241) * 4));
            const meta = [
              seriesHash01(id, slot, bayIdx, 401),
              24 + seriesHash01(id, slot, bayIdx, 409) * 52,
              0.8 + seriesHash01(id, slot, bayIdx, 419) * 0.15,
              seriesHash01(id, slot, bayIdx, 431),
            ];
            const u0 = col / WINDOW_GLOW_ATLAS_COLS;
            const u1 = u0 + 1 / WINDOW_GLOW_ATLAS_COLS;
            const v0 = row / WINDOW_GLOW_ATLAS_ROWS;
            const v1 = v0 + 1 / WINDOW_GLOW_ATLAS_ROWS;
            const ox = nx * 0.025, oz = nz * 0.025;
            const at = (tt, yy) => ({
              x: a.x + ux * tt + ox + offX,
              y: yy + offY,
              z: a.z + uz * tt + oz + offZ,
            });
            const p0 = at(t0, y0), p1 = at(t1, y0), p2 = at(t1, y1), p3 = at(t0, y1);
            let quad = [p0, p1, p2, p3];
            let uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
            const ux1 = p1.x - p0.x, uy1 = p1.y - p0.y, uz1 = p1.z - p0.z;
            const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
            const cx = uy1 * vz - uz1 * vy;
            const cz = ux1 * vy - uy1 * vx;
            if (cx * nx + cz * nz < 0) {
              quad = [p0, p3, p2, p1];
              uv = [uv[0], uv[3], uv[2], uv[1]];
            }
            const baseIndex = target.positions.length / 3;
            for (let q = 0; q < 4; q++) {
              target.positions.push(quad[q].x, quad[q].y, quad[q].z);
              target.normals.push(nx, 0, nz);
              target.uvs.push(uv[q][0], uv[q][1]);
              target.windowMeta.push(meta[0], meta[1], meta[2], meta[3]);
            }
            target.indices.push(baseIndex, baseIndex + 1, baseIndex + 2, baseIndex, baseIndex + 2, baseIndex + 3);
            quadCount++;
          }
          if (quadCount >= maxQuads) break;
        }
        if (quadCount >= maxQuads) break;
      }
      if (quadCount >= maxQuads) break;
    }
    if (quadCount >= maxQuads) break;
  }
}

export function buildNonSeriesWindowGlowBatch(records, options = {}) {
  const data = { positions: [], normals: [], uvs: [], windowMeta: [], indices: [] };
  const starts = [];
  const kept = [];
  let acc = 0;
  for (const record of records || []) {
    if (!isNonSeriesNightGlowBuilding(record)) continue;
    const before = data.indices.length / 3;
    appendRecordGlow(record, data, options);
    const tris = data.indices.length / 3 - before;
    if (tris > 0) {
      starts.push(acc);
      acc += tris;
      kept.push(record);
    }
  }
  return {
    data,
    starts: new Uint32Array(starts),
    records: kept,
    triangles: acc,
  };
}
