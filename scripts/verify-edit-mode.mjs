/**
 * Headless-проверка режима редактирования (изменение map-edit-mode).
 * Запуск: node scripts/verify-edit-mode.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Vector3, Ray, Matrix, Texture } from '@babylonjs/core';
import { createProjection } from '../src/data/projection.js';
import { buildBuildingRecords } from '../src/data/buildingModel.js';
import { curatedNameSet, derivePoi } from '../src/data/landmarks.js';
import { Markers } from '../src/ui/Markers.js';
import { CityBuilder } from '../src/city/CityBuilder.js';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { resolveAutoChannelMaterial } from '../src/city/materialResolver.js';
import { LANDMARK_MODELS } from '../src/city/landmarks/models.js';
import { Picker } from '../src/interaction/Picker.js';
import { MapEditorManager } from '../src/edit/MapEditorManager.js';
import { signedArea } from '../src/edit/ringUtils.js';
import { CameraController } from '../src/interaction/CameraController.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { registerSeriesMaterials } from '../src/city/seriesMaterials.js';

const geojson = JSON.parse(
  readFileSync(new URL('../public/data/omsk_buildings.geojson', import.meta.url), 'utf8')
);

const projection = createProjection(geojson.features, geojson.projection);
const records = buildBuildingRecords(geojson, projection, curatedNameSet());

// --- 1.1: обратная проекция ---
assert.equal(typeof projection.unproject, 'function', 'unproject существует');
assert.ok(projection.kx > 0 && projection.kz > 0, 'kx/kz доступны наружу');

// Round-trip: project(unproject(x, z)) совпадает с исходными локальными координатами.
let maxErr = 0;
for (let i = 0; i < records.length; i += 137) {
  const r = records[i];
  for (const p of r.polygons) {
    for (const v of p.outer) {
      const [lon, lat] = projection.unproject(v.x, v.z);
      const back = projection.project(lon, lat);
      maxErr = Math.max(maxErr, Math.abs(back.x - v.x), Math.abs(back.z - v.z));
    }
  }
}
// Произвольные точки вне футпринтов (в пределах города).
for (const [x, z] of [[0, 0], [-4900, -3900], [4900, 3900], [123.456, -789.012]]) {
  const [lon, lat] = projection.unproject(x, z);
  const back = projection.project(lon, lat);
  maxErr = Math.max(maxErr, Math.abs(back.x - x), Math.abs(back.z - z));
}
assert.ok(maxErr < 1e-6, `round-trip субмиллиметровый (макс. ошибка ${maxErr} м)`);
console.log('1.1 round-trip: макс. ошибка', maxErr.toExponential(2), 'м');

// Обратные координаты вершин лежат в географическом bbox выгрузки.
let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
for (const f of geojson.features) {
  const polys =
    f.geometry?.type === 'Polygon' ? [f.geometry.coordinates] :
    f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates : [];
  for (const rings of polys) {
    for (const ring of rings) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
}
const eps = 1e-9;
for (let i = 0; i < records.length; i += 97) {
  for (const p of records[i].polygons) {
    for (const v of p.outer) {
      const [lon, lat] = projection.unproject(v.x, v.z);
      assert.ok(lon >= minLon - eps && lon <= maxLon + eps, 'lon в bbox выгрузки');
      assert.ok(lat >= minLat - eps && lat <= maxLat + eps, 'lat в bbox выгрузки');
    }
  }
}
console.log('1.1 bbox: обратные координаты в пределах выгрузки');

// --- 1.2: исходная фича в записи ---
const buildingFeatures = geojson.features.filter(
  (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'
);
assert.equal(records.length, buildingFeatures.length, 'число записей не изменилось');
assert.equal(records.length, 45464, '45 464 здания');
for (let i = 0; i < records.length; i += 89) {
  const r = records[i];
  assert.ok(r.feature, `запись ${r.id} хранит исходную фичу`);
  assert.equal(r.feature.type, 'Feature');
  assert.ok(r.feature.properties, 'свойства фичи доступны');
  assert.ok(r.feature.geometry, 'геометрия фичи доступна');
  assert.equal(String(r.feature.properties['@id'] || r.feature.id), r.id, 'id записи совпадает с фичей');
}
console.log('1.2 фичи:', records.length, 'записей со ссылкой на исходную фичу');

// --- 2.1/2.2: извлечение из тайла и picking ---
const engine = new NullEngine();
const scene = new Scene(engine);
const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const materialCatalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});
const builder = new CityBuilder(scene, { records, projection, materialCatalog });
const city = await builder.build();

function pip(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const insideOwn = (r, x, z) =>
  r.polygons.some((p) => pip(x, z, p.outer) && !p.holes.some((h) => pip(x, z, h)));
const pickDown = (x, z) => {
  const ray = new Ray(new Vector3(x, 2000, z), new Vector3(0, -1, 0), 5000);
  return scene.pickWithRay(ray, Picker.isSelectableMesh);
};
const uniqueBuildings = () => new Set(
  city.tileMeshes.flatMap((m) => m.metadata.records.map((r) => r.id))
).size + city.landmarkMeshes.length;

const tile = city.tileMeshes.find((m) => m.metadata.part === 'wall' && m.metadata.records.length > 1);
assert.ok(tile, 'есть стеновой бакет с несколькими зданиями');
const target = tile.metadata.records.find((r) => insideOwn(r, r.centroid.x, r.centroid.z));
assert.ok(target, 'в тайле есть здание с центроидом внутри футпринта');
const recs = tile.metadata.records;
const starts = tile.metadata.starts;
const ti = recs.indexOf(target);
const totalTris = tile.getTotalIndices() / 3;
const share = (ti + 1 < starts.length ? starts[ti + 1] : totalTris) - starts[ti];
const buildingsBefore = uniqueBuildings();

const picker = new Picker(scene, city, {});
const affected = city.tileMeshes.filter((m) => m.metadata.records.includes(target));
const affectedMain = affected.filter((m) => m.metadata.part === 'wall' || m.metadata.part === 'roof');
assert.equal(affectedMain.length, 2, 'здание находится в стеновом и кровельном бакетах');
assert.ok(affected.length === 2 || (affected.length === 3 && affected.some((m) => m.metadata.nonSeriesWindowGlow)),
  'опционально здание может иметь ночной windowGlow-бакет');
const standalone = builder.detachRecord(target);
assert.ok(standalone.metadata.editable && standalone.metadata.record === target, 'отдельный меш с metadata.editable');
assert.ok(standalone.metadata.roofMesh, 'у отдельного меша есть дочерняя крыша');
assert.ok(Math.abs(standalone.position.x - target.centroid.x) < 1e-6 && Math.abs(standalone.position.z - target.centroid.z) < 1e-6, 'меш центрирован на центроиде (поворот вокруг центра здания)');
assert.ok(tile.isDisposed(), 'старый стеновой бакет disposed');
const newTile = city.tileMeshes.find((m) => m.metadata.part === 'wall' && m.name === tile.name);
assert.ok(newTile, 'стеновой бакет пересобран');
assert.equal(newTile.getTotalIndices() / 3, totalTris - share, 'треугольники стенового бакета уменьшились ровно на долю записи');
assert.ok(city.tileMeshes.every((m) => !m.metadata.records.includes(target)), 'записи больше нет ни в одном бакете тайла');
assert.equal(uniqueBuildings() + 1, buildingsBefore, 'суммарное число зданий не изменилось');

// resolveFace на пересобранном тайле: соседнее здание разрешается лучом.
const other = newTile.metadata.records.find((r) => insideOwn(r, r.centroid.x, r.centroid.z));
assert.ok(other, 'в пересобранном тайле есть здание для проверки picking');
const resolvedOther = picker.resolvePick(pickDown(other.centroid.x, other.centroid.z));
assert.equal(resolvedOther?.id, other.id, 'resolveFace работает на пересобранном тайле');

// 2.2: отдельный редактируемый меш (стены или крыша) разрешается в ту же запись.
standalone.computeWorldMatrix(true);
standalone.metadata.roofMesh.computeWorldMatrix(true);
const pickStandalone = pickDown(target.centroid.x, target.centroid.z);
assert.ok(
  pickStandalone?.hit && (pickStandalone.pickedMesh === standalone || pickStandalone.pickedMesh === standalone.metadata.roofMesh),
  'луч попадает в отдельный меш стен или его крышу'
);
assert.equal(picker.resolvePick(pickStandalone)?.id, target.id, 'отдельный меш разрешается в ту же запись');
console.log('2.1/2.2 извлечение: тайл', totalTris, '->', newTile.getTotalIndices() / 3, 'тр., дублей нет, picking работает');

// --- 3.1: менеджер — режимы, выделение, lifecycle ---
engine.setSize(1280, 720);
const fakeCanvas = {
  addEventListener() {}, removeEventListener() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  clientWidth: 1280, clientHeight: 720, width: 1280, height: 720,
  style: {}, focus() {}, setPointerCapture() {}, releasePointerCapture() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {} },
};
const camCtl = new CameraController(scene, fakeCanvas, city.center);
scene.activeCamera = camCtl.camera;

const events = { mode: [], select: [], deselect: 0, changed: 0 };
const manager = new MapEditorManager(scene, city, camCtl, {
  picker,
  callbacks: {
    onModeChange: (v) => events.mode.push(v),
    onSelect: (r) => events.select.push(r?.id ?? null),
    onDeselect: () => events.deselect++,
    onRecordsChanged: () => events.changed++,
  },
});
const meshBaseline = scene.meshes.length;
assert.equal(manager.mode, 'view');
manager.enterEdit();
assert.equal(manager.mode, 'edit');
assert.equal(picker.overlaysEnabled, false, 'в edit-режиме подсветкой владеет менеджер');
const rec31 = records.find((r) => !LANDMARK_MODELS[r.id] && r !== target);
manager.selectRecord(rec31);
assert.equal(manager.selected, rec31);
assert.ok(manager.selectionOverlay, 'подсветка выделения создана');
manager.selectRecord(null);
assert.equal(manager.selectionOverlay, null, 'подсветка снята');
manager.exitEdit();
assert.equal(manager.mode, 'view');
assert.equal(picker.overlaysEnabled, true);
assert.equal(scene.meshes.length, meshBaseline, 'после exitEdit число мешей вернулось к базовому');
assert.deepEqual(events.mode, [true, false]);
assert.equal(events.select[0], rec31.id);
assert.ok(events.deselect >= 1);
console.log('3.1 менеджер: режимы/выделение/lifecycle, баланс мешей', meshBaseline);

// --- 3.2: гизмо X/Z/Y, блокировка камеры, syncTransform ---
manager.enterEdit();
const rec32 = records.find((r) => !LANDMARK_MODELS[r.id] && r !== target && r !== rec31 && insideOwn(r, r.centroid.x, r.centroid.z));
manager.selectRecord(rec32);
assert.ok(manager.setTool('transform'));
const gm = manager.gizmoManager;
assert.ok(gm, 'GizmoManager создан (импорт из @babylonjs/core работает)');
const pg = gm.gizmos.positionGizmo;
const rg = gm.gizmos.rotationGizmo;
assert.equal(pg.yGizmo.isEnabled, false, 'вертикальное перемещение недоступно');
assert.equal(pg.xPlaneGizmo.isEnabled, false);
assert.equal(pg.yPlaneGizmo.isEnabled, false);
assert.equal(pg.zPlaneGizmo.isEnabled, false);
assert.equal(rg.xGizmo.isEnabled, false);
assert.equal(rg.zGizmo.isEnabled, false);
assert.ok(pg.xGizmo.isEnabled && pg.zGizmo.isEnabled && rg.yGizmo.isEnabled, 'доступны X/Z и поворот Y');
assert.ok(pg.xGizmo.dragBehavior.onDragStartObservable.hasObservers(), 'блокировка камеры подписана на drag');
const mesh32 = manager.standalone.get(rec32.id);
assert.equal(gm.attachedMesh, mesh32);

const orig32 = rec32.polygons.map((p) => p.outer.map((v) => v.clone()));
const c0 = rec32.centroid.clone();
mesh32.position.x += 20;
manager.syncTransform(rec32);
assert.ok(Math.abs(rec32.centroid.x - (c0.x + 20)) < 1e-9, 'центроид смещён на 20 м по X');
assert.ok(Math.abs(rec32.centroid.z - c0.z) < 1e-9);
rec32.polygons.forEach((p, pi) => p.outer.forEach((v, vi) => {
  assert.ok(Math.abs(v.x - (orig32[pi][vi].x + 20)) < 1e-9 && Math.abs(v.z - orig32[pi][vi].z) < 1e-9, 'кольца смещены на 20 м по X');
}));

const angle = Math.PI / 6;
mesh32.rotation.y += angle;
manager.syncTransform(rec32);
const rotM = Matrix.RotationY(angle);
const c1 = rec32.centroid;
const relV = Vector3.Zero();
const expV = Vector3.Zero();
rec32.polygons.forEach((p, pi) => p.outer.forEach((v, vi) => {
  relV.set(orig32[pi][vi].x - c0.x, 0, orig32[pi][vi].z - c0.z);
  Vector3.TransformCoordinatesToRef(relV, rotM, expV);
  assert.ok(Math.abs(v.x - (c1.x + expV.x)) < 1e-6 && Math.abs(v.z - (c1.z + expV.z)) < 1e-6, 'футпринт совпадает с трансформом меша (поворот 30° вокруг центра)');
}));
assert.ok(manager.dirty.has(rec32.id), 'правка помечена dirty');

manager._lockCamera();
assert.equal(camCtl.camera.inputs.attachedToElement, false, 'камера заблокирована');
manager._unlockCamera();
assert.equal(camCtl.camera.inputs.attachedToElement, true, 'камера разблокирована');
console.log('3.2 гизмо: X/Z+Y, перенос 20 м и поворот 30° совпали с мешем, камера блокируется');

// --- 3.3: лендмарки — только трансформ, маркер следует ---
const poi = derivePoi(records);
const markers = new Markers(scene, poi, city.layers.markers);
markers.create();
manager.markers = markers;

const lmk = records.find((r) => LANDMARK_MODELS[r.id] && r.name === 'Успенский собор');
assert.ok(lmk, 'Успенский собор найден');
manager.selectRecord(lmk);
assert.equal(manager.setTool('vertex'), false, 'вершины лендмарка недоступны');
assert.equal(manager.isHeightEditable(lmk), false, 'высота лендмарка недоступна');
assert.ok(manager.setTool('transform'));
const lmkMesh = manager.standalone.get(lmk.id);
assert.ok(lmkMesh.metadata.landmark, 'лендмарк редактируется как детальная модель');
const lmkTris = lmkMesh.getTotalIndices();
const lmkMarker = markers.markers.find((m) => m.mesh.metadata.record.id === lmk.id);
assert.ok(lmkMarker, 'у собора есть POI-маркер');
const baseY = lmkMarker.baseY;

lmkMesh.position.x += 15;
manager.syncTransform(lmk);
assert.ok(Math.abs(lmkMarker.mesh.position.x - lmk.centroid.x) < 1e-6, 'маркер следует за перемещённым лендмарком');
assert.ok(Math.abs(lmkMarker.mesh.position.z - lmk.centroid.z) < 1e-6);
assert.equal(lmkMarker.baseY, baseY, 'высота парения маркера не изменилась');
assert.equal(manager.standalone.get(lmk.id), lmkMesh, 'детальная модель не перестраивается');
assert.equal(lmkMesh.getTotalIndices(), lmkTris, 'силуэт модели цел');
assert.ok(manager.dirty.has(lmk.id));
manager.setTool('select');
console.log('3.3 лендмарк: трансформ целиком, маркер следует, модель не перестраивается');

// --- 4.1: маркеры вершин, живая перестройка ---
const ringCount = (ring) => {
  const closed = ring.length > 1 && ring[0].x === ring[ring.length - 1].x && ring[0].z === ring[ring.length - 1].z;
  return closed ? ring.length - 1 : ring.length;
};
const holeRec = records.find((r) => !LANDMARK_MODELS[r.id] && r.polygons.some((p) => p.holes.length > 0));
assert.ok(holeRec, 'есть здание с дыркой');
manager.selectRecord(holeRec);
assert.ok(manager.setTool('vertex'));
const expectedMarkers = holeRec.polygons.reduce(
  (s, p) => s + ringCount(p.outer) + p.holes.reduce((a, h) => a + ringCount(h), 0), 0
);
assert.equal(manager.vertexMarkers.length, expectedMarkers, 'маркеры во всех уникальных вершинах (без замыкающего дубля)');
assert.ok(manager.vertexMarkers.some((m) => m.metadata.ref.kind === 'hole'), 'маркеры на дырках');

const meshBefore = manager.standalone.get(holeRec.id);
const centroidBefore = holeRec.centroid.clone();
const ref0 = { part: 0, kind: 'outer', hole: -1, index: 0 };
const outer0 = holeRec.polygons[0].outer;
const origV0 = outer0[0].clone();
const closed0 = outer0[0].x === outer0[outer0.length - 1].x && outer0[0].z === outer0[outer0.length - 1].z;
manager.moveVertex(ref0, new Vector3(origV0.x + 3, 0, origV0.z + 2));
assert.ok(Math.abs(outer0[0].x - (origV0.x + 3)) < 1e-9 && Math.abs(outer0[0].z - (origV0.z + 2)) < 1e-9, 'вершина записи смещена');
if (closed0) {
  const tail = outer0[outer0.length - 1];
  assert.ok(Math.abs(tail.x - outer0[0].x) < 1e-9 && Math.abs(tail.z - outer0[0].z) < 1e-9, 'замыкание кольца сохранено');
}
assert.ok(meshBefore.isDisposed(), 'старый меш disposed при перестройке');
const meshAfter = manager.standalone.get(holeRec.id);
assert.ok(meshAfter && meshAfter.getTotalIndices() > 0, 'новый меш экструзии построен');
assert.ok(manager.endVertexEdit(ref0), 'допустимая правка принята');
assert.ok(manager.dirty.has(holeRec.id));
assert.ok(!holeRec.centroid.equalsWithEpsilon(centroidBefore, 1e-9), 'centroid пересчитан после правки');

const multiRec = records.find((r) => r.polygons.length > 1);
assert.ok(multiRec, 'есть MultiPolygon-здание');
manager.selectRecord(multiRec);
assert.ok(manager.vertexMarkers.some((m) => m.metadata.ref.part === 1), 'маркеры на частях MultiPolygon');
console.log('4.1 вершины: маркеры', expectedMarkers, '(дырки+MultiPolygon), живая перестройка, замыкание сохранено');

// --- 4.2: валидация и откат ---
const v3 = (x, z) => new Vector3(x, 0, z);
const sqRec = {
  id: 'test_edit_square', category: 'residential', height: 10, floors: 3, type: 'yes',
  name: null, feature: null, area: 100, centroid: new Vector3(0, 0, 0),
  polygons: [{ outer: [v3(-5, -5), v3(5, -5), v3(5, 5), v3(-5, 5), v3(-5, -5)], holes: [] }],
};
manager.selectRecord(sqRec);
const sqRef = { part: 0, kind: 'outer', hole: -1, index: 0 };
manager.moveVertex(sqRef, v3(6, 0)); // самопересечение «бабочкой»
assert.equal(manager.endVertexEdit(sqRef), false, 'самопересечение отклонено');
assert.ok(Math.abs(sqRec.polygons[0].outer[0].x - (-5)) < 1e-9 && Math.abs(sqRec.polygons[0].outer[0].z - (-5)) < 1e-9, 'вершина откачена к предыдущей форме');
assert.ok(!manager.dirty.has(sqRec.id), 'отклонённая правка не помечена dirty');

const triRec = {
  id: 'test_edit_triangle', category: 'residential', height: 8, floors: 3, type: 'yes',
  name: null, feature: null, area: 50, centroid: new Vector3(0, 0, 0),
  polygons: [{ outer: [v3(-5, -5), v3(5, -5), v3(0, 5), v3(-5, -5)], holes: [] }],
};
manager.selectRecord(triRec);
const triRef = { part: 0, kind: 'outer', hole: -1, index: 2 };
manager.moveVertex(triRef, v3(0, -5)); // вырождение: все вершины на одной прямой
assert.equal(manager.endVertexEdit(triRef), false, 'вырожденное кольцо отклонено');
assert.ok(Math.abs(triRec.polygons[0].outer[2].z - 5) < 1e-9, 'вершина треугольника откачена');
manager.moveVertex(triRef, v3(0, 8));
assert.ok(manager.endVertexEdit(triRef), 'допустимая правка треугольника принята');
manager.setTool('select');
console.log('4.2 валидация: самопересечение и вырождение откатываются, допустимые правки принимаются');

// --- 5.1: высота и атрибуты ---
const rec51 = records.find((r) => !LANDMARK_MODELS[r.id] && !manager.dirty.has(r.id) && r !== target && r !== rec32);
manager.selectRecord(rec51);
assert.ok(manager.applyHeight(rec51, 12));
assert.equal(rec51.height, 12, 'высота точная, без джиттера');
assert.equal(rec51.floors, 4, 'building:levels = round(12/3) = 4');
const mesh51 = manager.standalone.get(rec51.id);
mesh51.computeWorldMatrix(true);
assert.ok(Math.abs(mesh51.getBoundingInfo().boundingBox.maximumWorld.y - 12) < 1e-6, 'глубина экструзии 12 м');
assert.ok(manager.applyLevels(rec51, 5));
assert.equal(rec51.height, 15, 'этажность 5 -> высота 15 м');
assert.equal(rec51.floors, 5);
assert.ok(manager.applyType(rec51, 'retail'));
assert.equal(rec51.category, 'commercial', 'категория пересчитана по типу');
assert.equal(rec51.facadeMaterial, resolveAutoChannelMaterial(rec51, 'facade', materialCatalog), 'фасад по правилу нового типа');
assert.equal(rec51.roofMaterial, resolveAutoChannelMaterial(rec51, 'roof', materialCatalog), 'кровля по правилу нового типа');
const mesh51After = manager.standalone.get(rec51.id);
assert.equal(mesh51After.material, materialCatalog.getMaterial(rec51.facadeMaterial), 'материал фасада новой категории');
assert.equal(mesh51After.metadata.roofMesh.material, materialCatalog.getMaterial(rec51.roofMaterial), 'материал кровли новой категории');
assert.ok(manager.applyName(rec51, 'Тестовое здание'));
assert.equal(rec51.name, 'Тестовое здание');
assert.ok(manager.dirty.has(rec51.id));
assert.equal(manager.applyHeight(rec51, -5), false, 'отрицательная высота отклонена');
assert.equal(manager.applyHeight(rec51, NaN), false, 'NaN отклонён');
assert.equal(manager.applyHeight(lmk, 50), false, 'высота лендмарка отклонена');
assert.notEqual(lmk.height, 50);
console.log('5.1 атрибуты: высота 12->15, levels 4->5, тип/имя, guard лендмарка');

// --- 5.2: ручной выбор материалов фасада и кровли ---
const matRec = records.find((r) => !LANDMARK_MODELS[r.id] && !manager.dirty.has(r.id)
  && r !== target && r !== rec32 && r !== rec51
  && !r.feature?.properties?.['building:material'] && !r.feature?.properties?.['roof:material']);
assert.ok(matRec, 'есть обычное здание без OSM-тегов материала');
manager.selectRecord(matRec);
const autoFacade52 = matRec.facadeMaterial;
const autoRoof52 = matRec.roofMaterial;
assert.ok(materialCatalog.hasMaterial(autoFacade52, 'facade') && materialCatalog.hasMaterial(autoRoof52, 'roof'), 'автоназначение заполнено');

assert.ok(manager.applyFacadeMaterial(matRec, 'facade_brick_dark'));
assert.equal(matRec.facadeOverride, 'facade_brick_dark', 'фасадное переопределение сохранено');
assert.equal(matRec.facadeMaterial, 'facade_brick_dark');
const wall52 = manager.standalone.get(matRec.id);
const roof52 = wall52.metadata.roofMesh;
assert.equal(wall52.material, materialCatalog.getMaterial('facade_brick_dark'), 'меш стен получил выбранный материал');
assert.equal(roof52.material, materialCatalog.getMaterial(autoRoof52), 'кровля не изменилась при выборе фасада');
assert.equal(matRec.roofOverride, null, 'переопределение кровли не появилось');
assert.ok(city.tileMeshes.every((m) => !m.metadata.records.includes(matRec)), 'извлечённое здание ушло из обоих бакетов тайла');

assert.ok(manager.applyRoofMaterial(matRec, 'roof_metal'));
assert.equal(matRec.roofOverride, 'roof_metal');
assert.equal(matRec.roofMaterial, 'roof_metal');
assert.equal(roof52.material, materialCatalog.getMaterial('roof_metal'), 'меш крыши получил выбранный материал');
assert.equal(wall52.material, materialCatalog.getMaterial('facade_brick_dark'), 'фасад не изменился при выборе кровли');

assert.equal(manager.applyFacadeMaterial(matRec, 'no_such_material'), false, 'неизвестный материал отклонён');
assert.equal(manager.applyFacadeMaterial(matRec, 'roof_metal'), false, 'материал чужого канала отклонён');
assert.equal(manager.applyRoofMaterial(matRec, 'facade_brick'), false, 'материал чужого канала отклонён (кровля)');
assert.equal(manager.applyFacadeMaterial(lmk, 'facade_brick'), false, 'лендмарку материал не назначается');

assert.ok(manager.applyRoofMaterial(matRec, null));
assert.equal(matRec.roofOverride, null, 'кровля вернулась к «Авто»');
assert.equal(matRec.roofMaterial, resolveAutoChannelMaterial(matRec, 'roof', materialCatalog), 'кровля пересчитана автоматически');
assert.equal(roof52.material, materialCatalog.getMaterial(matRec.roofMaterial), 'меш кровли обновлён после сброса');

assert.ok(manager.applyFacadeMaterial(matRec, null));
assert.equal(matRec.facadeOverride, null, 'фасад вернулся к «Авто»');
assert.equal(matRec.facadeMaterial, resolveAutoChannelMaterial(matRec, 'facade', materialCatalog));
assert.equal(wall52.material, materialCatalog.getMaterial(matRec.facadeMaterial), 'меш стен обновлён после сброса');

// Смена типа: незафиксированный канал следует правилу, ручной — сохраняется
assert.ok(manager.applyType(matRec, 'office'));
assert.equal(matRec.facadeMaterial, 'facade_glass', 'фасад без переопределения получил материал office');
assert.ok(manager.applyFacadeMaterial(matRec, 'facade_brick_dark'));
assert.ok(manager.applyRoofMaterial(matRec, 'roof_metal'));
assert.ok(manager.applyType(matRec, 'apartments'));
assert.equal(matRec.facadeMaterial, 'facade_brick_dark', 'ручной фасад пережил смену типа');
assert.equal(matRec.roofMaterial, 'roof_metal', 'ручная кровля пережила смену типа');
assert.equal(wall52.material, materialCatalog.getMaterial('facade_brick_dark'), 'меш стен сохранил материал');
assert.equal(roof52.material, materialCatalog.getMaterial('roof_metal'), 'меш крыши сохранил материал');
assert.ok(manager.dirty.has(matRec.id));
assert.ok(city.tileMeshes.every((m) => !m.metadata.records.includes(matRec)), 'дублей в тайлах нет');
console.log('5.2 материалы: выбор фасада/кровли, сброс «Авто», guard, сохранение при смене типа');

// --- 6.1: рисование нового здания ---
manager.setTool('draw');
assert.equal(manager.selected, null, 'рисование снимает выделение');
assert.equal(manager.drawFinish(), false, '<3 вершин — завершение отклонено');
manager.drawAddPoint(100, 100);
manager.drawAddPoint(110, 110);
assert.equal(manager.drawFinish(), false, '2 вершины — завершение отклонено');
manager.drawCancel();
assert.equal(manager._drawPoints.length, 0, 'отмена очищает контур');
assert.equal(city.allObjects.length, records.length, 'отмена не создаёт объект');

manager.drawOptions = { building: 'retail', height: 9 };
// CW-обход на входе — должен нормализоваться к CCW
manager.drawAddPoint(100, 100);
manager.drawAddPoint(110, 110);
manager.drawAddPoint(110, 100);
assert.ok(manager._drawPreview.length > 0, 'превью контура существует');
const newRec = manager.drawFinish();
assert.ok(newRec, 'контур завершён');
assert.equal(newRec.id, 'way/-1', 'отрицательный OSM id');
assert.ok(city.allObjects.includes(newRec), 'запись добавлена в модель');
assert.ok(manager.dirty.has(newRec.id));
assert.ok(manager.standalone.get(newRec.id), 'отдельный меш построен');
const newRing = newRec.polygons[0].outer;
assert.ok(signedArea(newRing.map((v) => [v.x, v.z])) > 0, 'обход нормализован к CCW');
assert.equal(newRec.height, 9);
assert.equal(newRec.floors, 3);
assert.equal(newRec.type, 'retail');
assert.equal(newRec.category, 'commercial');
assert.ok(newRec.area > 0 && Number.isFinite(newRec.centroid.x));
assert.equal(newRec.facadeMaterial, 'facade_panel', 'новое retail-здание получило авто-фасад');
assert.ok(materialCatalog.hasMaterial(newRec.roofMaterial, 'roof'), 'новое retail-здание получило авто-кровлю из палитры');
assert.equal(newRec.roofMaterial, resolveAutoChannelMaterial(newRec, 'roof', materialCatalog), 'авто-кровля совпадает с резолвером');
assert.equal(newRec.facadeOverride, null);
assert.equal(newRec.roofOverride, null);
const newWall = manager.standalone.get(newRec.id);
assert.equal(newWall.material, materialCatalog.getMaterial(newRec.facadeMaterial), 'новое здание текстурировано фасадом');
assert.equal(newWall.metadata.roofMesh.material, materialCatalog.getMaterial(newRec.roofMaterial), 'новое здание текстурировано кровлей');
assert.equal(manager._drawPoints.length, 0, 'после завершения контур очищен');
assert.ok(events.changed > 0, 'колбэк обновления записей вызван');

manager.drawAddPoint(200, 200);
manager.drawAddPoint(210, 200);
manager.drawAddPoint(210, 210);
const newRec2 = manager.drawFinish();
assert.equal(newRec2.id, 'way/-2', 'второй новый id');
const newWall2 = manager.standalone.get(newRec2.id);
assert.ok(materialCatalog.hasMaterial(newRec2.facadeMaterial, 'facade'));
assert.ok(manager.applyRoofMaterial(newRec2, 'roof_metal'));
assert.equal(newRec2.roofOverride, 'roof_metal', 'новому зданию доступно переопределение кровли');
assert.equal(newWall2.metadata.roofMesh.material, materialCatalog.getMaterial('roof_metal'), 'крыша нового здания обновлена');
assert.equal(newRec2.facadeMaterial, resolveAutoChannelMaterial(newRec2, 'facade', materialCatalog), 'фасад нового здания не затронут');
manager.setTool('select');
console.log('6.1 рисование: 2 новых здания (way/-1, way/-2), CCW, отмена и <3 вершин корректны');

// --- 7.1: экспорт в GeoJSON ---
const { exportBuildings } = await import('../src/edit/geojsonExport.js');
const fc = manager.exportGeoJSON();
assert.equal(fc.type, 'FeatureCollection');
assert.equal(fc.features.length, records.length, 'число фич = числу записей (включая новые)');

// Нетронутая фича идентична исходной по геометрии и всем тегам.
const untouchedIdx = records.findIndex((r) => r.feature && !manager.dirty.has(r.id));
const untouched = records[untouchedIdx];
assert.equal(JSON.stringify(fc.features[untouchedIdx].geometry), JSON.stringify(untouched.feature.geometry), 'геометрия нетронутой фичи идентична');
assert.deepEqual(fc.features[untouchedIdx].properties, untouched.feature.properties, 'все теги нетронутой фичи сохранены');

// Правки высоты/атрибутов записаны в теги.
const f51 = fc.features[records.indexOf(rec51)];
assert.equal(f51.properties.height, '15');
assert.equal(f51.properties['building:levels'], '5');
assert.equal(f51.properties.building, 'retail');
assert.equal(f51.properties.name, 'Тестовое здание');

// Трансформ: экспортированная геометрия совпадает с записью (round-trip).
const f32 = fc.features[records.indexOf(rec32)];
assert.notEqual(JSON.stringify(f32.geometry), JSON.stringify(rec32.feature.geometry), 'геометрия перемещённого здания изменилась');
const expV0 = f32.geometry.type === 'Polygon' ? f32.geometry.coordinates[0][0] : f32.geometry.coordinates[0][0][0];
const backV = projection.project(expV0[0], expV0[1]);
assert.ok(Math.abs(backV.x - rec32.polygons[0].outer[0].x) < 1e-6 && Math.abs(backV.z - rec32.polygons[0].outer[0].z) < 1e-6, 'экспорт согласован с локальной проекцией');

// Дырки: внешнее кольцо CCW, дырки CW, замыкание.
const fHole = fc.features[records.indexOf(holeRec)];
const holePolys = fHole.geometry.type === 'Polygon' ? [fHole.geometry.coordinates] : fHole.geometry.coordinates;
for (const rings of holePolys) {
  rings.forEach((ring, ri) => {
    const first = ring[0], last = ring[ring.length - 1];
    assert.equal(first[0], last[0]);
    assert.equal(first[1], last[1]);
    assert.ok(ring.length >= 4);
    const area = signedArea(ring);
    if (ri === 0) assert.ok(area > 0, 'внешнее кольцо CCW');
    else assert.ok(area < 0, 'дырка CW');
  });
}

// Лендмарк: футпринт смещён на ту же величину.
const fLmk = fc.features[records.indexOf(lmk)];
const lmkOrig = lmk.feature.geometry.coordinates[0][0];
const lmkExp = fLmk.geometry.coordinates[0][0];
assert.ok(Math.abs((lmkExp[0] - lmkOrig[0]) - 15 / projection.kx) < 1e-9, 'футпринт лендмарка смещён на 15 м по X');

// Новые здания в экспорте.
const fNew1 = fc.features[records.indexOf(newRec)];
const fNew2 = fc.features[records.indexOf(newRec2)];
assert.equal(fNew1.properties['@id'], 'way/-1');
assert.equal(fNew1.properties.source, 'edit');
assert.equal(fNew2.properties['@id'], 'way/-2');
assert.ok(signedArea(fNew1.geometry.coordinates[0]) > 0, 'новое кольцо CCW');
assert.equal(fNew1.geometry.coordinates[0].length, 4, 'замкнутое кольцо из 3 вершин + замыкающая');

// Невалидная запись блокирует экспорт с сообщением по id.
const badRec = {
  id: 'test_bad_export', feature: null, isNew: true, type: 'yes', height: 10, floors: 3, name: null,
  polygons: [{ outer: [v3(-5, -5), v3(6, 0), v3(5, -5), v3(5, 5), v3(-5, 5), v3(-5, -5)], holes: [] }],
};
assert.throws(
  () => exportBuildings([badRec], projection, new Set([badRec.id])),
  /test_bad_export/,
  'невалидная запись блокирует экспорт с указанием id'
);
console.log('7.1 экспорт:', fc.features.length, 'фич; нетронутые идентичны, правки/новые на месте, валидация работает');

// --- 10: реальный поток указателя (регрессия бага drag вершин) ---
// Node не имеет PointerEvent — минимальный полифилл для simulatePointer*.
if (!globalThis.PointerEvent) {
  globalThis.PointerEvent = class PointerEvent extends Event {
    constructor(type, init = {}) {
      super(type);
      this.button = init.button ?? 0;
      this.buttons = init.buttons ?? 1;
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = 'mouse';
      this.clientX = init.clientX ?? 0;
      this.clientY = init.clientY ?? 0;
      this.offsetX = this.clientX;
      this.offsetY = this.clientY;
      this.isPrimary = true;
      this.preventDefault = () => {};
    }
  };
}

// Колбэки picker как в main.js: в edit-режиме клик ведёт в менеджер.
picker.callbacks.onClick = (record) => {
  if (manager.mode === 'edit' && manager.tool !== 'draw') manager.selectRecord(record);
};
picker.callbacks.onDeselect = () => {
  if (manager.mode === 'edit') manager.selectRecord(null);
};
picker.attach();

const recP = records.find((r) => !LANDMARK_MODELS[r.id] && !manager.dirty.has(r.id) && r.area > 200 && insideOwn(r, r.centroid.x, r.centroid.z));
assert.ok(recP, 'есть здание для проверки потока указателя');
camCtl.camera.target.copyFrom(recP.centroid);
camCtl.camera.alpha = -Math.PI / 2;
camCtl.camera.beta = 0.9;
camCtl.camera.radius = 120;
scene.updateTransformMatrix();
const viewportP = camCtl.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
const toScreenP = (p) => Vector3.Project(p, Matrix.Identity(), scene.getTransformMatrix(), viewportP);
const pointerAt = (s, type) => {
  scene.pointerX = s.x;
  scene.pointerY = s.y;
  const pick = scene.pick(s.x, s.y);
  if (type === 'down') scene.simulatePointerDown(pick, { pointerId: 1, button: 0, clientX: s.x, clientY: s.y });
  else if (type === 'move') scene.simulatePointerMove(pick, { pointerId: 1, clientX: s.x, clientY: s.y });
  else scene.simulatePointerUp(pick, { pointerId: 1, button: 0, clientX: s.x, clientY: s.y });
  return pick;
};

// Выбор здания кликом (стандартный pick попадает в тайл).
const sClick = toScreenP(new Vector3(recP.centroid.x, recP.height, recP.centroid.z));
pointerAt(sClick, 'down');
pointerAt(sClick, 'up');
assert.equal(manager.selected?.id, recP.id, 'клик выделяет здание в edit-режиме');

// Вершины: выбираем вершину на дальней стороне, перекрытую стеной с ракурса;
// стандартный pick попадает в стену, но drag всё равно стартует.
manager.setTool('vertex');
let markerP = null;
let sM = null;
let downPickP = null;
for (const m of manager.vertexMarkers) {
  m.computeWorldMatrix(true);
  const p = toScreenP(m.getAbsolutePosition());
  if (p.x < 0 || p.x > 1280 || p.y < 0 || p.y > 720) continue;
  scene.pointerX = p.x;
  scene.pointerY = p.y;
  const pk = scene.pick(p.x, p.y);
  if (pk?.hit && pk.pickedMesh !== m) {
    markerP = m;
    sM = p;
    downPickP = pk;
    break;
  }
}
assert.ok(markerP, 'нашлась вершина, перекрытая стеной (условие бага)');
assert.ok(downPickP?.hit, 'стандартный pick в позиции маркера попадает в стену');
const refP = markerP.metadata.ref;
const ringP = refP.kind === 'outer' ? recP.polygons[refP.part].outer : recP.polygons[refP.part].holes[refP.hole];
const beforeP = ringP[refP.index].clone();
pointerAt(sM, 'down');
const dragP = markerP.behaviors.find((b) => b.name === 'PointerDrag');
assert.ok(dragP.dragging, 'drag вершины стартует через прицельный pick менеджера');
const sM2 = toScreenP(new Vector3(markerP.position.x + 4, 0.4, markerP.position.z));
pointerAt(sM2, 'move');
assert.ok(Math.abs(ringP[refP.index].x - (beforeP.x + 4)) < 0.5, 'вершина следует за указателем в реальном времени');
pointerAt(sM2, 'up');
assert.ok(!dragP.dragging, 'drag завершён отпусканием');
assert.ok(manager.dirty.has(recP.id), 'правка вершины помечена dirty');

// Гизмо: клик по стрелке оси в utility-сцене двигает меш и запись.
manager.setTool('transform');
scene.render();
scene.updateTransformMatrix();
const gmP = manager.gizmoManager;
const meshP = gmP.attachedMesh;
assert.ok(meshP, 'гизмо прикреплён к мешу записи');
const utilSceneP = gmP.gizmos.positionGizmo.xGizmo._rootMesh.getScene();
const cP = meshP.getAbsolutePosition();
let hitS = null;
outer:
for (const d of [0.5, 1, 2, 3, 5, 8, 12]) {
  for (const axis of [new Vector3(d, 0, 0), new Vector3(0, 0, d)]) {
    const s = toScreenP(cP.add(axis));
    if (s.x < 0 || s.x > 1280 || s.y < 0 || s.y > 720) continue;
    if (utilSceneP.pick(s.x, s.y)?.hit) { hitS = s; break outer; }
  }
}
assert.ok(hitS, 'стрелка гизмо кликабельна на экране');
const posBeforeP = meshP.position.clone();
pointerAt(hitS, 'down');
const sG2 = { x: hitS.x + 50, y: hitS.y + 15 };
pointerAt(sG2, 'move');
scene.render();
pointerAt(sG2, 'up');
assert.ok(meshP.position.subtract(posBeforeP).length() > 1, 'гизмо двигает меш через поток указателя');

// Рисование: клик по ПУСТОЙ земле (pick не попадает в меш) добавляет вершину.
manager.setTool('draw');
let gS = null;
for (const d of [60, 200, 500, 1000, 2000]) {
  const s = toScreenP(new Vector3(recP.centroid.x + d, 0, recP.centroid.z + d));
  if (s.x < 0 || s.x > 1280 || s.y < 0 || s.y > 720) continue;
  if (!scene.pick(s.x, s.y)?.hit) { gS = s; break; }
}
assert.ok(gS, 'нашлась пустая земля без попадания в меш');
pointerAt(gS, 'down');
pointerAt(gS, 'up');
assert.equal(manager._drawPoints.length, 1, 'клик по пустой земле добавляет вершину рисования');
manager.drawCancel();
manager.setTool('select');
console.log('10 поток указателя: выбор, drag вершин (pick перекрыт стеной), гизмо, рисование — работают');

// --- 11: серийное здание с деталями в Edit Mode ---
const engine2 = new NullEngine();
const scene2 = new Scene(engine2);
const catalog2 = await MaterialCatalog.load(scene2, {
  manifest,
  createTexture: async () => new Texture(null, scene2, false, true),
});
const pool2 = new OmskBuildingMaterialPool(scene2, '/textures/omsk', {
  textureFactory: (url, sc) => new Texture(null, sc, false, true),
});
registerSeriesMaterials(catalog2, pool2);
const projection2 = {
  bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
  center: { x: 0, z: 0 },
  extent: { width: 200, depth: 200 },
};
const vv = (x, z) => new Vector3(x, 0, z);
const seriesRec = {
  id: 'way/950001', osmId: 'way/950001', type: 'apartments', category: 'residential',
  floors: 5, height: 15, area: 400, centroid: new Vector3(0, 0, 0),
  polygons: [{ outer: [vv(-10, -5), vv(10, -5), vv(10, 5), vv(-10, 5)], holes: [] }],
  feature: {
    type: 'Feature',
    properties: { '@id': 'way/950001', building: 'apartments', 'building:levels': '5', 'design:ref': '1-447С-33' },
    geometry: null,
  },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
  recognizedFacadeMaterial: null, recognizedRoofMaterial: null, baseElevation: 0,
};
const city2 = await new CityBuilder(scene2, {
  records: [seriesRec], projection: projection2, materialCatalog: catalog2,
  seriesPool: pool2, seriesDetails: 'full',
}).build();
const picker2 = new Picker(scene2, city2, {});
const detailBuckets2 = city2.tileMeshes.filter((m) => m.metadata.part === 'seriesDetail');
assert.ok(detailBuckets2.length >= 2, 'у серийного дома есть батчи деталей');
assert.equal(picker2.resolvePick({
  hit: true, pickedMesh: detailBuckets2[0], faceId: detailBuckets2[0].metadata.starts[0],
}).id, seriesRec.id, 'picking детали тайла разрешает запись');

const manager2 = new MapEditorManager(scene2, city2, { canvas: fakeCanvas }, { picker: picker2 });
manager2.enterEdit();
manager2.selectRecord(seriesRec);
assert.ok(manager2.setTool('vertex'), 'инструмент вершин доступен серийному дому');
const editRoot2 = manager2.standalone.get(seriesRec.id);
assert.ok(editRoot2?.metadata?.editable, 'серийный дом извлечён в редактируемый меш');
assert.ok((editRoot2.metadata.detailMeshes || []).length >= 2, 'редактируемый меш содержит детали');
assert.ok(city2.tileMeshes.every((m) => !m.metadata.records.includes(seriesRec)), 'в тайлах не осталось дублей');
const editDetail2 = editRoot2.metadata.detailMeshes[0];
assert.equal(picker2.resolvePick({ hit: true, pickedMesh: editDetail2, faceId: 0 }).id, seriesRec.id,
  'picking детали редактируемого дома');

const oldRoot2 = editRoot2;
const rootTrisBefore = oldRoot2.getTotalIndices() / 3;
assert.ok(manager2.applyHeight(seriesRec, 18), 'смена высоты серийного дома');
assert.equal(seriesRec.height, 18);
assert.equal(seriesRec.floors, 6);
const newRoot2 = manager2.standalone.get(seriesRec.id);
assert.ok(newRoot2 && newRoot2 !== oldRoot2 && oldRoot2.isDisposed(), 'редактируемый меш пересобран');
assert.ok(newRoot2.metadata.detailMeshes?.length >= 2, 'детали сохранились после смены высоты');
assert.ok(newRoot2.getTotalIndices() / 3 !== rootTrisBefore || newRoot2.metadata.detailMeshes.length > 0);
assert.equal(picker2.resolvePick({ hit: true, pickedMesh: newRoot2.metadata.detailMeshes[0], faceId: 0 }).id,
  seriesRec.id, 'picking детали после перестройки');
manager2.exitEdit();
engine2.dispose();
console.log('11 серийный дом с деталями: извлечение, picking деталей, смена высоты с пересборкой деталей — OK');

engine.dispose();
console.log('OK: режим редактирования прошёл headless-проверку');