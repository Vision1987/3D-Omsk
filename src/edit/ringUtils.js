/**
 * Геометрия колец для редактирования и экспорта (2D-массивы [x, y]).
 * Знаковая площадь — shoelace; простота — попарный тест пересечений
 * несмежных рёбер (O(n²), допустимо для малых колец футпринтов).
 */

export function signedArea(pts) {
  let sum = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function orient(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function properlyIntersects(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function isSimpleRing(pts) {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // смежные рёбра
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (properlyIntersects(a, b, c, d)) return false;
    }
  }
  return true;
}

/**
 * Замыкает кольцо lon/lat (первая позиция совпадает с последней).
 */
export function closeRing(ring) {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring;
}

/**
 * Нормализует обход кольца: ccw=true — против часовой (положительная
 * знаковая площадь), иначе по часовой. RFC 7946: внешние CCW, дырки CW.
 */
export function orientRing(ring, ccw) {
  const area = signedArea(ring);
  if ((ccw && area < 0) || (!ccw && area > 0)) ring.reverse();
  return ring;
}