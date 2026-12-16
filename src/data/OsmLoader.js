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
export const ROOFS_URL = '/data/omsk_roofs.json';
export const FACADES_URL = '/data/omsk_facades.json';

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

/**
 * Необязательный sidecar распознавания кровель по снимкам.
 * Отсутствие файла/ошибка — не критичны, город строится по правилам.
 */
export async function loadRoofRecognition(url = ROOFS_URL) {
  try {
    const data = await LoadingManager.loadJSON(url);
    if (data && data.version === 1 && data.buildings && typeof data.buildings === 'object') {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadFacadeRecognition(url = FACADES_URL) {
  try {
    const data = await LoadingManager.loadJSON(url);
    if (data && data.version === 1 && data.buildings && typeof data.buildings === 'object') {
      return data;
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
