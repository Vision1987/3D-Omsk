import { LoadingManager } from './core/LoadingManager.js';

// Загрузка GeoJSON (например, выгрузка из Overpass Turbo)
const geoJSON = await LoadingManager.loadJSON('/data/omsk_buildings.geojson');

// Преобразование GeoJSON в формат omskData
function geoJSONToCityData(geoJSON) {
  const blocks = geoJSON.features.map((feature, i) => {
    const props = feature.properties;
    const coords = feature.geometry.coordinates[0];
    // Упрощённо: вычисляем центр и размеры по bounding box
    const xs = coords.map(c => c[0]);
    const zs = coords.map(c => c[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    const z = (Math.min(...zs) + Math.max(...zs)) / 2;
    const width = (Math.max(...xs) - Math.min(...xs)) * 1000; // градусы → метры
    const depth = (Math.max(...zs) - Math.min(...zs)) * 1000;

    return {
      id: props.id || i,
      x, z, width, depth,
      category: props.building === 'residential' ? 'residential' : 'commercial',
    };
  });

  return { ...omskData, grid: { ...omskData.grid, blocks } };
}