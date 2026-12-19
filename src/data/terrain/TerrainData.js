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
  let sumH = 0;
  let countH = 0;
  const sample = (x, z) => {
    const h = terrainData.getElevationAt(x, z);
    if (!Number.isFinite(h)) return;
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
    sumH += h;
    countH++;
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
    return { min: 0, max: 0, mean: 0, base: 0, foundation: 0 };
  }
  const base = maxH + FOOTPRINT_BASE_LIFT;
  const foundation = (base - minH) + FOUNDATION_MIN_DEPTH;
  return { min: minH, max: maxH, mean: countH > 0 ? sumH / countH : (minH + maxH) / 2, base, foundation };
}

/** Расстояние от точки до контура/полигонов здания (0 внутри). */
function recordDistance2D(record, x, z) {
  let inside = false;
  let best = Infinity;
  const segDist = (ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
  };
  const inRing = (ring) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (((a.z > z) !== (b.z > z)) && (x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x)) hit = !hit;
    }
    return hit;
  };
  for (const part of record.polygons || []) {
    const outer = part.outer || [];
    const holes = part.holes || [];
    if (outer.length >= 3 && inRing(outer)) {
      let inHole = false;
      for (const h of holes) if (h.length >= 3 && inRing(h)) { inHole = true; break; }
      if (!inHole) inside = true;
    }
    for (const ring of [outer, ...holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        best = Math.min(best, segDist(a.x, a.z, b.x, b.z));
      }
    }
  }
  return inside ? 0 : best;
}

function recordBBox(record) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const part of record.polygons || []) {
    for (const ring of [part.outer, ...(part.holes || [])]) {
      for (const p of ring || []) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : null;
}

function bboxGap(a, b) {
  const dx = Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX));
  const dz = Math.max(0, Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ));
  return Math.hypot(dx, dz);
}

/**
 * Уточняет сетку DEM в factor раз (шаг 40 → 20 м) для локальной планировки:
 * на грубой сетке подушка под одним домом неизбежно задевает соседние.
 */
export function resampleTerrainData(terrainData, factor = 2) {
  if (!terrainData || !(factor > 1) || !Number.isInteger(factor)) return terrainData;
  const { width, height, cellSize, origin } = terrainData;
  const nw = (width - 1) * factor + 1;
  const nh = (height - 1) * factor + 1;
  const cs = cellSize / factor;
  const heights = new Float32Array(nw * nh);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let iz = 0; iz < nh; iz++) {
    const z = origin.z + iz * cs;
    for (let ix = 0; ix < nw; ix++) {
      const x = origin.x + ix * cs;
      const h = (ix % factor === 0 && iz % factor === 0)
        ? terrainData.heights[(iz / factor) * width + ix / factor]
        : terrainData.getElevationAt(x, z);
      heights[iz * nw + ix] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  return new TerrainData({
    version: terrainData.version,
    source: terrainData.source,
    sourceUrl: terrainData.sourceUrl,
    attribution: terrainData.attribution,
    generatedAt: terrainData.generatedAt,
    zoom: terrainData.zoom,
    cellSize: cs,
    width: nw,
    height: nh,
    origin: { ...origin },
    bounds: { ...terrainData.bounds },
    lon0: terrainData.lon0,
    lat0: terrainData.lat0,
    kx: terrainData.kx,
    kz: terrainData.kz,
    waterLevel: terrainData.waterLevel,
    minElevation: Number.isFinite(minH) ? minH : terrainData.minElevation,
    maxElevation: Number.isFinite(maxH) ? maxH : terrainData.maxElevation,
    heights,
    isFallback: terrainData.isFallback,
  });
}

/** Применяет площадки для выбранных зданий к исходным высотам DEM. */
function applyGradePads(selected, selectedBoxes, originalHeights, terrainData, cfg) {
  const { inner, outer, mergeGap, cell } = cfg;
  terrainData.heights.set(originalHeights);
  const pads = [];
  for (let i = 0; i < selected.length; i++) {
    const record = selected[i];
    const b = selectedBoxes[i];
    if (!b) continue;
    const profile = computeFootprintTerrainProfile(record, terrainData);
    const target = Math.max(terrainData.waterLevel + 0.3, profile.mean);
    pads.push({ record, target, ...b });
  }
  if (!pads.length) return 0;
  // Соседние площадки с общей отметкой объединяем в террасу: разные отметки
  // в пределах одной ячейки DEM дают остаточный уклон под зданием.
  const parent = pads.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      const a = pads[i], b = pads[j];
      if (a.maxX + mergeGap < b.minX || b.maxX + mergeGap < a.minX
        || a.maxZ + mergeGap < b.minZ || b.maxZ + mergeGap < a.minZ) continue;
      union(i, j);
    }
  }
  const clusters = new Map();
  for (let i = 0; i < pads.length; i++) {
    const root = find(i);
    let c = clusters.get(root);
    if (!c) { c = { weight: 0, sum: 0, target: 0 }; clusters.set(root, c); }
    const area = Math.max(1, Number(pads[i].record.area) || 1);
    c.weight += area;
    c.sum += area * pads[i].target;
  }
  for (const c of clusters.values()) c.target = c.sum / Math.max(1e-6, c.weight);
  for (let i = 0; i < pads.length; i++) pads[i].target = clusters.get(find(i)).target;

  const { width, height, origin } = terrainData;
  const sumW = new Float32Array(width * height);
  const sumTarget = new Float32Array(width * height);
  for (const pad of pads) {
    const x0 = Math.max(0, Math.floor((pad.minX - outer - origin.x) / cell));
    const x1 = Math.min(width - 1, Math.ceil((pad.maxX + outer - origin.x) / cell));
    const z0 = Math.max(0, Math.floor((pad.minZ - outer - origin.z) / cell));
    const z1 = Math.min(height - 1, Math.ceil((pad.maxZ + outer - origin.z) / cell));
    for (let iz = z0; iz <= z1; iz++) {
      const z = origin.z + iz * cell;
      for (let ix = x0; ix <= x1; ix++) {
        const x = origin.x + ix * cell;
        if (x < pad.minX - outer || x > pad.maxX + outer || z < pad.minZ - outer || z > pad.maxZ + outer) continue;
        const d = recordDistance2D(pad.record, x, z);
        let w = 0;
        if (d <= inner) w = 1;
        else if (d < outer) {
          const t = 1 - (d - inner) / (outer - inner);
          w = t * t * (3 - 2 * t);
        }
        if (w <= 0) continue;
        const idx = iz * width + ix;
        sumW[idx] += w;
        sumTarget[idx] += w * pad.target;
      }
    }
  }
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (let i = 0; i < terrainData.heights.length; i++) {
    const wSum = sumW[i];
    if (wSum > 0) {
      const w = Math.min(1, wSum);
      const target = sumTarget[i] / wSum;
      const orig = terrainData.heights[i];
      terrainData.heights[i] = orig * (1 - w) + target * w;
    }
    const h = terrainData.heights[i];
    if (h < minElevation) minElevation = h;
    if (h > maxElevation) maxElevation = h;
  }
  if (Number.isFinite(minElevation)) terrainData.minElevation = minElevation;
  if (Number.isFinite(maxElevation)) terrainData.maxElevation = maxElevation;
  return pads.length;
}

