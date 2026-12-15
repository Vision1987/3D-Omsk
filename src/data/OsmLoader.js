/**
 * Загрузка OSM-выгрузки города и построение модели данных (design D8).
 */
import { LoadingManager } from '../core/LoadingManager.js';
import { createProjection } from './projection.js';
import { buildBuildingRecords } from './buildingModel.js';
import { curatedNameSet } from './landmarks.js';

export const BUILDINGS_URL = '/data/omsk_buildings.geojson';
export const ROADS_URL = '/data/omsk_roads.geojson';
export const WATER_URL = '/data/omsk_water.geojson';

/**
 * Опциональная выгрузка: отсутствие/пустой файл = null (пустой слой), не ошибка.
 */
export async function loadOptionalGeoJSON(url) {
  try {
    const geojson = await LoadingManager.loadJSON(url);
    if (geojson?.type === 'FeatureCollection' && Array.isArray(geojson.features) && geojson.features.length > 0) {
      return geojson;
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadCityData(url = BUILDINGS_URL) {
  const geojson = await LoadingManager.loadJSON(url);
  if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    throw new Error('Некорректный GeoJSON: ожидается FeatureCollection с массивом features.');
  }
  const projection = createProjection(geojson.features);
  const records = buildBuildingRecords(geojson, projection, curatedNameSet());
  if (records.length === 0) {
    throw new Error('Выгрузка не содержит зданий (Polygon/MultiPolygon-объектов).');
  }
  return { geojson, projection, records };
}
