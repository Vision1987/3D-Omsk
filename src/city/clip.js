/**
 * Обрезка геометрии по границам города: overpass возвращает отношения/ways
 * целиком, даже если они лишь частично попадают в bbox запроса.
 */

/**
 * Sutherland–Hodgman: кольцо (Vector3-подобные {x,z}) по прямоугольному окну.
 */
export function clipRing(ring, win) {
  const edges = [
    { inside: (p) => p.x >= win.minX, cut: (a, b) => ({ x: win.minX, z: a.z + ((b.z - a.z) * (win.minX - a.x)) / (b.x - a.x) }) },
    { inside: (p) => p.x <= win.maxX, cut: (a, b) => ({ x: win.maxX, z: a.z + ((b.z - a.z) * (win.maxX - a.x)) / (b.x - a.x) }) },
    { inside: (p) => p.z >= win.minZ, cut: (a, b) => ({ x: a.x + ((b.x - a.x) * (win.minZ - a.z)) / (b.z - a.z), z: win.minZ }) },
    { inside: (p) => p.z <= win.maxZ, cut: (a, b) => ({ x: a.x + ((b.x - a.x) * (win.maxZ - a.z)) / (b.z - a.z), z: win.maxZ }) },
  ];

  let output = ring;
  for (const edge of edges) {
    if (output.length === 0) break;
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const curIn = edge.inside(cur);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) output.push(edge.cut(prev, cur));
        output.push(cur);
      } else if (prevIn) {
        output.push(edge.cut(prev, cur));
      }
    }
  }
  return output;
}

/**
 * Обрезка полилинии по окну (Liang–Barsky на сегмент).
 * Возвращает массив непрерывных кусков внутри окна.
 */
export function clipPolyline(points, win) {
  const pieces = [];
  let current = null;

  for (let i = 0; i < points.length - 1; i++) {
    const seg = clipSegment(points[i], points[i + 1], win);
    if (!seg) {
      if (current) { pieces.push(current); current = null; }
      continue;
    }
    const [a, b] = seg;
    if (!current) {
      current = [a, b];
    } else {
      const last = current[current.length - 1];
      if (Math.abs(last.x - a.x) < 1e-6 && Math.abs(last.z - a.z) < 1e-6) {
        current.push(b);
      } else {
        pieces.push(current);
        current = [a, b];
      }
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

function clipSegment(a, b, win) {
  const dx = b.x - a.x, dz = b.z - a.z;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [a.x - win.minX, win.maxX - a.x, a.z - win.minZ, win.maxZ - a.z];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
  }
  return [
    { x: a.x + t0 * dx, z: a.z + t0 * dz },
    { x: a.x + t1 * dx, z: a.z + t1 * dz },
  ];
}
