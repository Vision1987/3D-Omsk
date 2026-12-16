/**
 * Headless-проверка геометрии стен/крыши и editable-пары (задачи 3.1–3.3).
 * Запуск: node scripts/verify-facade-geometry.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { BuildingFactory } from '../src/city/BuildingFactory.js';
import { Picker } from '../src/interaction/Picker.js';

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});
const factory = new BuildingFactory(scene, null, catalog);

const v = (x, z) => new Vector3(x, 0, z);
function makeRecord(overrides = {}) {
  return {
    id: 'test/way/1',
    type: 'detached',
    category: 'residential',
    height: 10,
    centroid: new Vector3(0, 0, 0),
    facadeMaterial: 'facade_plaster',
    roofMaterial: 'roof_tiles',
    facadeOverride: null,
    roofOverride: null,
    polygons: [{ outer: [v(-5, -5), v(5, -5), v(5, 5), v(-5, 5)], holes: [] }],
    ...overrides,
  };
}

function nearly(a, b, eps = 1e-6) { return Math.abs(a - b) < eps; }

// --- 3.1: UV стен пропорциональны длине и высоте ---
const square = makeRecord();
const wall = factory.createWallMesh(square);
const pos = wall.getVerticesData('position');
const nrm = wall.getVerticesData('normal');
const uv = wall.getVerticesData('uv');
assert.equal(pos.length, 4 * 4 * 3, 'у квадрата 4 стены × 4 вершины');
// Первый квад: ребро (-5,-5)->(5,-5), длина 10 м; tileWidth штукатурки = 4 м
assert.ok(nearly(uv[2] - uv[0], 10 / 3), 'u первой стены = длина / tileWidth');
assert.ok(nearly(uv[1], 0) && nearly(uv[3], 0), 'v низа = 0');
assert.ok(nearly(uv[5], 10 / 3) && nearly(uv[7], 10 / 3), 'v верха = высота / tileHeight');
// Нормали стен наружу
let sideVerts = 0;
let outward = 0;
for (let i = 0; i < pos.length; i += 3) {
  assert.ok(nearly(nrm[i + 1], 0), 'нормаль стены горизонтальна');
  sideVerts++;
  const dot = nrm[i] * pos[i] + nrm[i + 2] * pos[i + 2];
  if (dot > 0) outward++;
}
assert.equal(outward, sideVerts, 'все нормали стен смотрят наружу');
console.log('стены: UV 10м/4м = 2.5, v = height/tileHeight, нормали наружу');

// Разные длины стен и другая высота
const rect = makeRecord({
  id: 'test/way/2', height: 8,
  polygons: [{ outer: [v(-10, -5), v(10, -5), v(10, 5), v(-10, 5)], holes: [] }],
});
const rectWall = factory.createWallMesh(rect);
const rectUv = rectWall.getVerticesData('uv');
assert.ok(nearly(rectUv[2] - rectUv[0], 20 / 3), 'длинная стена 20 м → метрический u');
assert.ok(nearly(rectUv[5], 8 / 3), 'высота 8 м → метрический v');
console.log('масштаб: стены разной длины и высоты сохраняют метрический масштаб');

// --- 3.1: крыша, дырка, нормали, MultiPolygon ---
const withHole = makeRecord({
  id: 'test/way/3', height: 12,
  polygons: [{
    outer: [v(-5, -5), v(5, -5), v(5, 5), v(-5, 5)],
    holes: [[v(-1, -1), v(-1, 1), v(1, 1), v(1, -1)]],
  }],
});
const holeWall = factory.createWallMesh(withHole);
const holePos = holeWall.getVerticesData('position');
const holeNrm = holeWall.getVerticesData('normal');
let holeWallVerts = 0;
let holeOutward = 0;
for (let i = 0; i < holePos.length; i += 3) {
  const x = holePos[i], z = holePos[i + 2];
  // вершины внутреннего двора: |x| = 1 или |z| = 1, но не внешние углы ±5
  if (Math.max(Math.abs(x), Math.abs(z)) <= 1 + 1e-6) {
    holeWallVerts++;
    // нормаль должна смотреть в сторону центра двора (0,0)
    if (holeNrm[i] * (0 - x) + holeNrm[i + 2] * (0 - z) > 0) holeOutward++;
  }
}
assert.ok(holeWallVerts > 0, 'стены внутреннего двора сгенерированы');
assert.equal(holeOutward, holeWallVerts, 'нормали стен двора смотрят в двор');

const holeRoof = factory.createRoofMesh(withHole);
const roofPos = holeRoof.getVerticesData('position');
const roofNrm = holeRoof.getVerticesData('normal');
const roofUv = holeRoof.getVerticesData('uv');
const roofIdx = holeRoof.getIndices();
assert.ok(roofPos.length > 0, 'крыша с дыркой построена');
for (let i = 0; i < roofPos.length; i += 3) {
  assert.ok(nearly(roofPos[i + 1], withHole.height), 'крыша на y = height');
  assert.ok(nearly(roofNrm[i], 0) && nearly(roofNrm[i + 1], 1) && nearly(roofNrm[i + 2], 0), 'нормаль крыши вверх');
  assert.ok(nearly(roofUv[(i / 3) * 2], roofPos[i] / 4), 'u крыши = x / tileWidth');
  assert.ok(nearly(roofUv[(i / 3) * 2 + 1], roofPos[i + 2] / 4), 'v крыши = z / tileHeight');
}
let coveredHole = false;
for (let t = 0; t < roofIdx.length; t += 3) {
  const pts = [roofIdx[t], roofIdx[t + 1], roofIdx[t + 2]].map((i) => [roofPos[i * 3], roofPos[i * 3 + 2]]);
  const [a, b, c] = pts;
  const d1 = (0 - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (0 - b[1]);
  const d2 = (0 - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (0 - c[1]);
  const d3 = (0 - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (0 - a[1]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const posi = d1 > 0 || d2 > 0 || d3 > 0;
  if (!(neg && posi)) coveredHole = true;
}
assert.equal(coveredHole, false, 'крыша не перекрывает внутренний двор');
console.log('крыша: y=height, нормали вверх, UV в метрах, двор пустой, нормали двора внутрь');

// MultiPolygon
const multi = makeRecord({
  id: 'test/way/4',
  polygons: [
    { outer: [v(-10, -2), v(-6, -2), v(-6, 2), v(-10, 2)], holes: [] },
    { outer: [v(6, -2), v(10, -2), v(10, 2), v(6, 2)], holes: [] },
  ],
});
const multiWall = factory.createWallMesh(multi);
const multiRoof = factory.createRoofMesh(multi);
const mwPos = multiWall.getVerticesData('position');
assert.equal(mwPos.length, 2 * 4 * 4 * 3, 'стены обеих частей MultiPolygon');
const mrIdx = multiRoof.getIndices();
assert.equal(mrIdx.length / 3, 4, 'крыша MultiPolygon: 2 части × 2 треугольника');
console.log('MultiPolygon: обе части в стенах и крыше');

// --- 3.2: материалы каталога и fallback ---
assert.equal(wall.material, catalog.getMaterial('facade_plaster'), 'стена получила материал каталога');
const roof = factory.createRoofMesh(square);
assert.equal(roof.material, catalog.getMaterial('roof_tiles'), 'крыша получила материал каталога');
const fallbackFactory = new BuildingFactory(scene, null, null);
const fallbackWall = fallbackFactory.createWallMesh(makeRecord());
assert.equal(fallbackWall.material, fallbackFactory.materials.residential, 'без каталога — fallback категории');
const fallbackRoof = fallbackFactory.createRoofMesh(makeRecord());
assert.equal(fallbackRoof.material, fallbackFactory.materials.roof, 'без каталога — fallback кровли');
const unknownMatWall = factory.createWallMesh(makeRecord({ facadeMaterial: 'no_such' }));
assert.equal(unknownMatWall.material, factory.materials.residential, 'неизвестный материал → fallback категории');
console.log('материалы: каталог и fallback работают');

// --- 3.3: editable-меш: стены + дочерняя крыша, picking, dispose ---
const center = new Vector3(25, 0, -40);
const offsetRecord = makeRecord({
  id: 'test/way/5', centroid: center,
  polygons: [{ outer: [v(20, -45), v(30, -45), v(30, -35), v(20, -35)], holes: [] }],
});
const editableWall = factory.createEditableMesh(offsetRecord);
const editableRoof = editableWall.metadata.roofMesh;
assert.ok(editableWall.metadata.editable && editableWall.metadata.part === 'wall', 'стены — основной editable-меш');
assert.ok(editableRoof.metadata.editable && editableRoof.metadata.part === 'roof', 'крыша — editable-меш');
assert.equal(editableRoof.metadata.record, offsetRecord, 'у крыши та же запись');
assert.equal(editableRoof.parent, editableWall, 'крыша — дочерний меш стен');
assert.ok(nearly(editableWall.position.x, center.x) && nearly(editableWall.position.z, center.z), 'стены позиционированы на центроиде');
assert.ok(nearly(editableWall.position.y, 0), 'основание стен на земле');

const roofLocal = editableRoof.getVerticesData('position');
const localX = roofLocal[0], localY = roofLocal[1], localZ = roofLocal[2];
editableWall.computeWorldMatrix(true);
editableRoof.computeWorldMatrix(true);
const worldBefore = Vector3.TransformCoordinates(new Vector3(localX, localY, localZ), editableRoof.getWorldMatrix());
assert.ok(nearly(worldBefore.x, center.x + localX) && nearly(worldBefore.z, center.z + localZ), 'крыша в мировых координатах на центроиде');
assert.ok(nearly(worldBefore.y, localY), 'крыша на высоте здания');
editableWall.position.x += 20;
editableWall.computeWorldMatrix(true);
editableRoof.computeWorldMatrix(true);
const worldAfter = Vector3.TransformCoordinates(new Vector3(localX, localY, localZ), editableRoof.getWorldMatrix());
assert.ok(nearly(worldAfter.x, worldBefore.x + 20), 'крыша следует за перемещением стен');
assert.ok(nearly(worldAfter.z, worldBefore.z), 'крыша не смещается по Z при переносе по X');

const picker = new Picker(scene, { allObjects: [offsetRecord], factory }, {});
assert.equal(picker.resolvePick({ hit: true, pickedMesh: editableWall, faceId: 0 })?.id, offsetRecord.id, 'picking стен разрешает запись');
assert.equal(picker.resolvePick({ hit: true, pickedMesh: editableRoof, faceId: 0 })?.id, offsetRecord.id, 'picking крыши разрешает запись');

const roofRef = editableRoof;
editableWall.dispose();
assert.ok(editableWall.isDisposed(), 'стены удалены');
assert.ok(roofRef.isDisposed(), 'дочерняя крыша удалена вместе со стенами');
console.log('editable: центрирование, крыша следует за стенами, picking обоих мешей, dispose без утечек');

engine.dispose();
console.log('OK: геометрия фасадов прошла headless-проверку');
