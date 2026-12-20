/**
 * Загрузка OSM-выгрузки города и построение модели данных (design D8).
 */
import { LoadingManager } from '../core/LoadingManager.js';
import { createProjection } from './projection.js';
import { buildBuildingRecords } from './buildingModel.js';
import { curatedNameSet } from './landmarks.js';
import { TerrainData } from './terrain/TerrainData.js';

export const BUILDINGS_URL = '/data/omsk_buildings.geojson';
export const ROADS_URL = '/data/omsk_roads.geojson';
export const RAILWAYS_URL = '/data/omsk_railways.geojson';
export const EMBANKMENTS_URL = '/data/omsk_embankments.geojson';
export const WATER_URL = '/data/omsk_water.geojson';
export const ROOFS_URL = '/data/omsk_roofs.json';
export const FACADES_URL = '/data/omsk_facades.json';
export const SERIES_URL = '/data/omsk_series.json';
export const TERRAIN_URL = '/data/omsk_terrain.json';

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

/**
 * Необязательный sidecar точных серий Омска (МинЖКХ).
 * Отсутствие файла/ошибка — не критичны, работает fallback серий.
 */
export async function loadSeriesRecognition(url = SERIES_URL) {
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

/**
 * Опциональный локальный DEM-рельеф. При отсутствии/ошибке возвращает null —
 * город строится на плоской подложке.
 */
export async function loadTerrainData(url = TERRAIN_URL) {
  try {
    const json = await LoadingManager.loadJSON(url);
    return TerrainData.fromJSON(json);
  } catch {
    return null;
  }
}

export async function loadCityData(url = BUILDINGS_URL) {
  const geojson = await LoadingManager.loadJSON(url);
  if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    throw new Error('Некорректный GeoJSON: ожидается FeatureCollection с массивом features.');
  }
  // Фиксированная рамка карты из выгрузки (совпадает с координатами DEM),
  // чтобы расширение слоя зданий не сдвигало проекцию относительно рельефа.
  const projection = createProjection(geojson.features, geojson.projection || null);
  const records = buildBuildingRecords(geojson, projection, curatedNameSet());
  if (records.length === 0) {
    throw new Error('Выгрузка не содержит зданий (Polygon/MultiPolygon-объектов).');
  }
  return { geojson, projection, records };
}
