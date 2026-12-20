/**
 * Оркестратор постройки города из OSM-данных (design D3/D8/D9).
 * Здания сливаются в тайлы ~1 км и группируются по материальным бакетам:
 * стены — по (тайл, facadeMaterial), крыши — по (тайл, roofMaterial).
 * Picking — через карту faceId -> запись.
 * Сборка chunked: каждый тайл уступает поток, чтобы лоадер рисовал прогресс.
 */
import {
  TransformNode, Vector2, Vector3, MeshBuilder, StandardMaterial, Color3, Mesh,
} from '@babylonjs/core';
import { BuildingFactory } from './BuildingFactory.js';
import { LandmarkFactory } from './landmarks/LandmarkFactory.js';
import { LANDMARK_MODELS } from './landmarks/models.js';
import { RoadNetwork } from './RoadNetwork.js';
import { WaterLayer } from './WaterLayer.js';
import { StreetLights } from './StreetLights.js';
import { Vegetation } from './Vegetation.js';
import { FootprintIndex } from './FootprintIndex.js';
import {
  resolveAllBuildingMaterials, resolveSeriesForRecord, SERIES_MATERIAL_PREFIX,
} from './materialResolver.js';
import { buildOmskSeriesBatches, prepareSeriesFeature } from '../../scripts/LocalBuildingFeature.ts';
import { buildSeriesDetailBatches } from './series/SeriesDetailBuilder.js';
import { createDetailMesh } from './series/detailKit.js';
import { getDetailMaterial } from './series/detailMaterials.js';
import { buildNonSeriesWindowGlowBatch } from './nonSeriesWindowGlow.js';
import { Terrain } from './Terrain.js';
import {
  computeFootprintTerrainProfile, gradeTerrainForBuildings, resampleTerrainData,
} from '../data/terrain/TerrainData.js';
import { NightGlow } from '../environment/NightGlow.js';
import { compactMeshData, compactSceneGeometry } from './compactGeometry.js';

const TILE_SIZE = 1000;

function sanitizeKey(key) {
  return String(key).replace(/[^a-z0-9_]+/gi, '_');
}

export class CityBuilder {
  constructor(scene, data) {
    this.scene = scene;
    this.data = data; // { records, projection, materialCatalog? }
    this.materialCatalog = data.materialCatalog || null;
    this.seriesPool = data.seriesPool || null;
    this.seriesDetails = data.seriesDetails || 'full';
    this.terrainData = data.terrain || null;
    this.terrain = null;
    this.groundMesh = null;
    this.groundMaterial = null;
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
    this.nightGlow = new NightGlow(scene);
  }

