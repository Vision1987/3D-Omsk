/**
 * Фасадный анализ футпринта для серийной детализации:
 * главная ось, классификация длинных фасадов/торцов, байки и детерминированные хэши.
 * Работает с точками { x, z } в локальных метрах.
 */

export function signedAreaXZ(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

export function openRingXZ(ring) {
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.z - prev.z) < 1e-6) continue;
    pts.push({ x: p.x, z: p.z });
  }
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) < 1e-6) pts.pop();
  }
  return pts;
}

/** Убирает почти коллинеарные промежуточные вершины (мебель OSM-импорта). */
export function simplifyRingXZ(pts) {
  let out = pts.slice();
  let changed = true;
  let guard = 0;
  while (changed && out.length > 3 && guard++ < 32) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i - 1 + out.length) % out.length];
      const b = out[i];
      const c = out[(i + 1) % out.length];
      const v1x = b.x - a.x, v1z = b.z - a.z;
      const v2x = c.x - b.x, v2z = c.z - b.z;
      const l1 = Math.hypot(v1x, v1z), l2 = Math.hypot(v2x, v2z);
      if (l1 < 1e-6 || l2 < 1e-6) {
        out.splice(i, 1); changed = true; break;
      }
      const sin = Math.abs(v1x * v2z - v1z * v2x) / (l1 * l2);
      const dot = (v1x * v2x + v1z * v2z) / (l1 * l2);
      if (sin < 0.035 && dot > 0.9) {
        out.splice(i, 1); changed = true; break;
      }
    }
  }
  return out;
}

export function canonicalRingXZ(pts, wantCCW) {
  const area = signedAreaXZ(pts);
  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) return pts.slice().reverse();
  return pts.slice();
}

export function footprintFrame(points) {
  let bestLen = -1, angle = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len > bestLen) {
      bestLen = len;
      angle = Math.atan2(b.z - a.z, b.x - a.x);
    }
  }
  const ax = Math.cos(angle), az = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of points) {
    const u = p.x * ax + p.z * az;
    const v = -p.x * az + p.z * ax;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;
  return {
    W: maxU - minU,
    D: maxV - minV,
    angle,
    ax,
    az,
    cx: midU * ax - midV * az,
    cz: midU * az + midV * ax,
  };
}

