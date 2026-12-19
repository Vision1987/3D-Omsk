/**
 * Высотная модель рельефа Omsk: загрузка локального DEM, билинейная интерполяция
 * и flat-fallback при отсутствии данных.
 */

export class TerrainData {
  /**
   * @param {object} data JSON из public/data/omsk_terrain.json
   */
  constructor(data) {
    this.version = data.version ?? 1;
    this.source = data.source || 'unknown';
    this.sourceUrl = data.sourceUrl || '';
    this.attribution = data.attribution || '';
    this.generatedAt = data.generatedAt || null;
    this.zoom = data.zoom ?? null;
    this.cellSize = Number(data.cellSize);
    this.width = Number(data.width);
    this.height = Number(data.height);
    this.origin = { x: Number(data.origin?.x), z: Number(data.origin?.z) };
    this.bounds = {
      minX: Number(data.bounds?.minX ?? this.origin.x),
      maxX: Number(data.bounds?.maxX ?? (this.origin.x + (this.width - 1) * this.cellSize)),
      minZ: Number(data.bounds?.minZ ?? this.origin.z),
      maxZ: Number(data.bounds?.maxZ ?? (this.origin.z + (this.height - 1) * this.cellSize)),
    };
    this.lon0 = Number(data.lon0);
    this.lat0 = Number(data.lat0);
    this.kx = Number(data.kx);
    this.kz = Number(data.kz);
    this.waterLevel = Number(data.waterLevel ?? 0);
    this.minElevation = Number(data.minElevation ?? 0);
    this.maxElevation = Number(data.maxElevation ?? 0);
    this.heights = data.heights instanceof Float32Array
      ? data.heights
      : Float32Array.from(data.heights || []);
    this.isFallback = Boolean(data.isFallback);

    if (!(this.width >= 2 && this.height >= 2 && this.cellSize > 0)) {
      throw new Error('TerrainData: некорректные размеры сетки');
    }
    if (this.heights.length !== this.width * this.height) {
      throw new Error(`TerrainData: высот ${this.heights.length}, ожидалось ${this.width * this.height}`);
    }
  }

  /**
   * @param {object} json
   * @returns {TerrainData}
   */
  static fromJSON(json) {
    if (!json || json.version !== 1) throw new Error('TerrainData: неподдерживаемая версия DEM');
    return new TerrainData(json);
  }

  /**
   * Плоский fallback для отсутствующего/битого DEM.
   * @param {object} projection
   * @returns {TerrainData}
   */
  static createFallback(projection) {
    const b = projection?.bounds || { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
    const minX = b.minX - 1000, maxX = b.maxX + 1000;
    const minZ = b.minZ - 1000, maxZ = b.maxZ + 1000;
    const cellSize = Math.max(100, Math.ceil(Math.max(maxX - minX, maxZ - minZ) / 2));
    const width = 3, height = 3;
    return new TerrainData({
      version: 1, source: 'flat-fallback', attribution: '',
      cellSize, width, height,
      origin: { x: minX, z: minZ },
      bounds: { minX, maxX, minZ, maxZ },
      lon0: projection?.lon0 ?? 0, lat0: projection?.lat0 ?? 0,
      kx: projection?.kx ?? 111320, kz: projection?.kz ?? 110574,
      waterLevel: 0, minElevation: 0, maxElevation: 0,
      heights: new Float32Array(width * height),
      isFallback: true,
    });
  }

  /**
   * Билинейная интерполяция высоты в локальных метрах.
   * Вне границ — clamp к ближайшему краю; при NaN — 0.
   */
  getElevationAt(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const fx = (x - this.origin.x) / this.cellSize;
    const fz = (z - this.origin.z) / this.cellSize;
    const cx = Math.max(0, Math.min(this.width - 1, fx));
    const cz = Math.max(0, Math.min(this.height - 1, fz));
    const x0 = Math.floor(cx), z0 = Math.floor(cz);
    const x1 = Math.min(x0 + 1, this.width - 1);
    const z1 = Math.min(z0 + 1, this.height - 1);
    const dx = cx - x0, dz = cz - z0;
    const h00 = this.heights[z0 * this.width + x0];
    const h10 = this.heights[z0 * this.width + x1];
    const h01 = this.heights[z1 * this.width + x0];
    const h11 = this.heights[z1 * this.width + x1];
    // Интерполяция по тем же треугольникам, что в Terrain.js:
    // диагональ (x0,z0)-(x1,z1), без расхождения поверхности меша и выборки.
    let h;
    if (dx >= dz) {
      h = h00 + dx * (h10 - h00) + dz * (h11 - h10);
    } else {
      h = h00 + dz * (h01 - h00) + dx * (h11 - h01);
    }
    return Number.isFinite(h) ? h : 0;
  }

  /** Высота по широте/долготе (WGS84), через локальную проекцию. */
  getElevationAtLatLon(lat, lon) {
    const x = (lon - this.lon0) * this.kx;
    const z = (lat - this.lat0) * this.kz;
    return this.getElevationAt(x, z);
  }
}

const FOOTPRINT_SAMPLE_STEP = 8;
const FOOTPRINT_BASE_LIFT = 0.02;
const FOUNDATION_MIN_DEPTH = 1.5;

/**
 * Профиль рельефа под футпринтом здания:
 * min/max высота земли, отметка верха цоколя (по максимуму, чтобы рельеф не
 * «съедал» этажи на склоне) и глубина фундамента до низа ниже минимума.
 * Точки сэмплируются вдоль всех рёбер с шагом ~8 м и по центроиду.
 */
export function computeFootprintTerrainProfile(record, terrainData) {
  if (!terrainData) return { min: 0, max: 0, base: 0, foundation: 0 };
  let minH = Infinity;
  let maxH = -Infinity;
  const sample = (x, z) => {
    const h = terrainData.getElevationAt(x, z);
    if (!Number.isFinite(h)) return;
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  };
  if (record.centroid) sample(record.centroid.x, record.centroid.z);
  for (const part of record.polygons || []) {
    for (const ring of [part.outer, ...(part.holes || [])]) {
      if (!ring || ring.length < 2) continue;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 1e-6) { sample(a.x, a.z); continue; }
        const steps = Math.max(1, Math.ceil(len / FOOTPRINT_SAMPLE_STEP));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          sample(a.x + dx * t, a.z + dz * t);
        }
      }
    }
  }
  if (!Number.isFinite(minH) || !Number.isFinite(maxH)) {
    return { min: 0, max: 0, base: 0, foundation: 0 };
  }
  const base = maxH + FOOTPRINT_BASE_LIFT;
  const foundation = (base - minH) + FOUNDATION_MIN_DEPTH;
  return { min: minH, max: maxH, base, foundation };
}

/**
 * Базовая (верхняя) отметка земли под зданием: максимум рельефа по футпринту.
 * Фундамент/цоколь опускается до минимума рельефа минус запас (см. profile).
 */
export function computeFootprintBaseElevation(record, terrainData) {
  return computeFootprintTerrainProfile(record, terrainData).base;
}