  async build(onProgress) {
    const { records, projection } = this.data;
    if (this.materialCatalog) {
      resolveAllBuildingMaterials(records, this.materialCatalog, {
        water: this.data.water,
        roads: this.data.roads,
        projection,
      });
    }

    if (this.terrainData) {
      // DEM 40 м слишком груб для локальных террас — уточняем до 20 м,
      // затем планируем площадки под крутыми зданиями и их соседями.
      if (this.terrainData.cellSize >= 30 && !this.terrainData.isFallback) {
        this.terrainData = resampleTerrainData(this.terrainData);
      }
      gradeTerrainForBuildings(records, this.terrainData);
      for (const r of records) {
        const profile = computeFootprintTerrainProfile(r, this.terrainData);
        r.baseElevation = profile.base;
        r.foundation = profile.foundation;
      }
      this.terrain = new Terrain(this.scene, null, this.terrainData);
    } else {
      for (const r of records) {
        r.baseElevation = 0;
        r.foundation = 0;
      }
      this._createGround(projection);
    }

    const factory = new BuildingFactory(this.scene, this.layers.buildings, this.materialCatalog, {
      seriesPool: this.seriesPool,
      seriesDetails: this.seriesDetails,
    });
    this.factory = factory;

    // Лендмарки строятся отдельными детальными моделями, не тайлами.
    const landmarkRecords = records.filter((r) => LANDMARK_MODELS[r.id]);
    const regularRecords = records.filter((r) => !LANDMARK_MODELS[r.id]);

    // Группировка: тайл -> стены/крыши -> материальный бакет -> записи
    const tiles = new Map();
    for (const r of regularRecords) {
      const tx = Math.floor(r.centroid.x / TILE_SIZE);
      const tz = Math.floor(r.centroid.z / TILE_SIZE);
      const key = `${tx}|${tz}`;
      let tile = tiles.get(key);
      if (!tile) {
        tile = { walls: new Map(), roofs: new Map(), series: [] };
        tiles.set(key, tile);
      }
      if (this.seriesPool && String(r.facadeMaterial || '').startsWith(SERIES_MATERIAL_PREFIX)) {
        tile.series.push(r);
      } else {
        const wallKey = factory.facadeMaterialKey(r);
        let wallList = tile.walls.get(wallKey);
        if (!wallList) { wallList = []; tile.walls.set(wallKey, wallList); }
        wallList.push(r);
      }

      const roofKey = factory.roofMaterialKey(r);
      let roofList = tile.roofs.get(roofKey);
      if (!roofList) { roofList = []; tile.roofs.set(roofKey, roofList); }
      roofList.push(r);
    }

    const tileKeys = [...tiles.keys()];
    for (let i = 0; i < tileKeys.length; i++) {
      this._buildTile(factory, tiles.get(tileKeys[i]), tileKeys[i]);
      if (onProgress) onProgress((i + 1) / tileKeys.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // Детальные модели лендмарков (после тайлов, синхронно — десятки мс).
    const landmarkFactory = new LandmarkFactory(this.scene, this.layers.buildings, {
      nightGlow: this.nightGlow,
    });
    this.landmarkMeshes = landmarkRecords.map((r) =>
      landmarkFactory.buildLandmark(r, LANDMARK_MODELS[r.id])
    );

    // Наземные слои из OSM (фаза 2): отсутствие файла = пустой слой.
    // Окно обрезки = границы карты/рельефа, иначе bbox + 1000 м.
    const b = projection.bounds;
    const terrainBounds = this.terrainData && !this.terrainData.isFallback
      ? this.terrainData.bounds : null;
    const win = terrainBounds
      ? {
          minX: terrainBounds.minX, maxX: terrainBounds.maxX,
          minZ: terrainBounds.minZ, maxZ: terrainBounds.maxZ,
        }
      : projection.boundsFromFrame
        ? { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ }
        : { minX: b.minX - 1000, maxX: b.maxX + 1000, minZ: b.minZ - 1000, maxZ: b.maxZ + 1000 };
    let roadNetwork = null;
    if (this.data.roads?.features?.length || this.data.railways?.features?.length
        || this.data.embankments?.features?.length) {
      roadNetwork = new RoadNetwork(this.scene, this.layers.roads);
      roadNetwork.build(
        this.data.roads || { type: 'FeatureCollection', features: [] },
        projection, win, this.terrainData, this.data.railways || null,
        this.data.embankments || null
      );
    }
    if (this.data.water?.features?.length) {
      const waterLayer = new WaterLayer(this.scene, this.layers.water);
      waterLayer.build(this.data.water, projection, win, this.terrainData, {
        records: this.data.records || records,
        landmarkMeshes: this.landmarkMeshes,
      });
      this.waterLayer = waterLayer;
    }
    if (roadNetwork && (roadNetwork.paths.length > 0 || roadNetwork.lightPaths.length > 0)) {
      const lights = new StreetLights(this.scene, this.layers.streetLights, {
        nightGlow: this.nightGlow,
      });
      lights.populate(
        roadNetwork.lightPaths.length > 0 ? roadNetwork.lightPaths : roadNetwork.paths,
        {
          terrainData: this.terrainData,
          nightGlow: this.nightGlow,
        }
      );
      this.streetLights = lights;
    }
    this.roadNetwork = roadNetwork;

    const index = new FootprintIndex(records, this.waterLayer ? this.waterLayer.polygons : []);
    const vegetation = new Vegetation(this.scene, this.layers.vegetation);
    vegetation.populate(index, terrainBounds || projection.bounds, {
      terrainData: this.terrainData,
      roadPaths: roadNetwork ? roadNetwork.paths : [],
      records,
    });
    this.vegetation = vegetation;

    // Компактизация оставшихся геометрий (лендмарки, дороги, вода, земля и т.п.).
    compactSceneGeometry(this.scene);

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
      materialCatalog: this.materialCatalog,
      seriesPool: this.seriesPool,
      seriesDetails: this.seriesDetails,
      roadNetwork,
      waterLayer: this.waterLayer || null,
      streetLights: this.streetLights || null,
      nightGlow: this.nightGlow,
      terrain: this.terrain,
      groundMesh: this.groundMesh || null,
      groundMaterial: this.groundMaterial || null,
      terrainData: this.terrainData,
      center: new Vector3(
        projection.center.x,
        this.terrainData ? this.terrainData.getElevationAt(projection.center.x, projection.center.z) : 0,
        projection.center.z
      ),
      bounds: projection.bounds,
      extent: projection.extent,
    };
  }

  _buildTile(factory, tile, key) {
    for (const [matKey, recs] of tile.walls) {
      const name = `tile_${key}_wall_${sanitizeKey(matKey)}`;
      this._mergeBucket(factory, recs, name, factory.materialForKey(matKey), 'wall');
    }
    for (const [matKey, recs] of tile.roofs) {
      const name = `tile_${key}_roof_${sanitizeKey(matKey)}`;
      this._mergeBucket(factory, recs, name, factory.materialForKey(matKey), 'roof');
    }
    if (tile.series && tile.series.length > 0) {
      this._buildSeriesWalls(tile.series, key);
    }
    const regularInTile = [];
    for (const recs of tile.walls.values()) {
      for (const r of recs) regularInTile.push(r);
    }
    this._createNonSeriesWindowGlow(regularInTile, key);
  }

  _seriesFeaturesForRecords(records) {
    const features = [];
    const idToRecord = new Map();
    for (const record of records) {
      const props = record.feature?.properties || record.properties || {};
      const baseElevation = Number(record.baseElevation) || 0;
      const foundation = Number.isFinite(Number(record.foundation))
        ? Math.max(0, Number(record.foundation))
        : (baseElevation > 0 ? 1.5 : 0);
      const polygons = record.polygons || [];
      const facadeIdForSeries = String(record.facadeMaterial || '');
      const resolvedSeries = facadeIdForSeries.startsWith(SERIES_MATERIAL_PREFIX)
        ? resolveSeriesForRecord(record) : null;
      polygons.forEach((poly, pi) => {
        if (!poly?.outer || poly.outer.length < 3) return;
        const featureId = `${record.id}#${pi}`;
        idToRecord.set(featureId, record);
        const facadeId = String(record.facadeMaterial || '');
        const seriesTextureSet = facadeId.startsWith(SERIES_MATERIAL_PREFIX)
          ? facadeId.slice(SERIES_MATERIAL_PREFIX.length) : undefined;
        const feature = {
          id: featureId,
          footprint: poly.outer.map((p) => new Vector2(p.x, p.z)),
          holes: (poly.holes || []).map((h) => h.map((p) => new Vector2(p.x, p.z))),
          tags: props,
          height: Number(record.height) > 0 ? Number(record.height) : 6,
          floors: Number(record.floors) || undefined,
          baseElevation,
          foundation,
          seriesTextureSet,
          templateKey: resolvedSeries?.templateKey || undefined,
          lowerTextureSetId: resolvedSeries?.lowerTextureSetId || undefined,
          lowerFloors: resolvedSeries?.lowerFloors || undefined,
          recognizedRoofMaterial: record.recognizedRoofMaterial || null,
          buildingType: record.type,
          area: Number(record.area) || 0,
        };
        if (record.seriesSidecar?.family) feature.seriesFamily = record.seriesSidecar.family;
        features.push(feature);
      });
    }
    return { features, idToRecord };
  }

  _createSeriesWallBuckets(records, tileKey) {
    if (!this.seriesPool || !records.length) return [];
    const { features, idToRecord } = this._seriesFeaturesForRecords(records);
    if (!features.length) return [];
    const results = buildOmskSeriesBatches(this.scene, features, this.seriesPool, {
      groupKey: () => tileKey,
      windowedWalls: this.seriesDetails === 'off',
    });
    const created = [];
    for (const res of results) {
      const mesh = res.mesh;
      if (!mesh) continue;
      mesh.name = `tile_${tileKey}_series_${sanitizeKey(res.textureSetId)}`;
      mesh.parent = this.layers.buildings;
      mesh.metadata = {
        buildingTile: true,
        part: 'wall',
        series: res.textureSetId,
        tileKey,
        starts: res.starts,
        records: res.featureIds.map((fid) => idToRecord.get(fid)),
      };
      mesh.receiveShadows = true;
      mesh.doNotSyncBoundingInfo = true;
      mesh.freezeWorldMatrix();
      this.tileMeshes.push(mesh);
      created.push(mesh);
    }
    return created;
  }

  _createSeriesDetailBuckets(records, tileKey, options = {}) {
    if (!this.seriesPool || !records.length || this.seriesDetails === 'off') return [];
    const { features, idToRecord } = this._seriesFeaturesForRecords(records);
    if (!features.length) return [];
    const preps = features
      .map((f) => prepareSeriesFeature(f, this.seriesPool, { windowedWalls: false }))
      .filter(Boolean);
    if (!preps.length) return [];
    const results = buildSeriesDetailBatches(this.scene, preps, {
      mode: this.seriesDetails,
      groupKey: () => tileKey,
      onlyClass: options.onlyClass || null,
    });
    const created = [];
    for (const res of results) {
      const mesh = res.mesh;
      if (!mesh) continue;
      mesh.name = `tile_${tileKey}_detail_${sanitizeKey(res.detailClass)}`;
      mesh.parent = this.layers.buildings;
      mesh.metadata = {
        buildingTile: true,
        part: 'seriesDetail',
        detailClass: res.detailClass,
        tileKey,
        starts: res.starts,
        records: res.featureIds.map((fid) => idToRecord.get(fid)),
      };
      mesh.receiveShadows = true;
      mesh.doNotSyncBoundingInfo = true;
      mesh.freezeWorldMatrix();
      if (res.detailClass === 'windowGlow') {
        this.nightGlow?.registerMaterial(mesh.material, 'windowGlow');
        this.nightGlow?.registerMesh(mesh);
      }
      this.tileMeshes.push(mesh);
      created.push(mesh);
    }
    return created;
  }

  /**
   * Ночное свечение окон торговых зданий, больниц/поликлиник (не серийные).
   * Один общий windowGlow-меш на тайл, привязанный к фасадным текстурам.
   */
  _createNonSeriesWindowGlow(records, tileKey) {
    if (!records?.length) return [];
    const batch = buildNonSeriesWindowGlowBatch(records, {
      catalog: this.materialCatalog,
    });
    if (!batch.records.length || !batch.triangles) return [];
    const material = getDetailMaterial(this.scene, 'windowGlow');
    const mesh = createDetailMesh(
      `tile_${tileKey}_detail_nonseries_windowGlow`,
      this.scene,
      batch.data,
      material
    );
    mesh.parent = this.layers.buildings;
    mesh.metadata = {
      buildingTile: true,
      part: 'windowGlow',
      nonSeriesWindowGlow: true,
      detailClass: 'windowGlow',
      tileKey,
      starts: batch.starts,
      records: batch.records,
    };
    mesh.receiveShadows = true;
    mesh.doNotSyncBoundingInfo = true;
    mesh.freezeWorldMatrix();
    this.nightGlow?.registerMaterial(material, 'windowGlow');
    this.nightGlow?.registerMesh(mesh);
    this.tileMeshes.push(mesh);
    return [mesh];
  }

  /**
   * Стены и детали зданий с серийным фасадом (по тайлам), крыши — обычными бакетами.
   */
  _buildSeriesWalls(records, tileKey) {
    if (!this.seriesPool || !records.length) return;
    this._createSeriesWallBuckets(records, tileKey);
    this._createSeriesDetailBuckets(records, tileKey);
  }

  _mergeBucket(factory, recs, name, material, part) {
    const meshes = recs.map((r) => (
      part === 'roof' ? factory.createRoofMesh(r) : factory.createWallMesh(r)
    ));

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
    compactMeshData(merged);
    merged.name = name;
    merged.material = material;
    merged.parent = this.layers.buildings;
    merged.metadata = { buildingTile: true, part, starts, records: recs };
    merged.receiveShadows = true;
    merged.doNotSyncBoundingInfo = true;
    merged.freezeWorldMatrix();
    this.tileMeshes.push(merged);
    return merged;
  }

  /**
   * Пересобирает один бакет без исключённых записей (извлечение здания).
   * Возвращает новый меш или null, если записей не осталось.
   */
  rebuildTileWithout(tileMesh, excludeIds) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds);
    const remaining = tileMesh.metadata.records.filter((r) => !exclude.has(r.id));
    const name = tileMesh.name;
    const material = tileMesh.material;
    const part = tileMesh.metadata.part || 'wall';
    const isSeriesWall = part === 'wall' && Boolean(tileMesh.metadata.series);
    const isSeriesDetail = part === 'seriesDetail';
    const isNonSeriesWindowGlow = Boolean(tileMesh.metadata.nonSeriesWindowGlow);
    const detailClass = tileMesh.metadata.detailClass || null;
    const tileKey = tileMesh.metadata.tileKey
      || `${Math.floor((remaining[0] || tileMesh.metadata.records[0]).centroid.x / TILE_SIZE)}|${Math.floor((remaining[0] || tileMesh.metadata.records[0]).centroid.z / TILE_SIZE)}`;
    const idx = this.tileMeshes.indexOf(tileMesh);
    if (idx >= 0) this.tileMeshes.splice(idx, 1);
    if (detailClass === 'windowGlow') this.nightGlow?.unregisterMesh(tileMesh);
    tileMesh.dispose();
    if (remaining.length === 0) return null;
    if (isNonSeriesWindowGlow) {
      const created = this._createNonSeriesWindowGlow(remaining, tileKey);
      const rebuilt = created[0] || null;
      if (rebuilt) rebuilt.name = name;
      return rebuilt;
    }
    if (isSeriesWall) {
      const created = this._createSeriesWallBuckets(remaining, tileKey);
      const rebuilt = created[0] || null;
      if (rebuilt) rebuilt.name = name;
      return rebuilt;
    }
    if (isSeriesDetail) {
      const created = this._createSeriesDetailBuckets(remaining, tileKey, {
        onlyClass: detailClass,
      });
      const rebuilt = created[0] || null;
      if (rebuilt) rebuilt.name = name;
      return rebuilt;
    }
    return this._mergeBucket(this.factory, remaining, name, material, part);
  }

  /**
   * Извлекает запись для редактирования: запись удаляется из всех бакетов
   * (стены и крыша), создаётся отдельный меш стен с дочерней крышей.
   * Лендмарк уже отдельный — возвращается его детальная модель.
   */
  detachRecord(record) {
    if (LANDMARK_MODELS[record.id]) {
      return this.landmarkMeshes.find((m) => m.metadata.record.id === record.id) || null;
    }
    const buckets = this.tileMeshes.filter((m) => m.metadata.records.includes(record));
    // Серийные стены одного тайла могут быть разбиты на несколько мешей по материалам
    // (напр. нижние этажи красным кирпичом); пересобираем их вместе один раз на тайл.
    const seriesWallBuckets = buckets.filter((m) => m.metadata.part === 'wall' && m.metadata.series);
    if (seriesWallBuckets.length) {
      const tileKeys = [...new Set(seriesWallBuckets.map((m) => m.metadata.tileKey))];
      for (const tileKey of tileKeys) {
        const sameTile = this.tileMeshes.filter((m) => m.metadata.part === 'wall'
          && m.metadata.series && m.metadata.tileKey === tileKey);
        const remaining = new Map();
        for (const mesh of sameTile) {
          for (const rec of mesh.metadata.records || []) {
            if (rec && rec.id !== record.id) remaining.set(rec.id, rec);
          }
        }
        for (const mesh of sameTile) {
          const idx = this.tileMeshes.indexOf(mesh);
          if (idx >= 0) this.tileMeshes.splice(idx, 1);
          mesh.dispose();
        }
        if (remaining.size > 0) this._createSeriesWallBuckets([...remaining.values()], tileKey);
      }
    }
    for (const bucket of buckets) {
      if (!bucket.metadata) continue;
      if (bucket.metadata.part === 'wall' && bucket.metadata.series) continue;
      if (!this.tileMeshes.includes(bucket)) continue;
      this.rebuildTileWithout(bucket, [record.id]);
    }
    const mesh = this.factory.createEditableMesh(record);
    mesh.parent = this.layers.buildings;
    for (const detailMesh of mesh.metadata?.detailMeshes || []) {
      if (detailMesh.metadata?.detailClass === 'windowGlow') {
        this.nightGlow?.registerMaterial(detailMesh.material, 'windowGlow');
        this.nightGlow?.registerMesh(detailMesh);
      }
    }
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
    this.groundMesh = ground;
    this.groundMaterial = mat;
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
