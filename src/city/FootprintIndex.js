/**
 * Пространственный индекс футпринтов для проверки коллизий (design D7).
 * Равномерная сетка + point-in-polygon (ray casting).
 */
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z;
    const xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export class FootprintIndex {
  constructor(records, extraPolygons = [], cellSize = 50) {
    this.cellSize = cellSize;
    this.cells = new Map();

    const allPolygons = [];
    for (const record of records) {
      for (const poly of record.polygons) allPolygons.push(poly);
    }
    allPolygons.push(...extraPolygons);

    for (const poly of allPolygons) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const v of poly.outer) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }
      const x0 = Math.floor(minX / cellSize), x1 = Math.floor(maxX / cellSize);
      const z0 = Math.floor(minZ / cellSize), z1 = Math.floor(maxZ / cellSize);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = `${cx},${cz}`;
          let list = this.cells.get(key);
          if (!list) { list = []; this.cells.set(key, list); }
          list.push(poly);
        }
      }
    }
  }

  contains(x, z) {
    const key = `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
    const list = this.cells.get(key);
    if (!list) return false;
    for (const poly of list) {
      if (pointInRing(x, z, poly.outer) && !poly.holes.some((h) => pointInRing(x, z, h))) {
        return true;
      }
    }
    return false;
  }
}
