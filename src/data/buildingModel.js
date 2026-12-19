/**
 * Модель записи здания из OSM-фичи (design D2): высота, категория, метаданные.
 * Высоты детерминированы: джиттер зависит только от OSM id.
 */
import { Vector3 } from '@babylonjs/core';

const RESIDENTIAL_TYPES = new Set([
  'detached', 'house', 'apartments', 'residential', 'yes', 'semidetached_house',
  'terrace', 'farm', 'hut', 'cabin', 'dormitory', 'bungalow', 'static_caravan', 'houseboat',
]);
const COMMERCIAL_TYPES = new Set([
  'retail', 'office', 'commercial', 'service', 'supermarket', 'shop', 'kiosk', 'hotel',
  'industrial', 'warehouse', 'manufacture', 'factory', 'plant', 'civic', 'public',
  'government', 'hospital', 'school', 'university', 'kindergarten', 'college',
  'restaurant', 'cafe', 'fast_food', 'bank', 'pharmacy',
]);
const TRANSPORT_TYPES = new Set(['transportation', 'train_station', 'parking']);
const RELIGIOUS_TYPES = new Set(['cathedral', 'church', 'chapel', 'monastery', 'temple', 'mosque', 'synagogue']);
const LANDMARK_TYPES = new Set(['theatre', 'museum', 'cinema', 'library', 'monument', 'memorial', 'castle', 'palace', 'townhall']);

const FALLBACK_FLOORS = {
  detached: 2, house: 2, yes: 2,
  apartments: 5,
  garages: 1, garage: 1, shed: 1, roof: 1,
  retail: 3, office: 3, service: 3, commercial: 3,
};
const DEFAULT_FLOORS = 2;
const METERS_PER_FLOOR = 3;

export const TYPE_LABELS = {
  detached: 'Частный жилой дом',
  house: 'Жилой дом',
  apartments: 'Многоквартирный дом',
  residential: 'Жилое здание',
  yes: 'Здание',
  semidetached_house: 'Блокированный жилой дом',
  terrace: 'Террасный жилой дом',
  dormitory: 'Общежитие',
  garages: 'Гаражный кооператив',
  garage: 'Гараж',
  shed: 'Хозпостройка',
  roof: 'Навес',
  barn: 'Сарай',
  greenhouse: 'Теплица',
  retail: 'Торговое здание',
  office: 'Офисное здание',
  commercial: 'Коммерческое здание',
  service: 'Служебное здание',
  supermarket: 'Супермаркет',
  shop: 'Магазин',
  kiosk: 'Киоск',
  hotel: 'Гостиница',
  industrial: 'Промышленное здание',
  warehouse: 'Склад',
  manufacture: 'Производственное здание',
  factory: 'Завод',
  plant: 'Завод',
  school: 'Школа',
  kindergarten: 'Детский сад',
  university: 'Университет',
  college: 'Колледж',
  hospital: 'Больница',
  civic: 'Общественное здание',
  public: 'Общественное здание',
  government: 'Государственное учреждение',
  library: 'Библиотека',
  museum: 'Музей',
  theatre: 'Театр',
  cinema: 'Кинотеатр',
  restaurant: 'Ресторан',
  cafe: 'Кафе',
  fast_food: 'Кафе быстрого питания',
  bank: 'Банк',
  pharmacy: 'Аптека',
  church: 'Церковь',
  cathedral: 'Собор',
  chapel: 'Часовня',
  monastery: 'Монастырь',
  temple: 'Храм',
  mosque: 'Мечеть',
  synagogue: 'Синагога',
  transportation: 'Транспортное здание',
  train_station: 'Вокзал',
  parking: 'Парковка',
  construction: 'Строящееся здание',
  ruins: 'Руины',
};

export const CATEGORY_LABELS = {
  residential: 'Жилое',
  commercial: 'Коммерческое',
  transport: 'Транспорт',
  landmark: 'Достопримечательность',
  other: 'Прочее',
};

export function typeLabel(type) {
  return TYPE_LABELS[type] || `Здание (${type})`;
}

