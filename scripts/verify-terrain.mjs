/**
 * Headless-проверка DEM-рельефа: формат, интерполяция, меш, привязка зданий.
 * Запуск: node scripts/verify-terrain.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import {
  TerrainData, computeFootprintBaseElevation, computeFootprintTerrainProfile,
  gradeTerrainForBuildings,
} from '../src/data/terrain/TerrainData.js';
import { Terrain } from '../src/city/Terrain.js';
import { BuildingFactory } from '../src/city/BuildingFactory.js';
import { RoadNetwork } from '../src/city/RoadNetwork.js';

const json = JSON.parse(readFileSync(new URL('../public/data/omsk_terrain.json', import.meta.url), 'utf8'));
assert.equal(json.version, 1);
assert.equal(json.width, 297);
assert.equal(json.height, 250);
assert.equal(json.cellSize, 40);
assert.equal(json.heights.length, json.width * json.height);
assert.match(json.source, /Terrain Tiles|Terrarium/i);
assert.ok(json.attribution && json.waterLevel > 0);
assert.ok(json.minElevation >= 40 && json.maxElevation <= 200, `высоты Omsk ${json.minElevation}..${json.maxElevation}`);
assert.ok(json.minElevation >= json.waterLevel - 3, 'нет глубоких ям под прудами/высокими водоёмами');
console.log(`DEM: ${json.width}x${json.height} @ ${json.cellSize} м, высоты ${json.minElevation}..${json.maxElevation} м, вода ${json.waterLevel} м`);

// Формула Terrarium
const decode = (r, g, b) => (r * 256 + g + b / 256) - 32768;
assert.equal(decode(128, 0, 0), 0);
assert.ok(Math.abs(decode(128, 1, 128) - 1.5) < 1e-9);
assert.ok(Math.abs(decode(150, 100, 0) - (150 * 256 + 100 - 32768)) < 1e-9);

const terrain = TerrainData.fromJSON(json);
// Интерполяция в узле и между узлами
const h00 = json.heights[0];
const h10 = json.heights[1];
assert.ok(Math.abs(terrain.getElevationAt(json.origin.x, json.origin.z) - h00) < 1e-4);
const mid = terrain.getElevationAt(json.origin.x + json.cellSize / 2, json.origin.z);
assert.ok(Math.abs(mid - (h00 + h10) / 2) < 1e-4, 'билинейная интерполяция середины ребра');
// Вне границ — clamp без NaN
const outLeft = terrain.getElevationAt(json.origin.x - 99999, json.origin.z);
assert.ok(Number.isFinite(outLeft) && Math.abs(outLeft - h00) < 1e-4);
assert.equal(terrain.getElevationAt(NaN, 0), 0);
// Географические координаты
const lat = json.lat0 + 1000 / json.kz;
const lon = json.lon0 + 1500 / json.kx;
assert.ok(Math.abs(terrain.getElevationAtLatLon(lat, lon) - terrain.getElevationAt(1500, 1000)) < 1e-6);
// Fallback
const flat = TerrainData.createFallback({ bounds: json.bounds, lon0: json.lon0, lat0: json.lat0, kx: json.kx, kz: json.kz });
assert.equal(flat.getElevationAt(123, 456), 0);
console.log('интерполяция/проекция/fallback: OK');

const engine = new NullEngine();
const scene = new Scene(engine);
const parent = null;
const terrainMesh = new Terrain(scene, parent, terrain);
const mesh = terrainMesh.mesh;
assert.equal(mesh.name, 'terrain');
const positions = mesh.getVerticesData('position');
const normals = mesh.getVerticesData('normal');
const uvs = mesh.getVerticesData('uv');
const indices = mesh.getIndices();
const gridCount = json.width * json.height;
assert.ok(positions.length / 3 > gridCount, 'есть юбка по периметру');
assert.ok(indices.length / 3 > (json.width - 1) * (json.height - 1) * 2, 'треугольники сетки + юбка');
for (let i = 0; i < gridCount; i += 997) {
  assert.ok(normals[i * 3 + 1] > 0, 'нормали поверхности направлены вверх');
  assert.ok(uvs[i * 2] >= -1e-6 && uvs[i * 2] <= 1 + 1e-6 && uvs[i * 2 + 1] >= -1e-6 && uvs[i * 2 + 1] <= 1 + 1e-6, 'UV в 0..1');
}
let skirtLow = 0;
for (let i = gridCount; i < positions.length / 3; i++) {
  if (positions[i * 3 + 1] < json.minElevation - 20) skirtLow++;
}
assert.ok(skirtLow > 0, 'юбка опущена ниже края рельефа');
assert.ok(Math.abs(terrainMesh.getElevationAt(1500, 1000) - terrain.getElevationAt(1500, 1000)) < 1e-6);
console.log('меш рельефа: вершины/нормали/UV/юбка OK');

// Дороги: лента не должна уходить ниже поверхности рельефа/воды
const roadNet = new RoadNetwork(scene, null);
const fakeProj = { project: (a, b) => ({ x: a, z: b }) };
const rx0 = json.origin.x + 1000, rz0 = json.origin.z + 1000;
const fakeRoads = {
  features: [{
    geometry: { type: 'LineString', coordinates: [[rx0, rz0], [rx0 + 280, rz0 + 160]] },
    properties: { highway: 'secondary' },
  }],
};
roadNet.build(fakeRoads, fakeProj, {
  minX: rx0 - 100, maxX: rx0 + 400, minZ: rz0 - 100, maxZ: rz0 + 300,
}, terrain);
assert.ok(roadNet.meshes.length > 0, 'дорожный меш построен');
const rpos = roadNet.meshes[0].getVerticesData('position');
let minRoadClearance = Infinity;
for (let i = 0; i < rpos.length; i += 3) {
  const surf = Math.max(terrain.getElevationAt(rpos[i], rpos[i + 2]), terrain.waterLevel);
  minRoadClearance = Math.min(minRoadClearance, rpos[i + 1] - surf);
}
assert.ok(minRoadClearance >= 0.2, `дорога не уходит ниже рельефа (запас ${minRoadClearance.toFixed(3)} м)`);
console.log(`дороги: минимальный запас над рельефом ${minRoadClearance.toFixed(3)} м OK`);

// Привязка здания к рельефу
const cx = json.origin.x + 2000, cz = json.origin.z + 2000;
const base = terrain.getElevationAt(cx, cz);
const v = (x, z) => new Vector3(x, 0, z);
const record = {
  id: 'test/terrain/1', type: 'house', category: 'residential', height: 10, floors: 2,
  centroid: new Vector3(cx, 0, cz),
  polygons: [{ outer: [v(cx - 8, cz - 6), v(cx + 8, cz - 6), v(cx + 8, cz + 6), v(cx - 8, cz + 6)], holes: [] }],
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedRoofMaterial: null, baseElevation: 0,
};
record.baseElevation = computeFootprintBaseElevation(record, terrain);
assert.ok(Number.isFinite(record.baseElevation) && record.baseElevation > 0);
const factory = new BuildingFactory(scene, null, null);
const wall = factory.createWallMesh(record);
const wallPos = wall.getVerticesData('position');
let minY = Infinity, maxY = -Infinity;
for (let i = 1; i < wallPos.length; i += 3) { minY = Math.min(minY, wallPos[i]); maxY = Math.max(maxY, wallPos[i]); }
assert.ok(minY < record.baseElevation, 'фундамент/цоколь уходит ниже рельефа');
assert.ok(Math.abs(maxY - (record.baseElevation + record.height)) < 1e-4, 'верх стены на baseElevation + height');
const roof = factory.createRoofMesh(record);
const roofPos = roof.getVerticesData('position');
assert.ok(Math.abs(roofPos[1] - (record.baseElevation + record.height)) < 1e-4, 'крыша на верх стены');
const editable = factory.createEditableMesh(record);
assert.ok(Math.abs(editable.position.y - record.baseElevation) < 1e-6, 'editable mesh.position.y = baseElevation');
const roofChild = editable.metadata.roofMesh;
assert.ok(roofChild && Math.abs(roofChild.position.y) < 1e-6, 'крыша — дочерний меш с локальным смещением 0');
const roofChildPos = roofChild.getVerticesData('position');
let maxRoofLocalY = -Infinity;
for (let i = 1; i < roofChildPos.length; i += 3) maxRoofLocalY = Math.max(maxRoofLocalY, roofChildPos[i]);
assert.ok(Math.abs(maxRoofLocalY - record.height) < 1e-4, 'крыша на локальной высоте record.height');
const overlay = factory.createOverlay(record, { r: 1, g: 1, b: 1 }, 0.4);
assert.ok(Math.abs(overlay.position.y - (record.baseElevation + record.height + 0.5)) < 1e-6, 'оверлей учитывает рельеф');
console.log('привязка здания: основание/крыша/editable/оверлей OK');

// Здание на склоне: верх цоколя по максимуму рельефа, фундамент до минимума −1.5 м.
const slopeTerrain = new TerrainData({
  version: 1, source: 'test-slope', attribution: '', cellSize: 10, width: 2, height: 2,
  origin: { x: 0, z: 0 }, bounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 10 },
  lon0: 0, lat0: 0, kx: 111320, kz: 110574, waterLevel: 0, minElevation: 10, maxElevation: 16,
  heights: new Float32Array([10, 14, 12, 16]),
});
const slopeRecord = {
  id: 'test/terrain/slope', type: 'apartments', category: 'residential', height: 10, floors: 3,
  centroid: new Vector3(5, 0, 5),
  polygons: [{ outer: [v(0, 0), v(10, 0), v(10, 10), v(0, 10)], holes: [] }],
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedRoofMaterial: null, baseElevation: 0, foundation: 0,
};
const slopeProfile = computeFootprintTerrainProfile(slopeRecord, slopeTerrain);
assert.ok(Math.abs(slopeProfile.min - 10) < 1e-6 && Math.abs(slopeProfile.max - 16) < 1e-6, 'min/max рельефа под пятном');
assert.ok(slopeProfile.base >= slopeProfile.max, 'верх цоколя не ниже максимальной земли');
assert.ok(Math.abs(slopeProfile.foundation - ((slopeProfile.max - slopeProfile.min) + 1.5 + 0.02)) < 1e-6,
  `фундамент перекрывает перепад + 1.5 м (${slopeProfile.foundation.toFixed(2)})`);
slopeRecord.baseElevation = slopeProfile.base;
slopeRecord.foundation = slopeProfile.foundation;
const slopeWall = factory.createWallMesh(slopeRecord);
const slopePos = slopeWall.getVerticesData('position');
let slopeMinY = Infinity, slopeMaxY = -Infinity;
for (let i = 1; i < slopePos.length; i += 3) {
  slopeMinY = Math.min(slopeMinY, slopePos[i]);
  slopeMaxY = Math.max(slopeMaxY, slopePos[i]);
}
assert.ok(slopeMinY <= slopeProfile.min - 1.5 + 1e-6, `низ стены ниже минимума земли на 1.5 м (${slopeMinY.toFixed(2)})`);
assert.ok(Math.abs(slopeMaxY - (slopeRecord.baseElevation + slopeRecord.height)) < 1e-6, 'верх стены на цоколе + высота');
const slopeEditable = factory.createEditableMesh(slopeRecord);
const localPos = slopeEditable.getVerticesData('position');
let localMinY = Infinity;
for (let i = 1; i < localPos.length; i += 3) localMinY = Math.min(localMinY, localPos[i]);
assert.ok(localMinY <= -slopeRecord.foundation + 1e-6, 'редактируемый меш сохраняет фундамент локально');
console.log(`склон: перепад ${(slopeProfile.max - slopeProfile.min).toFixed(1)} м → цоколь ${slopeProfile.base.toFixed(1)}, фундамент ${slopeProfile.foundation.toFixed(1)} м OK`);

// Здание на крутом склоне: площадка выравнивается, фундамент не 4 этажа.
const gradeTerrain = new TerrainData({
  version: 1, source: 'test-grade', attribution: '', cellSize: 10, width: 2, height: 2,
  origin: { x: 0, z: 0 }, bounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 10 },
  lon0: 0, lat0: 0, kx: 111320, kz: 110574, waterLevel: 0, minElevation: 10, maxElevation: 16,
  heights: new Float32Array([10, 14, 12, 16]),
});
const gradeRecord = {
  ...slopeRecord,
  id: 'test/terrain/grade', baseElevation: 0, foundation: 0,
};
const pads = gradeTerrainForBuildings([gradeRecord], gradeTerrain, {
  rangeThreshold: 4, innerRadius: 5, outerRadius: 16,
});
assert.equal(pads, 1, 'крутой склон получает планировочную площадку');
const gradedProfile = computeFootprintTerrainProfile(gradeRecord, gradeTerrain);
assert.ok(gradedProfile.max - gradedProfile.min < 1.5,
  `после планировки перепад под пятном ${(gradedProfile.max - gradedProfile.min).toFixed(2)} м`);
assert.ok(gradedProfile.foundation < 4, `фундамент после планировки ${gradedProfile.foundation.toFixed(2)} м`);
console.log(`планировка склона: перепад 6.0 → ${(gradedProfile.max - gradedProfile.min).toFixed(2)} м, фундамент ${gradedProfile.foundation.toFixed(2)} м OK`);

engine.dispose();
console.log('OK: рельеф прошёл headless-проверку');
