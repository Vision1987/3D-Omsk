/**
 * Оркестратор постройки города из OSM-данных (design D3/D8/D9).
 * Здания сливаются в тайлы ~1 км; picking — через карту faceId -> запись.
 * Сборка chunked: каждый тайл уступает поток, чтобы лоадер рисовал прогресс.
 */
import {
  TransformNode, Vector3, MeshBuilder, StandardMaterial, Color3, Mesh,
} from '@babylonjs/core';
import { BuildingFactory } from './BuildingFactory.js';
import { LandmarkFactory } from './landmarks/LandmarkFactory.js';
import { LANDMARK_MODELS } from './landmarks/models.js';
import { RoadNetwork } from './RoadNetwork.js';
import { WaterLayer } from './WaterLayer.js';
import { StreetLights } from './StreetLights.js';
import { Vegetation } from './Vegetation.js';
import { FootprintIndex } from './FootprintIndex.js';

const TILE_SIZE = 1000;

export class CityBuilder {
  constructor(scene, data) {
    this.scene = scene;
    this.data = data; // { records, projection }
    this.layers = {
      roads: new TransformNode('layer_roads', scene),
      buildings: new TransformNode('layer_buildings', scene),
      vegetation: new TransformNode('layer_vegetation', scene),
      water: new TransformNode('layer_water', scene),
      streetLights: new TransformNode('layer_lights', scene),
      markers: new TransformNode('layer_markers', scene),
    };
    this.allObjects = data.records;
    this.tileMeshes = [];
  }

  async build(onProgress) {
    const { records, projection } = this.data;

    this._createGround(projection);

    const factory = new BuildingFactory(this.scene, this.layers.buildings);
    this.factory = factory;

    // Лендмарки строятся отдельными детальными моделями, не тайлами.
    const landmarkRecords = records.filter((r) => LANDMARK_MODELS[r.id]);
    const regularRecords = records.filter((r) => !LANDMARK_MODELS[r.id]);

    // Группировка: тайл -> категория -> записи
    const tiles = new Map();
    for (const r of regularRecords) {
      const tx = Math.floor(r.centroid.x / TILE_SIZE);
      const tz = Math.floor(r.centroid.z / TILE_SIZE);
      const key = `${tx}|${tz}`;
      let byCat = tiles.get(key);
      if (!byCat) { byCat = new Map(); tiles.set(key, byCat); }
      let list = byCat.get(r.category);
      if (!list) { list = []; byCat.set(r.category, list); }
      list.push(r);
    }

    const tileKeys = [...tiles.keys()];
    for (let i = 0; i < tileKeys.length; i++) {
      this._buildTile(factory, tiles.get(tileKeys[i]), tileKeys[i]);
      if (onProgress) onProgress((i + 1) / tileKeys.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // Детальные модели лендмарков (после тайлов, синхронно — десятки мс).
    const landmarkFactory = new LandmarkFactory(this.scene, this.layers.buildings);
    this.landmarkMeshes = landmarkRecords.map((r) =>
      landmarkFactory.buildLandmark(r, LANDMARK_MODELS[r.id])
    );

    // Наземные слои из OSM (фаза 2): отсутствие файла = пустой слой.
    // Окно обрезки совпадает с размером земли (bbox + 1000 м).
    const b = projection.bounds;
    const win = { minX: b.minX - 1000, maxX: b.maxX + 1000, minZ: b.minZ - 1000, maxZ: b.maxZ + 1000 };
    let roadNetwork = null;
    if (this.data.roads?.features?.length) {
      roadNetwork = new RoadNetwork(this.scene, this.layers.roads);
      roadNetwork.build(this.data.roads, projection, win);
    }
    if (this.data.water?.features?.length) {
      const waterLayer = new WaterLayer(this.scene, this.layers.water);
      waterLayer.build(this.data.water, projection, win);
      this.waterLayer = waterLayer;
    }
    if (roadNetwork && roadNetwork.paths.length > 0) {
      const lights = new StreetLights(this.scene, this.layers.streetLights);
      lights.populate(roadNetwork.paths);
      this.streetLights = lights;
    }
    this.roadNetwork = roadNetwork;

    const index = new FootprintIndex(records, this.waterLayer ? this.waterLayer.polygons : []);
    const vegetation = new Vegetation(this.scene, this.layers.vegetation);
    vegetation.populate(index, projection.bounds);
    this.vegetation = vegetation;

    return {
      builder: this,
      projection,
      layers: this.layers,
      allObjects: records,
      tileMeshes: this.tileMeshes,
      landmarkMeshes: this.landmarkMeshes,
      footprintIndex: index,
      vegetation,
      factory,
      roadNetwork,
      waterLayer: this.waterLayer || null,
      streetLights: this.streetLights || null,
      center: new Vector3(projection.center.x, 0, projection.center.z),
      bounds: projection.bounds,
      extent: projection.extent,
    };
  }

  _buildTile(factory, byCat, key) {
    for (const [cat, recs] of byCat) {
      this._mergeCategory(factory, cat, recs, `tile_${key}_${cat}`);
    }
  }

  _mergeCategory(factory, cat, recs, name) {
    const meshes = recs.map((r) => factory.createBuildingMesh(r));

    // Карта диапазонов треугольников: faceId -> запись здания.
    // MergeMeshes сохраняет порядок исходных мешей.
    const starts = new Uint32Array(meshes.length);
    let acc = 0;
    for (let i = 0; i < meshes.length; i++) {
      starts[i] = acc;
      acc += meshes[i].getTotalIndices() / 3;
    }

    const merged = Mesh.MergeMeshes(meshes, true, true, undefined, false, false);
    if (!merged) return null;
    merged.name = name;
    merged.material = factory.materials[cat] || factory.materials.other;
    merged.parent = this.layers.buildings;
    merged.metadata = { buildingTile: true, starts, records: recs };
    merged.receiveShadows = true;
    merged.doNotSyncBoundingInfo = true;
    merged.freezeWorldMatrix();
    this.tileMeshes.push(merged);
    return merged;
  }

  /**
   * Пересобирает тайл без исключённых записей (извлечение здания для правок).
   * Все записи одного тайла-меша принадлежат одной категории.
   * Возвращает новый тайл-меш или null, если записей не осталось.
   */
  rebuildTileWithout(tileMesh, excludeIds) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds);
    const remaining = tileMesh.metadata.records.filter((r) => !exclude.has(r.id));
    const name = tileMesh.name;
    const idx = this.tileMeshes.indexOf(tileMesh);
    if (idx >= 0) this.tileMeshes.splice(idx, 1);
    tileMesh.dispose();
    if (remaining.length === 0) return null;
    return this._mergeCategory(this.factory, remaining[0].category, remaining, name);
  }

