/**
 * Районные правила хрущёвок Омска (правый берег Иртыша).
 *
 * Классифицирует записи зданий по положению относительно русла Иртыша
 * и близости к магистральным улицам правого берега:
 *  - 'right-bank-central' — правый берег и здание в ~50 м от дороги
 *    класса primary/secondary/trunk (получает модель Ленинградской пл., 1);
 *  - 'right-bank' — остальные здания правого берега (получают базовый цвет);
 *  - поле отсутствует — левый берег / нет данных.
 */

/** Радиус от центроида здания до оси магистральной улицы, м. */
export const RIGHT_BANK_MAJOR_ROAD_RADIUS = 50;

const MAJOR_ROAD_CLASSES = new Set(['primary', 'secondary', 'trunk']);
const RIVER_NAME = 'Иртыш';

function lineCoordinates(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates];
  if (geometry.type === 'MultiLineString') return geometry.coordinates;
  return [];
}

function isIrtyshCenterline(feature) {
  const p = feature?.properties || {};
  if (p.waterway !== 'river') return false;
  const id = String(p['@id'] || feature.id || '');
  if (id === 'relation/2098340') return true;
  if (p.name === RIVER_NAME || p['name:ru'] === RIVER_NAME) return true;
  const intName = String(p.int_name || '');
  return /irtysh/i.test(intName);
}

function expandedBounds(projection, margin = 2000) {
  const b = projection?.bounds;
  if (!b || !Number.isFinite(b.minX) || !Number.isFinite(b.maxX)
      || !Number.isFinite(b.minZ) || !Number.isFinite(b.maxZ)) {
    return null;
  }
  return {
    minX: b.minX - margin,
    maxX: b.maxX + margin,
    minZ: b.minZ - margin,
    maxZ: b.maxZ + margin,
  };
}

function insideBounds(x, z, bounds) {
  if (!bounds) return true;
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

/**
 * Отрезки русла Иртыша в локальных метрах, ориентированные с юга на север
 * (dz > 0), чтобы правый берег определялся знаком векторного произведения.
 */
function collectRiverSegments(water, projection, bounds) {
  const segments = [];
  const features = water?.features || [];
  for (const feature of features) {
    if (!isIrtyshCenterline(feature)) continue;
    for (const line of lineCoordinates(feature.geometry)) {
      let prev = null;
      for (const pt of line || []) {
        const lon = Number(pt?.[0]);
        const lat = Number(pt?.[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) { prev = null; continue; }
        const local = projection.project(lon, lat);
        const cur = { x: local.x, z: local.z };
        if (prev) {
          let a = prev;
          let b = cur;
          if (b.z < a.z) { const t = a; a = b; b = t; }
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          if (Math.hypot(dx, dz) > 1e-6 && dz > 1e-6
              && (insideBounds(a.x, a.z, bounds) || insideBounds(b.x, b.z, bounds))) {
            segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz });
          }
        }
        prev = cur;
      }
    }
  }
  return segments;
}

