/**
 * Пакетная сборка стен серийных зданий с байковой UV-раскладкой.
 * Геометрия стен строится квадами по рёбрам колец (без ExtrudePolygon),
 * крыши и серийные детали строятся отдельными модулями.
 */
import {
  Mesh,
  Scene,
  VertexData,
  Vector2,
} from '@babylonjs/core';
import earcut from 'earcut';
import { resolveOmskBuildingTexture } from './omskSeriesMapper.ts';
import type { BuildingTags } from './omskSeriesMapper.ts';
import type { OmskBuildingMaterialPool } from './OmskBuildingMaterialPool.ts';
import { analyzeFacadeLayout } from '../src/city/series/facadeLayout.js';
import { resolveSeriesTemplate } from '../src/city/series/seriesTemplates.js';
import { buildFacadePlan } from '../src/city/series/facadeModules.js';
import { compactMeshData } from '../src/city/compactGeometry.js';

export interface LocalBuildingFeature {
  id: string;
  /** Контур основания дома в локальных метрах сцены (X, Z) */
  footprint: Vector2[];
  holes?: Vector2[][];
  tags: BuildingTags;
  /** Полная высота над уровнем земли (метры); если не задана — из этажности */
  height?: number;
  /** Этажность (для выравнивания ряда окон по этажам) */
  floors?: number;
  /** Явный ключ шаблона детализации (архитектурный override по референсу) */
  templateKey?: string;
  /** Отметка земли/подошвы (метры) */
  baseElevation?: number;
  /** Заглубление фундамента вниз (метры) */
  foundation?: number;
  /** Точный набор текстур из резолвера серий (sidecar), если уже определён */
  seriesTextureSet?: string;
  /** Семейство серии для выбора шаблона (sidecar) */
  seriesFamily?: string | null;
  /** Признак fallback-серии */
  seriesFallback?: boolean;
  /** Нижние этажи другим материалом (напр. красный кирпич в высотках Красный Путь 101–105) */
  lowerTextureSetId?: string;
  lowerFloors?: number;
  /** Контекст кровли для деталей (из записи здания) */
  recognizedRoofMaterial?: string | null;
  buildingType?: string;
  area?: number;
}

export interface SeriesBatchOptions {
  groupKey?: (feature: LocalBuildingFeature) => string;
  /** true — legacy-стена с цельными квадами (текстурные окна, режим off) */
  windowedWalls?: boolean;
}

export interface SeriesBatchResult {
  textureSetId: string;
  groupKey: string;
  mesh: Mesh;
  starts: Uint32Array;
  featureIds: string[];
}

export interface PreparedSeriesFeature {
  feature: LocalBuildingFeature;
  textureSetId: string;
  template: any;
  exactTemplate: boolean;
  layout: any;
  height: number;
  floors: number;
  baseElevation: number;
  foundation: number;
  floorHeight: number;
  /** Высота технического этажа под кровлей (0 — отключён). */
  technicalHeight: number;
  /** Высота жилой части без техэтажа. */
  residentialHeight: number;
  technicalFloor: any;
  tileWidthMeters: number;
  tileHeightMeters: number;
  /** Физический размер тайла базовой текстуры (м) для UV в метрах; null — UV по байкам/этажам. */
  uvTileSize?: { width: number; height: number } | null;
  lowerTextureSetId?: string;
  lowerFloors?: number;
  splitY?: number;
  lowerUvTileSize?: { width: number; height: number } | null;
  windowedWalls: boolean;
}

function toXZ(points: any[]): Array<{ x: number; z: number }> {
  return (points || []).map((p) => ({
    x: Number(p.x),
    z: Number.isFinite(Number(p.z)) ? Number(p.z) : Number(p.y),
  }));
}

function openXZ(points: Array<{ x: number; z: number }>): Array<{ x: number; z: number }> {
  const pts = points.slice();
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) < 1e-6) pts.pop();
  }
  if (pts.length > 2) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) > 1e-6) {
      // кольцо OSM обычно замкнуто; если нет — замыкаем логически
    }
  }
  return pts;
}

function signedAreaXZ(pts: Array<{ x: number; z: number }>): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

function ringWithWinding(ring: Array<{ x: number; z: number }>, wantCCW: boolean) {
  const pts = openXZ(ring);
  if (pts.length < 3) return [];
  const area = signedAreaXZ(pts);
  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) pts.reverse();
  return pts;
}