  /**
   * Извлекает запись для редактирования: тайл пересобирается без неё,
   * создаётся отдельный меш с metadata.editable. Лендмарк уже отдельный —
   * возвращается его детальная модель.
   */
  detachRecord(record) {
    if (LANDMARK_MODELS[record.id]) {
      return this.landmarkMeshes.find((m) => m.metadata.record.id === record.id) || null;
    }
    const tile = this.tileMeshes.find((m) => m.metadata.records.includes(record));
    if (tile) this.rebuildTileWithout(tile, [record.id]);
    const mesh = this.factory.createEditableMesh(record);
    mesh.parent = this.layers.buildings;
    return mesh;
  }

  _createGround(projection) {
    const { extent, center } = projection;
    const ground = MeshBuilder.CreateGround('ground', {
      width: extent.width + 2000,
      height: extent.depth + 2000,
    }, this.scene);
    ground.position.set(center.x, 0, center.z);

    const mat = new StandardMaterial('mat_ground', this.scene);
    mat.diffuseColor = new Color3(0.16, 0.17, 0.15);
    mat.specularColor = new Color3(0.02, 0.02, 0.02);
    ground.material = mat;
    ground.receiveShadows = true;
    ground.isPickable = false;
    ground.freezeWorldMatrix();
  }

  /**
   * Разрешает faceId слитого тайла в запись здания (бинарный поиск по starts).
   */
  static resolveFace(tileMesh, faceId) {
    const { starts, records } = tileMesh.metadata;
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= faceId) lo = mid;
      else hi = mid - 1;
    }
    return records[lo];
  }
}