/** Ближайший отрезок русла: сторона света относительно потока на север. */
function classifyRiverSide(x, z, segments) {
  let near = null;
  let nearDist2 = Infinity;
  for (const s of segments) {
    const l2 = s.dx * s.dx + s.dz * s.dz;
    let t = l2 > 0 ? ((x - s.ax) * s.dx + (z - s.az) * s.dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = s.ax + t * s.dx;
    const cz = s.az + t * s.dz;
    const dist2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (dist2 < nearDist2) {
      nearDist2 = dist2;
      near = { s, cx, cz };
    }
  }
  if (!near) return null;
  // Русло направлено на север (dz > 0): восток (+X) даёт отрицательное произведение.
  const cross = near.s.dx * (z - near.cz) - near.s.dz * (x - near.cx);
  return { rightBank: cross < 0, distance: Math.sqrt(nearDist2) };
}

/** Отрезки магистральных улиц (primary/secondary/trunk) в локальных метрах. */
function collectMajorRoadSegments(roads, projection, bounds) {
  const segments = [];
  for (const feature of roads?.features || []) {
    const p = feature?.properties || {};
    if (!MAJOR_ROAD_CLASSES.has(String(p.highway || '').toLowerCase())) continue;
    for (const line of lineCoordinates(feature.geometry)) {
      let prev = null;
      for (const pt of line || []) {
        const lon = Number(pt?.[0]);
        const lat = Number(pt?.[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) { prev = null; continue; }
        const local = projection.project(lon, lat);
        const cur = { x: local.x, z: local.z };
        if (prev && (insideBounds(prev.x, prev.z, bounds) || insideBounds(cur.x, cur.z, bounds))) {
          segments.push({ ax: prev.x, az: prev.z, bx: cur.x, bz: cur.z });
        }
        prev = cur;
      }
    }
  }
  return segments;
}

function buildSegmentGrid(segments, cellSize = 150) {
  if (!segments.length) return null;
  const grid = new Map();
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const x0 = Math.floor(Math.min(s.ax, s.bx) / cellSize);
    const x1 = Math.floor(Math.max(s.ax, s.bx) / cellSize);
    const z0 = Math.floor(Math.min(s.az, s.bz) / cellSize);
    const z1 = Math.floor(Math.max(s.az, s.bz) / cellSize);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`;
        let list = grid.get(key);
        if (!list) { list = []; grid.set(key, list); }
        list.push(s);
      }
    }
  }
  return { grid, cellSize, count: segments.length };
}

function distanceToSegment(x, z, s) {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - s.ax) * dx + (z - s.az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz));
}

function nearestMajorRoadDistance(x, z, roadGrid, radius) {
  if (!roadGrid) return Infinity;
  const { grid, cellSize } = roadGrid;
  const gx = Math.floor(x / cellSize);
  const gz = Math.floor(z / cellSize);
  const span = Math.max(1, Math.ceil(radius / cellSize));
  const seen = new Set();
  let nearest = Infinity;
  for (let ix = gx - span; ix <= gx + span; ix++) {
    for (let iz = gz - span; iz <= gz + span; iz++) {
      const list = grid.get(`${ix},${iz}`);
      if (!list) continue;
      for (const s of list) {
        if (seen.has(s)) continue;
        seen.add(s);
        const d = distanceToSegment(x, z, s);
        if (d < nearest) nearest = d;
      }
    }
  }
  return nearest;
}

/**
 * Проставляет record.khrushZone для зданий правого берега.
 * Без water/projection классификация не выполняется (поведение не меняется).
 * @returns {{ total: number, rightBank: number, central: number }}
 */
export function classifyKhrushchevkaZones(records, context = {}) {
  const stats = { total: Array.isArray(records) ? records.length : 0, rightBank: 0, central: 0 };
  const { water, roads, projection } = context || {};
  if (!Array.isArray(records) || !records.length || !water || !projection?.project) {
    return stats;
  }
  const bounds = expandedBounds(projection);
  const riverSegments = collectRiverSegments(water, projection, bounds);
  if (!riverSegments.length) return stats;

  const roadSegments = collectMajorRoadSegments(roads, projection, bounds);
  const roadGrid = buildSegmentGrid(roadSegments);

  for (const record of records) {
    const c = record?.centroid;
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
    const side = classifyRiverSide(c.x, c.z, riverSegments);
    if (!side || !side.rightBank) {
      if (record.khrushZone) delete record.khrushZone;
      continue;
    }
    stats.rightBank++;
    const nearMajor = roadGrid
      && nearestMajorRoadDistance(c.x, c.z, roadGrid, RIGHT_BANK_MAJOR_ROAD_RADIUS)
        <= RIGHT_BANK_MAJOR_ROAD_RADIUS;
    if (nearMajor) {
      record.khrushZone = 'right-bank-central';
      stats.central++;
    } else {
      record.khrushZone = 'right-bank';
    }
  }
  return stats;
}