function pushVertex(target: any, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
  target.positions.push(x, y, z);
  target.normals.push(nx, ny, nz);
  target.uvs.push(u, v);
}

/**
 * Резолвит серию, шаблон и фасадную раскладку для фичи.
 */
export function prepareSeriesFeature(
  feature: LocalBuildingFeature,
  pool: OmskBuildingMaterialPool,
  options: { windowedWalls?: boolean } = {}
): PreparedSeriesFeature | null {
  if (!feature?.footprint || feature.footprint.length < 3 || !pool) return null;
  const tags = feature.tags || {};
  const resolved = resolveOmskBuildingTexture(tags);
  const textureSetId = feature.seriesTextureSet && pool.hasTextureSet(feature.seriesTextureSet)
    ? feature.seriesTextureSet
    : resolved.textureSetId;
  if (!pool.hasTextureSet(textureSetId)) return null;

  const metrics = pool.getMetricsForBuilding(tags, textureSetId);
  const height = Number(feature.height) > 0 ? Number(feature.height) : metrics.height;
  const baseElevation = Number(feature.baseElevation) || 0;
  const foundation = Number.isFinite(Number(feature.foundation))
    ? Math.max(0, Number(feature.foundation))
    : (baseElevation > 0 ? 1.5 : 0);
  const levelsTag = Number(tags['building:levels']);
  const floors = Number(feature.floors) > 0
    ? Number(feature.floors)
    : (Number.isFinite(levelsTag) && levelsTag > 0
      ? levelsTag
      : Math.max(1, Math.round(height / Math.max(metrics.tileHeightMeters, 0.1))));

  const seriesLike = {
    textureSetId,
    templateKey: (feature as { templateKey?: string }).templateKey,
    family: feature.seriesFamily !== undefined
      ? feature.seriesFamily
      : (resolved.isFallback ? null : resolved.canonicalSeries),
    isFallback: feature.seriesFallback !== undefined ? feature.seriesFallback : resolved.isFallback,
    canonicalSeries: resolved.canonicalSeries,
  };
  const recordLike = { id: feature.id, floors, height, feature: { properties: tags } };
  const tpl = resolveSeriesTemplate(recordLike, seriesLike);
  const template = tpl?.template || null;

  const outer = toXZ(feature.footprint);
  const holes = (feature.holes || []).map((h) => toXZ(h));
  const layout = analyzeFacadeLayout(
    { id: feature.id, outer, holes },
    template || { bayWidthMeters: metrics.tileWidthMeters }
  );

  const rawFloorHeight = floors > 0 && height > 0 ? height / floors : metrics.tileHeightMeters;
  const tfCfg = template?.technicalFloor;
  let technicalHeight = 0;
  if (!options.windowedWalls && tfCfg && tfCfg.enabled !== false && floors >= 2 && height > 0) {
    const minH = Number(tfCfg.minHeight) > 0 ? Number(tfCfg.minHeight) : 1.4;
    const maxH = Number(tfCfg.maxHeight) > 0 ? Number(tfCfg.maxHeight) : 2.0;
    const ratio = Number(tfCfg.heightRatio) > 0 ? Number(tfCfg.heightRatio) : 0.6;
    let h = Math.min(maxH, Math.max(minH, rawFloorHeight * ratio));
    const maxByFloors = height - floors * 2.1;
    h = Math.min(h, maxByFloors, height * 0.22);
    technicalHeight = h >= 1.0 ? h : 0;
  }
  const residentialHeight = Math.max(0.1, height - technicalHeight);
  const floorHeight = floors > 0 && residentialHeight > 0
    ? residentialHeight / floors
    : metrics.tileHeightMeters;

  let lowerTextureSetId: string | undefined;
  let lowerFloors = 0;
  let splitY: number | undefined;
  let lowerUvTileSize: { width: number; height: number } | null | undefined;
  if (feature.lowerTextureSetId && pool.hasTextureSet(feature.lowerTextureSetId)) {
    const lf = Math.max(1, Math.floor(Number(feature.lowerFloors) || 0));
    if (lf > 0 && lf < floors) {
      lowerTextureSetId = feature.lowerTextureSetId;
      lowerFloors = lf;
      splitY = baseElevation + lf * floorHeight;
      lowerUvTileSize = pool.getUvTileSize(lowerTextureSetId);
    }
  }

  return {
    feature,
    textureSetId,
    template,
    exactTemplate: Boolean(tpl?.exact),
    layout,
    height,
    floors,
    baseElevation,
    foundation,
    floorHeight,
    technicalHeight,
    residentialHeight,
    technicalFloor: technicalHeight > 0 ? tfCfg : null,
    tileWidthMeters: metrics.tileWidthMeters,
    tileHeightMeters: metrics.tileHeightMeters,
    uvTileSize: pool.getUvTileSize(textureSetId),
    lowerTextureSetId,
    lowerFloors,
    splitY,
    lowerUvTileSize,
    windowedWalls: Boolean(options.windowedWalls),
  };
}

