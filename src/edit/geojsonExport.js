/**
 * Экспорт правок обратно в валидный GeoJSON (RFC 7946, WGS84).
 * Нетронутые фичи сохраняют исходную геометрию и все теги без потерь;
 * отредактированные собираются из записей через обратную проекцию.
 */
import { closeRing, orientRing, signedArea, isSimpleRing } from './ringUtils.js';

const fmtNum = (n) => String(Number(n.toFixed(2)));

function ringToLonLat(ring, projection) {
  const out = ring.map((v) => projection.unproject(v.x, v.z));
  closeRing(out);
  return out;
}

function geometryFromRecord(record, projection) {
  const polys = record.polygons.map((p) => {
    const outer = orientRing(ringToLonLat(p.outer, projection), true);
    const holes = p.holes.map((h) => orientRing(ringToLonLat(h, projection), false));
    return [outer, ...holes];
  });
  return polys.length === 1
    ? { type: 'Polygon', coordinates: polys[0] }
    : { type: 'MultiPolygon', coordinates: polys };
}

function validateGeometry(geometry, recordId) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  polys.forEach((rings, pi) => {
    rings.forEach((ring, ri) => {
      const label = `кольцо ${pi}.${ri}`;
      if (ring.length < 4) {
        throw new Error(`Запись ${recordId}: ${label} содержит менее 4 позиций`);
      }
      for (const [lon, lat] of ring) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
          throw new Error(`Запись ${recordId}: ${label} содержит неконечные координаты`);
        }
      }
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new Error(`Запись ${recordId}: ${label} не замкнуто`);
      }
      const area = signedArea(ring);
      if (ri === 0 && area <= 0) {
        throw new Error(`Запись ${recordId}: внешнее ${label} не CCW (правило правой руки)`);
      }
      if (ri > 0 && area >= 0) {
        throw new Error(`Запись ${recordId}: дырка ${label} не CW (правило правой руки)`);
      }
      if (ri === 0 && !isSimpleRing(ring)) {
        throw new Error(`Запись ${recordId}: самопересечение внешнего кольца ${pi}`);
      }
    });
  });
}

/**
 * Собирает полный FeatureCollection из записей модели.
 * @param {object[]} records записи зданий (включая новые)
 * @param {object} projection проекция с unproject
 * @param {Set<string>} dirty id отредактированных записей
 * @param {object|null} [catalog] каталог материалов для osmTag
 * @returns {object} GeoJSON FeatureCollection
 * @throws Error с id записи, если отредактированная геометрия невалидна
 */
export function exportBuildings(records, projection, dirty = new Set(), catalog = null) {
  const features = [];

  const applyMaterialOverride = (props, record, tagKey, exactKey, overrideKey) => {
    const id = record[overrideKey];
    if (id) {
      const def = catalog?.getDefinition?.(id);
      if (def?.osmTag) props[tagKey] = def.osmTag;
      props[exactKey] = id;
    } else {
      delete props[exactKey];
    }
  };

  for (const record of records) {
    const edited = dirty.has(record.id) || record.isNew;
    let properties;
    let geometry;
    if (record.feature && !edited) {
      properties = { ...record.feature.properties };
      geometry = record.feature.geometry;
    } else {
      properties = record.feature
        ? { ...record.feature.properties }
        : { '@id': record.id, source: 'edit' };
      properties.height = fmtNum(record.height);
      properties['building:levels'] = String(record.floors);
      properties.building = record.type;
      if (record.name) properties.name = record.name;
      else delete properties.name;
      applyMaterialOverride(properties, record, 'building:material', 'omsk3d:facade_material', 'facadeOverride');
      applyMaterialOverride(properties, record, 'roof:material', 'omsk3d:roof_material', 'roofOverride');
      geometry = geometryFromRecord(record, projection);
      validateGeometry(geometry, record.id);
    }
    features.push({
      type: 'Feature',
      id: record.feature?.id ?? record.id,
      properties,
      geometry,
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Скачивает FeatureCollection JSON-файлом (только браузер).
 */
export function downloadGeoJSON(fc, filename = 'omsk_buildings_edited.geojson') {
  const blob = new Blob([JSON.stringify(fc)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}