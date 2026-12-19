/**
 * Кит процедурных деталей: сырые буферы по классам материалов и простые примитивы
 * (box, quad, slab, railBars, screenPanel, steps, canopy, chimney).
 * Геометрия пишется в мировых координатах и затем сливается в батчи тайлов.
 */
import { Mesh, VertexData } from '@babylonjs/core';

export function framePoint(frame, t, n, y) {
  return {
    x: frame.a.x + frame.ux * t + frame.nx * n,
    y,
    z: frame.a.z + frame.uz * t + frame.nz * n,
  };
}

export function facadeFrame(edge, origin = null) {
  return {
    a: origin ? { x: origin.x, z: origin.z } : { x: edge.a.x, z: edge.a.z },
    ux: edge.ux, uz: edge.uz,
    nx: edge.nx, nz: edge.nz,
  };
}

export class DetailBuffer {
  constructor() {
    /** @type {Map<string, {positions:number[], normals:number[], uvs:number[], indices:number[]}>} */
    this.byClass = new Map();
  }

  dataFor(classKey) {
    let d = this.byClass.get(classKey);
    if (!d) {
      d = { positions: [], normals: [], uvs: [], windowMeta: [], indices: [] };
      this.byClass.set(classKey, d);
    }
    return d;
  }

  addQuad(classKey, p0, p1, p2, p3, nx, ny, nz, uvOverride = null, vertexMeta = null) {
    const d = this.dataFor(classKey);
    // Согласуем обход вершин с заданной нормалью: (p1-p0)x(p2-p0) должен
    // смотреть в ту же сторону, что и нормаль (иначе будут тёмные/вывернутые грани).
    const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
    const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    let pts = [p0, p1, p2, p3];
    let uv = uvOverride
      ? uvOverride.map((p) => [p[0], p[1]])
      : [[0, 0], [1, 0], [1, 1], [0, 1]];
    if (cx * nx + cy * ny + cz * nz < 0) {
      pts = [p0, p3, p2, p1];
      uv = [uv[0], uv[3], uv[2], uv[1]];
    }
    const base = d.positions.length / 3;
    for (let i = 0; i < 4; i++) {
      d.positions.push(pts[i].x, pts[i].y, pts[i].z);
      d.normals.push(nx, ny, nz);
      d.uvs.push(uv[i][0], uv[i][1]);
      if (classKey === 'windowGlow' || vertexMeta) {
        const m = vertexMeta || [0, 0, 1, 0];
        d.windowMeta.push(m[0] ?? 0, m[1] ?? 0, m[2] ?? 1, m[3] ?? 0);
      }
    }
    d.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addTriangle(classKey, p0, p1, p2, nx, ny, nz) {
    const d = this.dataFor(classKey);
    const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
    const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const pts = (cx * nx + cy * ny + cz * nz < 0) ? [p0, p2, p1] : [p0, p1, p2];
    const base = d.positions.length / 3;
    const uv = [[0, 0], [1, 0], [0, 1]];
    for (let i = 0; i < 3; i++) {
      d.positions.push(pts[i].x, pts[i].y, pts[i].z);
      d.normals.push(nx, ny, nz);
      d.uvs.push(uv[i][0], uv[i][1]);
    }
    d.indices.push(base, base + 1, base + 2);
  }

  /** Ориентированный бокс в локальном фрейме фасада/кровли. */
  addBoxLocal(classKey, frame, center, size) {
    const t0 = center.t - size.t / 2, t1 = center.t + size.t / 2;
    const n0 = center.n - size.n / 2, n1 = center.n + size.n / 2;
    const y0 = center.y - size.y / 2, y1 = center.y + size.y / 2;
    if (size.t <= 0 || size.n <= 0 || size.y <= 0) return;
    const P = (t, n, y) => framePoint(frame, t, n, y);
    const unx = frame.ux, unz = frame.uz;
    const nnx = frame.nx, nnz = frame.nz;
    // +u / -u
    this.addQuad(classKey, P(t1, n0, y0), P(t1, n1, y0), P(t1, n1, y1), P(t1, n0, y1), unx, 0, unz);
    this.addQuad(classKey, P(t0, n1, y0), P(t0, n0, y0), P(t0, n0, y1), P(t0, n1, y1), -unx, 0, -unz);
    // +n / -n
    this.addQuad(classKey, P(t1, n1, y0), P(t0, n1, y0), P(t0, n1, y1), P(t1, n1, y1), nnx, 0, nnz);
    this.addQuad(classKey, P(t0, n0, y0), P(t1, n0, y0), P(t1, n0, y1), P(t0, n0, y1), -nnx, 0, -nnz);
    // +y / -y
    this.addQuad(classKey, P(t0, n0, y1), P(t1, n0, y1), P(t1, n1, y1), P(t0, n1, y1), 0, 1, 0);
    this.addQuad(classKey, P(t0, n1, y0), P(t1, n1, y0), P(t1, n0, y0), P(t0, n0, y0), 0, -1, 0);
  }

  /** Мировой бокс, ориентированный по осям X/Z (для кровельного оборудования). */
  addBoxWorld(classKey, { x, y, z, w, h, d }) {
    const frame = { a: { x: 0, z: 0 }, ux: 1, uz: 0, nx: 0, nz: 1 };
    this.addBoxLocal(classKey, frame, { t: x, n: z, y }, { t: w, n: d, y: h });
  }

  /** Бокс, ориентированный по произвольной оси u (для труб вдоль конька). */
  addBoxOriented(classKey, center, size, ux, uz) {
    const len = Math.hypot(ux, uz) || 1;
    const nx = uz / len, nz = -ux / len;
    const frame = { a: { x: 0, z: 0 }, ux: ux / len, uz: uz / len, nx, nz };
    this.addBoxLocal(classKey, frame, { t: center.x * frame.ux + center.z * frame.uz, n: center.x * nx + center.z * nz, y: center.y }, size);
  }

  /**
   * Полоса/пояс по ребру: внешняя грань + верх (+ низ/внутренняя по флагам).
   */
  addBand(classKey, frame, edgeLength, { n0, n1, y0, y1, outer = true, inner = false, top = true, bottom = false }) {
    const P = (t, n, y) => framePoint(frame, t, n, y);
    const t0 = 0, t1 = edgeLength;
    if (outer) {
      this.addQuad(classKey, P(t0, n1, y0), P(t1, n1, y0), P(t1, n1, y1), P(t0, n1, y1), frame.nx, 0, frame.nz);
    }
    if (inner) {
      this.addQuad(classKey, P(t1, n0, y0), P(t0, n0, y0), P(t0, n0, y1), P(t1, n0, y1), -frame.nx, 0, -frame.nz);
    }
    if (top) {
      this.addQuad(classKey, P(t0, n0, y1), P(t1, n0, y1), P(t1, n1, y1), P(t0, n1, y1), 0, 1, 0);
    }
    if (bottom) {
      this.addQuad(classKey, P(t0, n1, y0), P(t1, n1, y0), P(t1, n0, y0), P(t0, n0, y0), 0, -1, 0);
    }
  }

  classKeys() {
    return [...this.byClass.keys()];
  }

  triangleCount(classKey = null) {
    if (classKey) {
      const d = this.byClass.get(classKey);
      return d ? d.indices.length / 3 : 0;
    }
    let n = 0;
    for (const d of this.byClass.values()) n += d.indices.length / 3;
    return n;
  }

  /** Дописывает содержимое другого буфера/класса со сдвигом индексов. */
  appendData(classKey, data) {
    const target = this.dataFor(classKey);
    const base = target.positions.length / 3;
    for (let i = 0; i < data.positions.length; i++) target.positions.push(data.positions[i]);
    for (let i = 0; i < data.normals.length; i++) target.normals.push(data.normals[i]);
    for (let i = 0; i < data.uvs.length; i++) target.uvs.push(data.uvs[i]);
    if (data.windowMeta) {
      for (let i = 0; i < data.windowMeta.length; i++) target.windowMeta.push(data.windowMeta[i]);
    }
    for (let i = 0; i < data.indices.length; i++) target.indices.push(data.indices[i] + base);
  }
}

export function offsetData(data, dx, dy, dz) {
  if (!dx && !dy && !dz) return data;
  const p = data.positions.slice();
  for (let i = 0; i < p.length; i += 3) {
    p[i] += dx; p[i + 1] += dy; p[i + 2] += dz;
  }
  return {
    positions: p, normals: data.normals, uvs: data.uvs,
    windowMeta: data.windowMeta, indices: data.indices,
  };
}

export function createDetailMesh(name, scene, data, material) {
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  // Компактные типизированные буферы (Buffer._data хранит переданный массив).
  vd.positions = data.positions instanceof Float32Array ? data.positions : new Float32Array(data.positions);
  vd.normals = data.normals instanceof Float32Array ? data.normals : new Float32Array(data.normals);
  vd.uvs = data.uvs instanceof Float32Array ? data.uvs : new Float32Array(data.uvs);
  vd.indices = data.indices instanceof Uint32Array ? data.indices : new Uint32Array(data.indices);
  vd.applyToMesh(mesh);
  if (data.windowMeta?.length) {
    mesh.setVerticesData('windowMeta', new Float32Array(data.windowMeta), false, 4);
  }
  if (material) mesh.material = material;
  return mesh;
}

// --- Примитивы для генератора деталей ---

export function slab(buffer, classKey, frame, { t, n, y, width, depth, thickness }) {
  buffer.addBoxLocal(classKey, frame, { t, n, y }, { t: width, n: depth, y: thickness });
}

export function railBars(buffer, classKey, frame, {
  t, n, yBottom, width, height, bars = 2, barSize = 0.05,
  depth = 0, sideBars = 2, frontBars = 0,
}) {
  if (depth > 0 || frontBars > 0) {
    return railingLattice(buffer, classKey, frame, {
      t, n, yBottom, width, height, depth,
      frontBars: frontBars || Math.max(2, bars || 2),
      sideBars,
      barWidth: barSize,
      railThickness: Math.max(0.045, barSize),
    });
  }
  const count = Math.max(1, bars);
  for (let i = 0; i < count; i++) {
    const y = yBottom + height * (count === 1 ? 1 : i / (count - 1));
    buffer.addBoxLocal(classKey, frame, { t, n, y }, { t: width, n: barSize, y: barSize });
  }
}

/**
 * Балконная решётка: передняя плоскость (поручень/низ + вертикальные прутья)
 * и боковые ограждения от передней плоскости до стены (n=0).
 * Тонкие элементы — крестовые плоские планки (видны с любого ракурса),
 * нормали/обход согласованы через addQuad.
 */
export function railingLattice(buffer, classKey, frame, {
  t, n, yBottom, width, height, depth = 0,
  frontBars = 6, sideBars = 2,
  barWidth = 0.045, railThickness = 0.055,
}) {
  const P = (tt, nn, yy) => framePoint(frame, tt, nn, yy);
  const yTop = yBottom + height;
  const halfW = width / 2;
  const addVertBar = (tb, nb, y0, y1, crossAxis = 'u') => {
    // Плоская планка в плоскости фасада (нормаль n) + крестовая (нормаль u).
    const hw = barWidth / 2;
    buffer.addQuad(classKey,
      P(tb - hw, nb, y0), P(tb + hw, nb, y0), P(tb + hw, nb, y1), P(tb - hw, nb, y1),
      frame.nx, 0, frame.nz);
    if (crossAxis === 'u') {
      buffer.addQuad(classKey,
        P(tb, nb - hw, y0), P(tb, nb + hw, y0), P(tb, nb + hw, y1), P(tb, nb - hw, y1),
        frame.ux, 0, frame.uz);
    }
  };
  const addHorizRail = (tc, nc, yc, len, normalAxis = 'n', alongT = true) => {
    const ht = railThickness / 2;
    if (alongT) {
      const t0 = tc - len / 2, t1 = tc + len / 2;
      if (normalAxis === 'n') {
        buffer.addQuad(classKey, P(t0, nc, yc - ht), P(t1, nc, yc - ht), P(t1, nc, yc + ht), P(t0, nc, yc + ht), frame.nx, 0, frame.nz);
        buffer.addQuad(classKey, P(t0, nc, yc + ht), P(t1, nc, yc + ht), P(t1, nc + railThickness, yc + ht), P(t0, nc + railThickness, yc + ht), 0, 1, 0);
      } else {
        buffer.addQuad(classKey, P(t0, nc - ht, yc), P(t1, nc - ht, yc), P(t1, nc + ht, yc), P(t0, nc + ht, yc), 0, 1, 0);
      }
    } else {
      const n0 = nc - len / 2, n1 = nc + len / 2;
      // Боковая планка в плоскости t=const (вдоль n).
      buffer.addQuad(classKey, P(tc, n0, yc - ht), P(tc, n1, yc - ht), P(tc, n1, yc + ht), P(tc, n0, yc + ht), frame.ux, 0, frame.uz);
      buffer.addQuad(classKey, P(tc, n0, yc + ht), P(tc, n1, yc + ht), P(tc + railThickness, n1, yc + ht), P(tc + railThickness, n0, yc + ht), 0, 1, 0);
    }
  };

  // Передняя плоскость: верхний/нижний поручень и вертикальные прутья.
  addHorizRail(t, n, yTop, width, 'n', true);
  addHorizRail(t, n, yBottom + railThickness / 2, width, 'n', true);
  const count = Math.max(2, frontBars);
  for (let i = 0; i < count; i++) {
    const tb = t - halfW + barWidth + (width - 2 * barWidth) * (i / (count - 1));
    addVertBar(tb, n, yBottom, yTop);
  }
  // Угловые стойки.
  addVertBar(t - halfW + barWidth / 2, n, yBottom, yTop);
  addVertBar(t + halfW - barWidth / 2, n, yBottom, yTop);

  if (depth > 0) {
    // Боковые ограждения: две плоскости t = t±halfW, вдоль n от 0 до depth.
    for (const side of [-1, 1]) {
      const ts = t + side * (halfW - railThickness / 2);
      addHorizRail(ts, depth / 2, yTop, depth, 'u', false);
      addHorizRail(ts, depth / 2, yBottom + railThickness / 2, depth, 'u', false);
      const sCount = Math.max(1, sideBars);
      for (let i = 0; i < sCount; i++) {
        const nb = (depth - barWidth) * ((i + 1) / (sCount + 1));
        buffer.addQuad(classKey,
          P(ts, nb, yBottom), P(ts + (side < 0 ? railThickness : -railThickness), nb, yBottom),
          P(ts + (side < 0 ? railThickness : -railThickness), nb, yTop), P(ts, nb, yTop),
          frame.ux * side, 0, frame.uz * side);
      }
    }
  }
}

export function screenPanel(buffer, classKey, frame, {
  t, n, yBottom, width, height, thickness = 0.06,
}) {
  buffer.addBoxLocal(classKey, frame, { t, n, y: yBottom + height / 2 }, { t: width, n: thickness, y: height });
}

export function steps(buffer, classKey, frame, {
  t, nStart, yBase, width, steps: stepCount = 3, rise = 0.12, run = 0.35,
}) {
  const count = Math.max(1, stepCount);
  for (let i = 0; i < count; i++) {
    const h = rise * (count - i);
    const n = nStart + run * (i + 0.5);
    buffer.addBoxLocal(classKey, frame, { t, n, y: yBase + h / 2 }, { t: width, n: run + 0.01, y: h });
  }
}

export function canopy(buffer, classKey, frame, {
  t, n, y, width, depth, thickness = 0.16,
}) {
  buffer.addBoxLocal(classKey, frame, { t, n, y }, { t: width, n: depth, y: thickness });
}

export function chimney(buffer, classKey, { x, y, z, w = 0.55, h = 1.5, d = 0.55, ux = 1, uz = 0 }) {
  buffer.addBoxOriented(classKey, { x, y, z }, { t: w, n: d, y: h }, ux, uz);
}