/** Legacy-стена: цельные квады по рёбрам (текстурные окна, режим off). */
function buildLegacyWallData(prep: PreparedSeriesFeature, yLow?: number, yHigh?: number) {
  const { feature, layout, height, baseElevation, foundation, floorHeight, tileWidthMeters } = prep;
  const bottomY = yLow !== undefined ? yLow : baseElevation - foundation;
  const topY = yHigh !== undefined ? yHigh : baseElevation + height;
  const data = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], indices: [] as number[] };

  const addQuad = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number, u0: number, u1: number) => {
    const vBottom = (bottomY - baseElevation) / floorHeight;
    const vTop = (topY - baseElevation) / floorHeight;
    const base = data.positions.length / 3;
    pushVertex(data, ax, bottomY, az, nx, 0, nz, u0, vBottom);
    pushVertex(data, bx, bottomY, bz, nx, 0, nz, u1, vBottom);
    pushVertex(data, bx, topY, bz, nx, 0, nz, u1, vTop);
    pushVertex(data, ax, topY, az, nx, 0, nz, u0, vTop);
    data.indices.push(base + 0, base + 3, base + 2, base + 0, base + 2, base + 1);
  };

  if (layout.eligible && layout.edges.length > 0) {
    for (const e of layout.edges) {
      addQuad(e.a.x, e.a.z, e.b.x, e.b.z, e.nx, e.nz, 0, e.bays || 1);
    }
    return data;
  }
  const outer = ringWithWinding(toXZ(feature.footprint), true);
  const rings = [outer, ...(feature.holes || []).map((h) => ringWithWinding(toXZ(h), false))];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let perimeter = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-9) continue;
      const nx = dz / len, nz = -dx / len;
      addQuad(a.x, a.z, b.x, b.z, nx, nz, perimeter / tileWidthMeters, (perimeter + len) / tileWidthMeters);
      perimeter += len;
    }
  }
  return data;
}

/**
 * Геометрия наружных стен серийного дома:
 * full/silhouette — сетка участков вокруг проёмов (окна/двери), U по байкам;
 * off (windowedWalls) — цельные квады с legacy-текстурой.
 */
/**
 * Геометрия полосы стены [yLow; yHigh]: foundation + проёмы + earcut.
 * Позволяет разрезать фасад по границе этажей для разных материалов
 * (например, красный кирпич 2 нижних этажа + белый/жёлтый выше).
 */