/** Детерминированный хэш id/ребра/байка -> 0..1. */
export function seriesHash01(recordId, edgeIndex, bayIndex = 0, salt = 0) {
  let h = 2166136261;
  const s = `${recordId ?? ''}|${edgeIndex}|${bayIndex}|${salt}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Анализирует футпринт и возвращает раскладку фасадов/байков.
 * @param {{ id?: string, outer: Array<{x:number,z:number}>, holes?: Array<Array<{x:number,z:number}>> }} footprint
 * @param {{bayWidthMeters: number}} template
 */
export function analyzeFacadeLayout(footprint, template) {
  const rawOuter = openRingXZ(footprint.outer || []);
  const holes = (footprint.holes || []).map(openRingXZ).filter((h) => h.length >= 3);
  const bayWidth = Number(template?.bayWidthMeters) > 0 ? Number(template.bayWidthMeters) : 3.0;

  if (rawOuter.length < 4) {
    return { eligible: false, reason: 'too-few-points', edges: [], facades: [], ends: [] };
  }
  const simplified = simplifyRingXZ(rawOuter);
  const ring = canonicalRingXZ(simplified, true);
  const frame = footprintFrame(ring);

  // Простой контур: одна часть, без дыр, после упрощения 4 угла, близко к прямоугольнику.
  const area = Math.abs(signedAreaXZ(ring));
  const bboxArea = Math.max(1e-6, frame.W * frame.D);
  const rectRatio = area / bboxArea;
  const eligible = holes.length === 0 && ring.length === 4 && rectRatio >= 0.85;

  const edges = [];
  let totalLen = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const ux = dx / length, uz = dz / length;
    // Внешняя нормаль для CCW-кольца в (x,z) — как в BuildingFactory.
    const nx = dz / length, nz = -dx / length;
    const alongMain = Math.abs(ux * frame.ax + uz * frame.az);
    const isFacade = length >= 6 && alongMain >= 0.5;
    const bays = eligible ? Math.max(1, Math.round(length / bayWidth)) : 0;
    edges.push({
      index: i,
      a: { x: a.x, z: a.z },
      b: { x: b.x, z: b.z },
      dx, dz, ux, uz, nx, nz,
      length,
      alongMain,
      isFacade,
      isEnd: !isFacade,
      bays,
      bayWidth: bays > 0 ? length / bays : 0,
    });
    totalLen += length;
  }

  return {
    eligible,
    reason: eligible ? '' : (holes.length ? 'holes' : (ring.length !== 4 ? 'complex-ring' : 'non-rectangular')),
    ring,
    edges,
    facades: edges.filter((e) => e.isFacade).map((e) => e.index),
    ends: edges.filter((e) => !e.isFacade).map((e) => e.index),
    perimeter: totalLen,
    frame,
    rectRatio,
  };
}

/**
 * Точка на фасаде в локальных координатах: t вдоль ребра от a, offset наружу, y по высоте.
 */
export function facadePoint(edge, t, offset = 0, y = 0) {
  return {
    x: edge.a.x + edge.ux * t + edge.nx * offset,
    y,
    z: edge.a.z + edge.uz * t + edge.nz * offset,
  };
}

/**
 * Индексы байков, где ставится балкон/лоджия, по правилу шаблона.
 */
export function balconyBayIndices(edge, balconyCfg) {
  if (!edge || !balconyCfg || edge.bays <= 0) return [];
  const skipEnd = Math.max(0, Number(balconyCfg.skipEndBays) || 0);
  const start = Math.max(0, Number(balconyCfg.startBay) || 0);
  const spacing = Math.max(1, Number(balconyCfg.spacingBays) || 1);
  const pairSize = Math.max(1, Math.floor(Number(balconyCfg.pairSize) || 1));
  const out = [];
  if (pairSize > 1) {
    // Сдвоенные балконы: группы по pairSize соседних байков с шагом spacingBays.
    for (let i = start; i + pairSize <= edge.bays - skipEnd; i += spacing) {
      for (let k = 0; k < pairSize; k++) out.push(i + k);
    }
  } else {
    for (let i = start; i < edge.bays - skipEnd; i++) {
      if ((i - start) % spacing === 0) out.push(i);
    }
  }
  if (out.length === 0 && edge.bays > 2 * skipEnd) out.push(Math.floor(edge.bays / 2));
  return out;
}

/**
 * Ограничивает список байков максимумом, равномерно распределяя выбранные.
 */
export function capEvenly(list, max) {
  if (!list || list.length <= max) return list || [];
  if (max <= 1) return [list[Math.floor(list.length / 2)]];
  const out = [];
  for (let i = 0; i < max; i++) {
    const idx = list[Math.min(list.length - 1, Math.round(i * (list.length - 1) / (max - 1)))];
    if (!out.includes(idx)) out.push(idx);
  }
  return out;
}

/**
 * Индексы байков входных групп.
 */
export function entranceBayIndices(edge, entranceCfg) {
  if (!edge || !entranceCfg || edge.bays <= 0) return [];
  const skipEnd = Math.max(0, Number(entranceCfg.skipEndBays) || 0);
  const start = Math.max(0, Number(entranceCfg.startBay) || 0);
  const spacing = Math.max(1, Number(entranceCfg.spacingBays) || 1);
  const out = [];
  for (let i = start; i < edge.bays - skipEnd; i++) {
    if ((i - start) % spacing === 0) out.push(i);
  }
  if (out.length === 0 && edge.bays > 2 * skipEnd) out.push(Math.floor(edge.bays / 2));
  return out;
}
