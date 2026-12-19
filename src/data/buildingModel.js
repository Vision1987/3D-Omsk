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
  semidetached_house: 2, terrace: 2, bungalow: 2, cabin: 2, farm: 2, hut: 2,
  apartments: 5, dormitory: 5,
  garages: 1, garage: 1, shed: 1, roof: 1, barn: 1, greenhouse: 1, kiosk: 1,
  retail: 3, office: 4, service: 2, commercial: 4, supermarket: 2, shop: 2, hotel: 5,
  industrial: 2, warehouse: 1, manufacture: 2, factory: 2, plant: 2,
  school: 3, kindergarten: 2, university: 4, college: 3, hospital: 4, clinic: 3,
  civic: 4, public: 4, government: 4, library: 4, museum: 3, theatre: 4, cinema: 3,
  restaurant: 2, cafe: 2, fast_food: 2, bank: 3, pharmacy: 2,
  church: 5, cathedral: 6, chapel: 3, monastery: 5, temple: 5, mosque: 5, synagogue: 5,
  stadium: 8, sports_centre: 5, transportation: 3, train_station: 3, parking: 1,
  construction: 2, ruins: 1,
};
const DEFAULT_FLOORS = 2;
const METERS_PER_FLOOR = 3;

// Типы, для которых даже явно указанная малая этажность OSM не должна
// превращать крупную арену в 1–2-этажный домик.
const MIN_FLOORS_BY_TYPE = {
  stadium: (area) => (area >= 3000 ? 8 : 5),
  sports_centre: (area) => (area >= 1500 ? 5 : 3),
};

const AMENITY_TYPES = {
  library: 'library', theatre: 'theatre', cinema: 'cinema',
  school: 'school', kindergarten: 'kindergarten', college: 'college',
  university: 'university', hospital: 'hospital', clinic: 'clinic',
  doctors: 'clinic', community_centre: 'civic', courthouse: 'government',
  place_of_worship: 'church', restaurant: 'restaurant', cafe: 'cafe',
  fast_food: 'fast_food', bank: 'bank', pharmacy: 'pharmacy', parking: 'parking',
};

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
  clinic: 'Поликлиника',
  stadium: 'Стадион / арена',
  sports_centre: 'Спортивный комплекс',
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
 * Эффективный тип здания: уточняет общий building=yes/public по тегам
 * amenity/leisure/tourism/office/shop, чтобы библиотека не считалась жилым
 * домом, а арена — двухэтажным «зданием».
 */
export function resolveBuildingType(props) {
  const raw = String(props?.building || 'yes').trim().toLowerCase() || 'yes';
  const amenity = String(props?.amenity || '').trim().toLowerCase();
  const leisure = String(props?.leisure || '').trim().toLowerCase();
  const tourism = String(props?.tourism || '').trim().toLowerCase();
  const office = String(props?.office || '').trim().toLowerCase();
  const shop = String(props?.shop || '').trim().toLowerCase();
  const specific = AMENITY_TYPES[amenity]
    || (leisure === 'stadium' ? 'stadium' : leisure === 'sports_centre' ? 'sports_centre' : null)
    || (tourism === 'hotel' ? 'hotel' : tourism === 'museum' ? 'museum' : null)
    || (office === 'government' ? 'government' : office ? 'office' : null)
    || (shop === 'mall' ? 'retail' : shop ? 'shop' : null);
  if (specific && ['yes', 'building', 'public', 'civic', 'commercial', 'office', 'service'].includes(raw)) {
    return specific;
  }
  return raw;
}

/** Признаки жилого здания (для правила «мелкие нежилые — серый примитив»). */
export function hasResidentialSigns(type, props = {}) {
  const t = String(type || '').trim().toLowerCase();
  if (t && t !== 'yes' && RESIDENTIAL_TYPES.has(t)) return true;
  if (props?.residential && props.residential !== 'no') return true;
  const use = String(props?.['building:use'] || props?.building_use || '').toLowerCase();
  if (use && /(residential|жил|apartment|house|dwelling)/.test(use)) return true;
  return false;
}

function fallbackFloorsFor(type, area) {
  if (type === 'library') return area >= 3000 ? 5 : (area >= 1000 ? 4 : 3);
  if (type === 'stadium') return area >= 3000 ? 8 : 5;
  if (type === 'sports_centre') return area >= 1500 ? 5 : 3;
  return FALLBACK_FLOORS[type] ?? DEFAULT_FLOORS;
}

/**
 * Приоритет: height > building:levels × 3 > запасная этажность по типу.
 * Для крупных арен действует минимальная этажность. Джиттер ±10% детерминирован по OSM id.
 */
export function deriveHeight(props, id, options = {}) {
  const explicit = parseFloat(props.height);
  const levels = parseFloat(props['building:levels']);
  const type = String(options.type || resolveBuildingType(props || {})).toLowerCase();
  const area = Number(options.area) || 0;
  let floors, base;
  if (Number.isFinite(explicit) && explicit > 0) {
    base = explicit;
    floors = Math.max(1, Math.round(base / METERS_PER_FLOOR));
  } else if (Number.isFinite(levels) && levels > 0) {
    floors = Math.max(1, Math.round(levels));
    base = floors * METERS_PER_FLOOR;
  } else {
    floors = Math.max(1, Math.round(fallbackFloorsFor(type, area)));
    base = floors * METERS_PER_FLOOR;
  }
  const minFloors = MIN_FLOORS_BY_TYPE[type]?.(area) || 0;
  if (minFloors > 0 && (floors < minFloors || base < minFloors * METERS_PER_FLOOR)) {
    floors = minFloors;
    base = minFloors * METERS_PER_FLOOR;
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

    const name = props.name || null;
    const street = props['addr:street'] || null;
    const houseNumber = props['addr:housenumber'] || null;
    const address = street ? (houseNumber ? `${street}, ${houseNumber}` : street) : null;
    const type = resolveBuildingType(props);
    const { height, floors } = deriveHeight(props, id, { area, type });

    let category = categorize(type, name);
    if (name && curatedNames.has(name.toLowerCase())) category = 'landmark';
    const untextured = area >= 10 && area <= 300 && !hasResidentialSigns(type, props);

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
      untextured,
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