export function buildFeatureWallBandData(
  prep: PreparedSeriesFeature,
  yLow: number,
  yHigh: number,
  uvOverride?: { width: number; height: number } | null,
) {
  if (prep.windowedWalls) return buildLegacyWallData(prep, yLow, yHigh);
  const { height, baseElevation, foundation, floorHeight, template, tileWidthMeters } = prep;
  const uvTileSize = uvOverride !== undefined ? uvOverride : prep.uvTileSize;
  const bottomY = baseElevation - foundation;
  const topY = baseElevation + height;
  const low = Math.max(yLow, bottomY);
  const high = Math.min(yHigh, topY);
  const data = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], indices: [] as number[] };
  if (high - low < 1e-4) return data;
  const plan = buildFacadePlan(prep);
  const fallbackBay = Number(template?.bayWidthMeters) > 0
    ? Number(template.bayWidthMeters) : tileWidthMeters || 3.0;

  const addWallQuad = (edge: any, t0: number, t1: number, y0: number, y1: number, uScale: number) => {
    if (t1 - t0 < 1e-4 || y1 - y0 < 1e-4) return;
    const scale = Math.max(uScale, 0.2);
    const ax = edge.a.x + edge.ux * t0, az = edge.a.z + edge.uz * t0;
    const bx = edge.a.x + edge.ux * t1, bz = edge.a.z + edge.uz * t1;
    // Метрическая база (напр. плитка 48 мм, тайл 1 м): UV в метрах,
    // чтобы масштаб плитки не зависел от ширины байка и высоты этажа.
    const u0 = uvTileSize ? t0 / uvTileSize.width : t0 / scale;
    const u1 = uvTileSize ? t1 / uvTileSize.width : t1 / scale;
    const v0 = uvTileSize
      ? (y0 - baseElevation) / uvTileSize.height
      : (y0 - baseElevation) / floorHeight;
    const v1 = uvTileSize
      ? (y1 - baseElevation) / uvTileSize.height
      : (y1 - baseElevation) / floorHeight;
    const base = data.positions.length / 3;
    pushVertex(data, ax, y0, az, edge.nx, 0, edge.nz, u0, v0);
    pushVertex(data, bx, y0, bz, edge.nx, 0, edge.nz, u1, v0);
    pushVertex(data, bx, y1, bz, edge.nx, 0, edge.nz, u1, v1);
    pushVertex(data, ax, y1, az, edge.nx, 0, edge.nz, u0, v1);
    data.indices.push(base + 0, base + 3, base + 2, base + 0, base + 2, base + 1);
  };

  for (const edgePlan of plan.edges) {
    const edge = edgePlan.edge;
    if (!edgePlan.bays || edgePlan.bays <= 0) {
      addWallQuad(edge, 0, edge.length, low, high, fallbackBay);
      continue;
    }
    const uScale = edgePlan.bayWidth;
    if (foundation > 0 && low < baseElevation - 1e-4) {
      addWallQuad(edge, 0, edge.length, low, Math.min(baseElevation, high), uScale);
    }
    const wallLow = Math.max(low, baseElevation);
    if (high - wallLow < 1e-4) continue;

    // Фасад — один прямоугольник с дырками-проёмами, триангуляция earcut:
    // вершины только в углах проёмов, а не 4 квада на каждый проём (меньше память).
    const flat: number[] = [0, wallLow, edge.length, wallLow, edge.length, high, 0, high];
    const holeIndices: number[] = [];
    for (const mod of edgePlan.modules) {
      const { type, openingT0, openingT1, y0, y1 } = mod;
      if (type === 'blank' || openingT1 - openingT0 < 0.05 || y1 - y0 < 0.1) continue;
      if (y1 <= wallLow + 1e-3 || y0 >= high - 1e-3) continue;
      const hy0 = Math.max(y0, wallLow);
      const hy1 = Math.min(y1, high);
      if (hy1 - hy0 < 0.1) continue;
      holeIndices.push(flat.length / 2);
      flat.push(openingT0, hy0, openingT0, hy1, openingT1, hy1, openingT1, hy0);
    }
    const tris = earcut(flat, holeIndices, 2);
    const base = data.positions.length / 3;
    const scale = Math.max(uScale, 0.2);
    for (let i = 0; i < flat.length; i += 2) {
      const tt = flat[i], yy = flat[i + 1];
      const ax = edge.a.x + edge.ux * tt;
      const az = edge.a.z + edge.uz * tt;
      const u = uvTileSize ? tt / uvTileSize.width : tt / scale;
      const v = uvTileSize
        ? (yy - baseElevation) / uvTileSize.height
        : (yy - baseElevation) / floorHeight;
      pushVertex(data, ax, yy, az, edge.nx, 0, edge.nz, u, v);
    }
    for (let i = 0; i < tris.length; i += 3) {
      const ia = base + tris[i], ib = base + tris[i + 1], ic = base + tris[i + 2];
      const ax = data.positions[ia * 3], ay = data.positions[ia * 3 + 1], az = data.positions[ia * 3 + 2];
      const bx = data.positions[ib * 3], by = data.positions[ib * 3 + 1], bz = data.positions[ib * 3 + 2];
      const cx = data.positions[ic * 3], cy = data.positions[ic * 3 + 1], cz = data.positions[ic * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy;
      const nz = ux * vy - uy * vx;
      if (nx * edge.nx + nz * edge.nz < 0) data.indices.push(ia, ic, ib);
      else data.indices.push(ia, ib, ic);
    }
  }
  return data;
}

export function buildFeatureWallData(prep: PreparedSeriesFeature) {
  return buildFeatureWallBandData(
    prep,
    prep.baseElevation - prep.foundation,
    prep.baseElevation + prep.height,
    prep.uvTileSize
  );
}