export function categorize(type, name) {
  if (RELIGIOUS_TYPES.has(type)) return 'landmark';
  if (name && LANDMARK_TYPES.has(type)) return 'landmark';
  if (RESIDENTIAL_TYPES.has(type)) return 'residential';
  if (COMMERCIAL_TYPES.has(type)) return 'commercial';
  if (TRANSPORT_TYPES.has(type)) return 'transport';
  return 'other';
}

function hashId(id) {
  let h = 5381;
  for (let i = 0; i < id.length; i++) {
    h = ((h << 5) + h + id.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Приоритет: height > building:levels × 3 > запасная этажность по типу.
 * Джиттер ±10% детерминирован по OSM id.
 */
export function deriveHeight(props, id) {
  const explicit = parseFloat(props.height);
  const levels = parseFloat(props['building:levels']);
  let floors, base;
  if (Number.isFinite(explicit) && explicit > 0) {
    base = explicit;
    floors = Math.max(1, Math.round(base / METERS_PER_FLOOR));
  } else if (Number.isFinite(levels) && levels > 0) {
    floors = levels;
    base = levels * METERS_PER_FLOOR;
  } else {
    floors = FALLBACK_FLOORS[props.building] ?? DEFAULT_FLOORS;
    base = floors * METERS_PER_FLOOR;
  }
  const jitter = 0.9 + (0.2 * (hashId(String(id)) % 1000)) / 1000;
  return { height: base * jitter, floors };
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

function ringCentroid(ring) {
  let x = 0, z = 0;
  for (const p of ring) { x += p.x; z += p.z; }
  return new Vector3(x / ring.length, 0, z / ring.length);
}

/**
 * Пересчитывает площадь и центроид записи после правок геометрии
 * (тем же алгоритмом, что при построении модели).
 */
export function recomputeGeometry(record) {
  let area = 0;
  let cx = 0, cz = 0;
  for (const p of record.polygons) {
    const partArea = ringArea(p.outer) - p.holes.reduce((s, h) => s + ringArea(h), 0);
    const c = ringCentroid(p.outer);
    area += partArea;
    cx += c.x * partArea;
    cz += c.z * partArea;
  }
  record.area = area;
  record.centroid = area > 0
    ? new Vector3(cx / area, 0, cz / area)
    : ringCentroid(record.polygons[0].outer);
}

/**
 * Подпись здания для UI: имя, либо тип + адрес, либо тип + этажность.
 */
export function buildingLabel(record) {
  if (record.name) return record.name;
  const label = typeLabel(record.type);
  if (record.address) return `${label}, ${record.address}`;
  return `${label}, ${Math.round(record.floors)} эт.`;
}

export function buildingDescription(record) {
  const parts = [`${typeLabel(record.type)}.`];
  if (record.address) parts.push(`Адрес: ${record.address}.`);
  parts.push(`Этажность: ${Math.round(record.floors)}.`);
  return parts.join(' ');
}

export function buildBuildingRecords(geojson, projection, curatedNames) {
  const records = [];
  const toLocal = ([lon, lat]) => {
    const { x, z } = projection.project(lon, lat);
    return new Vector3(x, 0, z);
  };

  for (const f of geojson.features) {
    const geomType = f.geometry?.type;
    // MultiPolygon — одно здание с несколькими частями; не-здания (LineString и пр.) пропускаем.
    const polysRaw =
      geomType === 'Polygon' ? [f.geometry.coordinates] :
      geomType === 'MultiPolygon' ? f.geometry.coordinates : null;
    if (!polysRaw) continue;

    const props = f.properties || {};
    const id = String(props['@id'] || f.id || `feature_${records.length}`);

    const polygons = polysRaw.map((rings) => ({
      outer: rings[0].map(toLocal),
      holes: rings.slice(1).map((r) => r.map(toLocal)),
    }));

    const { height, floors } = deriveHeight(props, id);
    const name = props.name || null;
    const street = props['addr:street'] || null;
    const houseNumber = props['addr:housenumber'] || null;
    const address = street ? (houseNumber ? `${street}, ${houseNumber}` : street) : null;
    const type = props.building || 'yes';

    let category = categorize(type, name);
    if (name && curatedNames.has(name.toLowerCase())) category = 'landmark';

    let area = 0;
    let cx = 0, cz = 0;
    for (const p of polygons) {
      const partArea = ringArea(p.outer) - p.holes.reduce((s, h) => s + ringArea(h), 0);
      const c = ringCentroid(p.outer);
      area += partArea;
      cx += c.x * partArea;
      cz += c.z * partArea;
    }
    const centroid = area > 0
      ? new Vector3(cx / area, 0, cz / area)
      : ringCentroid(polygons[0].outer);

    records.push({
      id,
      osmId: id,
      // Исходная фича для экспорта правок без потерь (все теги и геометрия).
      feature: f,
      name,
      type,
      category,
      floors,
      height,
      polygons,
      centroid,
      area,
      street,
      houseNumber,
      address,
      layer: 'buildings',
      facadeMaterial: null,
      roofMaterial: null,
      facadeOverride: null,
      roofOverride: null,
      recognizedRoofMaterial: null,
      recognizedRoofConfidence: 0,
      recognizedRoofColor: null,
      recognizedFacadeMaterial: null,
      recognizedFacadeConfidence: 0,
      recognizedFacadeBasis: null,
      seriesSidecar: null,
      description: buildingDescription({ type, address, floors }),
    });
  }
  return records;
}

/**
 * Применяет результаты офлайн-распознавания кровель по снимкам Esri.
 * Sidecar необязателен: при отсутствии/ошибке запись остаётся с null
 * и получает материал по обычным правилам.
 * @returns {number} число записей с распознанной кровлей
 */
export function applyRoofRecognition(records, roofData) {
  const buildings = roofData?.buildings;
  if (!buildings || typeof buildings !== 'object') return 0;
  let applied = 0;
  for (const record of records) {
    const hit = buildings[record.id];
    if (!hit || typeof hit.material !== 'string') continue;
    record.recognizedRoofMaterial = hit.material;
    record.recognizedRoofConfidence = Number.isFinite(Number(hit.confidence))
      ? Number(hit.confidence) : 0;
    record.recognizedRoofColor = typeof hit.color === 'string' ? hit.color : null;
    applied++;
  }
  return applied;
}

/**
 * Применяет sidecar фасадных материалов (определённых по Esri-кровлям/типу/OSM).
 */
export function applyFacadeRecognition(records, facadeData) {
  const buildings = facadeData?.buildings;
  if (!buildings || typeof buildings !== 'object') return 0;
  let applied = 0;
  for (const record of records) {
    const hit = buildings[record.id];
    if (!hit || typeof hit.material !== 'string') continue;
    record.recognizedFacadeMaterial = hit.material;
    record.recognizedFacadeConfidence = Number.isFinite(Number(hit.confidence))
      ? Number(hit.confidence) : 0;
    record.recognizedFacadeBasis = typeof hit.basis === 'string' ? hit.basis : null;
    applied++;
  }
  return applied;
}

/**
 * Применяет необязательный sidecar точных серий Омска (МинЖКХ).
 * Запись сохраняется в record.seriesSidecar; при отсутствии/ошибке остаётся null.
 * @returns {number} число записей с данными sidecar
 */
export function applySeriesRecognition(records, seriesData) {
  const buildings = seriesData?.buildings;
  if (!buildings || typeof buildings !== 'object') return 0;
  let applied = 0;
  for (const record of records) {
    const hit = buildings[record.id];
    if (!hit || typeof hit !== 'object') continue;
    if (typeof hit.family !== 'string' && typeof hit.seriesRaw !== 'string') continue;
    record.seriesSidecar = {
      seriesRaw: typeof hit.seriesRaw === 'string' ? hit.seriesRaw : '',
      family: typeof hit.family === 'string' ? hit.family : '',
      mapperCanonical: typeof hit.mapperCanonical === 'string' ? hit.mapperCanonical : '',
      textureSetId: typeof hit.textureSetId === 'string' ? hit.textureSetId : '',
      year: Number.isFinite(Number(hit.year)) ? Number(hit.year) : null,
      floors: Number.isFinite(Number(hit.floors)) ? Number(hit.floors) : null,
      match: hit.match && typeof hit.match === 'object'
        ? { method: String(hit.match.method || ''), confidence: Number(hit.match.confidence) || 0 }
        : null,
    };
    applied++;
  }
  return applied;
}