/**
 * Выравнивает (планирует) рельеф под зданиями с большим перепадом высот.
 * Экстремальные уклоны (≥12 м) задают очаг; рядом с ними в ту же планировку
 * попадают крупные уклонистые дома, а затем — соседи, у которых иначе вырос
 * бы открытый фундамент. Площадка ставится на средней отметке пятна.
 * Мутирует terrainData.heights; вызывать до расчёта baseElevation.
 */
export function gradeTerrainForBuildings(records, terrainData, options = {}) {
  if (!terrainData || !records?.length) return 0;
  const threshold = Number(options.rangeThreshold) > 0 ? Number(options.rangeThreshold) : 12;
  const cell = terrainData.cellSize;
  const inner = Number(options.innerRadius) > 0 ? Number(options.innerRadius) : cell * 0.5;
  const outer = Number(options.outerRadius) > inner ? Number(options.outerRadius) : cell * 1.6;
  const mergeGap = Number(options.mergeGap) >= 0 ? Number(options.mergeGap) : cell * 0.75;
  const localRadius = Number(options.localRadius) >= 0 ? Number(options.localRadius) : 150;
  const localRange = Number(options.localRange) > 0 ? Number(options.localRange) : 4.5;
  const localMinArea = Number(options.localMinArea) >= 0 ? Number(options.localMinArea) : 1000;
  const increaseLimit = Number(options.foundationIncreaseLimit) >= 0
    ? Number(options.foundationIncreaseLimit) : 0.5;
  const maxPasses = Number(options.maxPasses) > 0 ? Number(options.maxPasses) : 10;

  const originalHeights = terrainData.heights.slice();
  const boxes = records.map((r) => recordBBox(r));
  const baseProfiles = records.map((r, i) => (boxes[i]
    ? computeFootprintTerrainProfile(r, terrainData) : { min: 0, max: 0, mean: 0, foundation: 0 }));
  const primaryIndexes = [];
  const primaryBoxes = [];
  for (let i = 0; i < records.length; i++) {
    if (!boxes[i]) continue;
    const p = baseProfiles[i];
    if (p.max - p.min >= threshold) {
      primaryIndexes.push(i);
      primaryBoxes.push(boxes[i]);
    }
  }
  if (!primaryIndexes.length) return 0;

  const selected = new Set(primaryIndexes);
  for (let i = 0; i < records.length; i++) {
    if (selected.has(i) || !boxes[i]) continue;
    const p = baseProfiles[i];
    if (p.max - p.min < localRange) continue;
    if ((Number(records[i].area) || 0) < localMinArea) continue;
    if (primaryBoxes.some((pb) => bboxGap(pb, boxes[i]) <= localRadius)) selected.add(i);
  }

  let padCount = 0;
  for (let pass = 0; pass < maxPasses; pass++) {
    const selectedIndexes = [...selected];
    padCount = applyGradePads(
      selectedIndexes.map((i) => records[i]),
      selectedIndexes.map((i) => boxes[i]),
      originalHeights,
      terrainData,
      { inner, outer, mergeGap, cell },
    );
    const added = [];
    for (let i = 0; i < records.length; i++) {
      if (selected.has(i) || !boxes[i]) continue;
      const profile = computeFootprintTerrainProfile(records[i], terrainData);
      if (profile.foundation - baseProfiles[i].foundation > increaseLimit) added.push(i);
    }
    if (!added.length) break;
    for (const i of added) selected.add(i);
  }
  return padCount;
}

/**
 * Базовая (верхняя) отметка земли под зданием: максимум рельефа по футпринту.
 * Фундамент/цоколь опускается до минимума рельефа минус запас (см. profile).
 */
export function computeFootprintBaseElevation(record, terrainData) {
  return computeFootprintTerrainProfile(record, terrainData).base;
}
