/**
 * Проверка задачи 1.2: загрузка через LoadingManager по HTTP и состояние ошибки.
 * Требует запущенный dev-сервер: npm run dev
 * Запуск: node scripts/verify-loader.mjs [baseUrl]
 */
import assert from 'node:assert/strict';
import { loadCityData } from '../src/data/OsmLoader.js';

const base = process.argv[2] || 'http://localhost:5173';

const data = await loadCityData(`${base}/data/omsk_buildings.geojson`);
assert.equal(data.records.length, 25540);
console.log('загрузка OK:', data.records.length, 'зданий');

await assert.rejects(
  () => loadCityData(`${base}/data/missing_file.geojson`),
  /Ошибка загрузки данных/,
  'отсутствующий файл даёт ошибку загрузки'
);
console.log('отсутствующий файл -> ошибка загрузки (состояние ошибки в лоадере)');

console.log('OK: загрузчик прошёл проверку');