function createMeshFromData(name: string, scene: Scene, data: any, material: any): Mesh {
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  // Типизированные буферы: Babylon хранит исходный data-массив в Buffer._data,
  // поэтому обычные number[] держат в 2 раза больше памяти, чем Float32Array.
  vd.positions = data.positions instanceof Float32Array ? data.positions : new Float32Array(data.positions);
  vd.normals = data.normals instanceof Float32Array ? data.normals : new Float32Array(data.normals);
  vd.uvs = data.uvs instanceof Float32Array ? data.uvs : new Float32Array(data.uvs);
  vd.indices = data.indices instanceof Uint32Array ? data.indices : new Uint32Array(data.indices);
  vd.applyToMesh(mesh);
  mesh.material = material;
  return mesh;
}

/**
 * Создаёт сгруппированные по (groupKey, textureSetId) слитые меши стен.
 */
export function buildOmskSeriesBatches(
  scene: Scene,
  features: LocalBuildingFeature[],
  pool: OmskBuildingMaterialPool,
  options: SeriesBatchOptions = {}
): SeriesBatchResult[] {
  if (!pool) return [];

  interface Entry { mesh: Mesh; featureId: string; triangles: number; }
  interface Group { groupKey: string; textureSetId: string; entries: Entry[]; }
  const groups = new Map<string, Group>();

  for (const feature of features) {
    if (!feature?.footprint || feature.footprint.length < 3) continue;
    const prep = prepareSeriesFeature(feature, pool, {
      windowedWalls: Boolean(options.windowedWalls),
    });
    if (!prep) continue;

    const groupKey = options.groupKey ? String(options.groupKey(feature)) : '';
    const bands: Array<{ textureSetId: string; data: any }> = [];
    if (prep.lowerTextureSetId && prep.splitY !== undefined) {
      bands.push({
        textureSetId: prep.lowerTextureSetId,
        data: buildFeatureWallBandData(
          prep,
          prep.baseElevation - prep.foundation,
          prep.splitY,
          prep.lowerUvTileSize
        ),
      });
      bands.push({
        textureSetId: prep.textureSetId,
        data: buildFeatureWallBandData(
          prep,
          prep.splitY,
          prep.baseElevation + prep.height,
          prep.uvTileSize
        ),
      });
    } else {
      bands.push({ textureSetId: prep.textureSetId, data: buildFeatureWallData(prep) });
    }

    for (const band of bands) {
      if (!band.data.positions.length) continue;
      const material = pool.getOrCreateMaterial(band.textureSetId);
      const mesh = createMeshFromData(`series_${feature.id}`, scene, band.data, material);
      const key = `${groupKey}|${band.textureSetId}`;
      let group = groups.get(key);
      if (!group) {
        group = { groupKey, textureSetId: band.textureSetId, entries: [] };
        groups.set(key, group);
      }
      group.entries.push({ mesh, featureId: feature.id, triangles: mesh.getTotalIndices() / 3 });
    }
  }

  const results: SeriesBatchResult[] = [];
  for (const group of groups.values()) {
    if (group.entries.length === 0) continue;
    const starts = new Uint32Array(group.entries.length);
    let acc = 0;
    for (let i = 0; i < group.entries.length; i++) {
      starts[i] = acc;
      acc += group.entries[i].triangles;
    }
    const meshes = group.entries.map((e) => e.mesh);
    const merged = meshes.length === 1
      ? meshes[0]
      : Mesh.MergeMeshes(meshes, true, true, undefined, false, false);
    if (!merged) continue;
    compactMeshData(merged);
    merged.name = `omsk_series_${group.groupKey || 'all'}_${group.textureSetId}`;
    merged.material = pool.getOrCreateMaterial(group.textureSetId);
    results.push({
      textureSetId: group.textureSetId,
      groupKey: group.groupKey,
      mesh: merged,
      starts,
      featureIds: group.entries.map((e) => e.featureId),
    });
  }
  return results;
}

/**
 * Совместимый API: один меш на textureSetId.
 */
export function buildOmskCityBatch(
  scene: Scene,
  features: LocalBuildingFeature[],
  pool: OmskBuildingMaterialPool,
  options: SeriesBatchOptions = {}
): Mesh[] {
  const results = buildOmskSeriesBatches(scene, features, pool, options);
  return results.map((res) => {
    res.mesh.name = `omsk_batch_${res.textureSetId}`;
    res.mesh.freezeWorldMatrix();
    return res.mesh;
  });
}
