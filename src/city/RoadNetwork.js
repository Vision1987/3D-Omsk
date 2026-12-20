/**
 * Дорожная сеть из OSM (design D5): ленты по LineString магистралей,
 * ширина по классу highway, слияние в один меш на класс.
 * В слой дорог также входят пешеходный слой (footway/path/steps/pedestrian/cycleway,
 * включая площади-полигоны) и тротуары вдоль магистралей (sidewalk=* или оба по умолчанию).
 * Отсутствие файла = пустой слой (обрабатывается в CityBuilder).
 */
import {
  StandardMaterial, Color3, Mesh, VertexData,
} from '@babylonjs/core';
import earcut from 'earcut';
import { clipPolyline, clipRing } from './clip.js';

const WIDTHS = {
  motorway: 12, trunk: 10, primary: 8, secondary: 6, tertiary: 5,
  motorway_link: 4, trunk_link: 4, primary_link: 4, secondary_link: 4, tertiary_link: 4,
};
const ALLOWED_CLASSES = new Set(Object.keys(WIDTHS));
const ROAD_Y = 0.25;

// Пешеходный слой: явные пешеходные пути OSM и площади.
const PEDESTRIAN_WIDTHS = {
  footway: 2.0,
  pedestrian: 4.0,
  path: 1.5,
  steps: 1.5,
  cycleway: 2.2,
};
const PEDESTRIAN_CLASSES = new Set(Object.keys(PEDESTRIAN_WIDTHS));

// Переулки и местные проезды (отдельный меш и чуть более светлый асфальт).
const LOCAL_ROAD_WIDTHS = {
  residential: 5.5,
  unclassified: 5.0,
  living_street: 4.5,
  service: 3.0,
};
const LOCAL_CLASSES = new Set(Object.keys(LOCAL_ROAD_WIDTHS));
const LOCAL_Y_EXTRA = -0.015; // чуть ниже магистралей, чтобы не спорить на примыканиях

// Мосты: арочный профиль (концы на уровне примыкающих дорог, середина приподнята).
const BRIDGE_LIFT_RATE = 0.03;
const BRIDGE_MIN_LIFT = 0.6;
// Максимальный подъём середины моста над поверхностью (вода/рельеф):
// длинные мосты через Иртыш получают просвет ~14.25 м над водой.
const BRIDGE_MAX_LIFT = 14.0;
const BRIDGE_RAIL_H = 1.0;
const BRIDGE_FASCIA_H = 0.45;
const BRIDGE_RAIL_THICKNESS = 0.24;

// Железнодорожные пути: балласт + две стальные нити (колея 1520 мм).
const RAIL_CLASSES = new Set(['rail', 'narrow_gauge', 'light_rail']);
const RAIL_BALLAST_WIDTH = 4.0;
const RAIL_GAUGE = 1.52;
const RAIL_HEAD_WIDTH = 0.16;
const RAIL_Y_EXTRA = 0.015; // балласт чуть выше дороги, но ниже тротуаров
const RAIL_HEAD_EXTRA = 0.075; // головки рельсов выше балласта

// Набережные: подпорная стенка + парапет вдоль Иртыша.
const EMBANKMENT_WALL_THICKNESS = 0.45;
const EMBANKMENT_PARAPET_THICKNESS = 0.26;
const EMBANKMENT_PARAPET_HEIGHT = 0.55;
const EMBANKMENT_RAILING_HEIGHT = 0.65;
const EMBANKMENT_RAILING_SIZE = 0.055;
const EMBANKMENT_RAILING_POST_SIZE = 0.075;
const EMBANKMENT_RAILING_POST_SPACING = 2.8;
const EMBANKMENT_STAIR_WIDTH = 1.8;
const EMBANKMENT_STAIR_RISER = 0.16;
const EMBANKMENT_STAIR_RAIL_HEIGHT = 0.9;
const EMBANKMENT_BASE_DEPTH = 0.8;
const EMBANKMENT_TOP_LIFT = 0.02;
const EMBANKMENT_SAMPLE_STEP = 6;
const EMBANKMENT_BRIDGE_CLEARANCE = 0.8;

// Тротуары вдоль магистралей: по умолчанию с обеих сторон, если тег sidewalk не задан.
const DEFAULT_SIDEWALK_CLASSES = new Set(['primary', 'secondary', 'tertiary']);
const SIDEWALK_WIDTH = 2.0;
const SIDEWALK_GAP = 0.35;
const SIDEWALK_Y_EXTRA = 0.02;
const PEDESTRIAN_Y_EXTRA = 0.04;

function getSidewalkSides(props, cls) {
  const sw = String(props?.sidewalk || '').toLowerCase();
  const leftTag = String(props?.['sidewalk:left'] || '').toLowerCase();
  const rightTag = String(props?.['sidewalk:right'] || '').toLowerCase();
  const bothTag = String(props?.['sidewalk:both'] || '').toLowerCase();
  const off = (v) => v === 'no' || v === 'none' || v === 'separate';
  if (sw === 'no' || sw === 'none' || sw === 'separate') return [];
  if (sw === 'left') return [1];
  if (sw === 'right') return [-1];
  if (sw === 'both' || sw === 'yes') return [1, -1];
  if (leftTag || rightTag || bothTag) {
    const sides = [];
    const l = leftTag || bothTag;
    const r = rightTag || bothTag;
    if (l && !off(l)) sides.push(1);
    if (r && !off(r)) sides.push(-1);
    return sides;
  }
  return DEFAULT_SIDEWALK_CLASSES.has(cls) ? [1, -1] : [];
}

function isBridgeFeature(props) {
  const b = String(props?.bridge || '').toLowerCase();
  return Boolean(b) && b !== 'no';
}

export class RoadNetwork {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.paths = []; // проецированные полилинии магистралей для фонарей/озеленения
    this.meshes = []; // все меши слоя дорог (магистрали + тротуары + пешеходные)
    this.roadMeshes = []; // только проезжие части
    this.sidewalkMesh = null;
    this.pedestrianMesh = null;
    this.localRoadMesh = null;
    this.bridgeMeshes = []; // деки мостов, ограждения, опоры
    this.bridgePedestrianMesh = null;
    this.railBallastMesh = null;
    this.railSteelMesh = null;
    this.embankmentWallsMesh = null;
    this.embankmentParapetsMesh = null;
    this.embankmentRailingsMesh = null;
    this.embankmentStairsMesh = null;
    this.embankmentMeshes = [];
    this.embankmentSegments = 0;
    this.embankmentStairCount = 0;
    this.bridgeLampPaths = [];
    this.bridgeMergedCount = 0; // сдвоенные мостовые полотна, слитые в одну деку
    this.lightPaths = []; // магистрали + мостовые деки для фонарей
    this.railwaySegments = 0;

    this.roadMat = new StandardMaterial('mat_road', this.scene);
    this.roadMat.diffuseColor = new Color3(0.12, 0.12, 0.13);
    this.roadMat.specularColor = new Color3(0.05, 0.05, 0.05);
    this.roadMat.backFaceCulling = false;
    this.roadMat.freeze();

    this.sidewalkMat = new StandardMaterial('mat_sidewalk', this.scene);
    this.sidewalkMat.diffuseColor = new Color3(0.27, 0.265, 0.25);
    this.sidewalkMat.specularColor = new Color3(0.04, 0.04, 0.04);
    this.sidewalkMat.backFaceCulling = false;
    this.sidewalkMat.freeze();

    this.pedestrianMat = new StandardMaterial('mat_pedestrian', this.scene);
    this.pedestrianMat.diffuseColor = new Color3(0.30, 0.275, 0.23);
    this.pedestrianMat.specularColor = new Color3(0.04, 0.04, 0.04);
    this.pedestrianMat.backFaceCulling = false;
    this.pedestrianMat.freeze();

    this.localRoadMat = new StandardMaterial('mat_road_local', this.scene);
    this.localRoadMat.diffuseColor = new Color3(0.16, 0.155, 0.15);
    this.localRoadMat.specularColor = new Color3(0.04, 0.04, 0.04);
    this.localRoadMat.backFaceCulling = false;
    this.localRoadMat.freeze();

    this.bridgeRailMat = new StandardMaterial('mat_bridge_rail', this.scene);
    this.bridgeRailMat.diffuseColor = new Color3(0.42, 0.41, 0.38);
    this.bridgeRailMat.specularColor = new Color3(0.06, 0.06, 0.06);
    this.bridgeRailMat.backFaceCulling = false;
    this.bridgeRailMat.freeze();

    this.bridgeSupportMat = new StandardMaterial('mat_bridge_support', this.scene);
    this.bridgeSupportMat.diffuseColor = new Color3(0.34, 0.33, 0.31);
    this.bridgeSupportMat.specularColor = new Color3(0.03, 0.03, 0.03);
    this.bridgeSupportMat.backFaceCulling = false;
    this.bridgeSupportMat.freeze();

    this.railBallastMat = new StandardMaterial('mat_rail_ballast', this.scene);
    this.railBallastMat.diffuseColor = new Color3(0.17, 0.155, 0.14);
    this.railBallastMat.specularColor = new Color3(0.03, 0.03, 0.03);
    this.railBallastMat.backFaceCulling = false;
    this.railBallastMat.freeze();

    this.railSteelMat = new StandardMaterial('mat_rail_steel', this.scene);
    this.railSteelMat.diffuseColor = new Color3(0.36, 0.35, 0.34);
    this.railSteelMat.specularColor = new Color3(0.35, 0.35, 0.35);
    this.railSteelMat.specularPower = 48;
    this.railSteelMat.backFaceCulling = false;
    this.railSteelMat.freeze();

    this.embankmentWallMat = new StandardMaterial('mat_embankment_wall', this.scene);
    this.embankmentWallMat.diffuseColor = new Color3(0.40, 0.395, 0.37);
    this.embankmentWallMat.specularColor = new Color3(0.04, 0.04, 0.04);
    this.embankmentWallMat.backFaceCulling = false;
    this.embankmentWallMat.freeze();

    this.embankmentParapetMat = new StandardMaterial('mat_embankment_parapet', this.scene);
    this.embankmentParapetMat.diffuseColor = new Color3(0.56, 0.55, 0.52);
    this.embankmentParapetMat.specularColor = new Color3(0.06, 0.06, 0.06);
    this.embankmentParapetMat.backFaceCulling = false;
    this.embankmentParapetMat.freeze();

    this.embankmentRailingMat = new StandardMaterial('mat_embankment_railing', this.scene);
    this.embankmentRailingMat.diffuseColor = new Color3(0.17, 0.185, 0.20);
    this.embankmentRailingMat.specularColor = new Color3(0.35, 0.35, 0.35);
    this.embankmentRailingMat.specularPower = 32;
    this.embankmentRailingMat.backFaceCulling = false;
    this.embankmentRailingMat.freeze();

    this.embankmentStairsMat = new StandardMaterial('mat_embankment_stairs', this.scene);
    this.embankmentStairsMat.diffuseColor = new Color3(0.46, 0.45, 0.42);
    this.embankmentStairsMat.specularColor = new Color3(0.04, 0.04, 0.04);
    this.embankmentStairsMat.backFaceCulling = false;
    this.embankmentStairsMat.freeze();
  }

  build(geojson, projection, win, terrainData = null, railways = null, embankments = null) {
    this.terrainData = terrainData;
    const byClass = new Map();
    const sidewalkAcc = { positions: [], indices: [], normals: [] };
    const pedestrianAcc = { positions: [], indices: [], normals: [] };
    const localAcc = { positions: [], indices: [], normals: [] };
    const bridgeMotorAcc = { positions: [], indices: [], normals: [] };
    const bridgePedAcc = { positions: [], indices: [], normals: [] };
    const bridgeRailAcc = { positions: [], indices: [], normals: [] };
    const bridgeSupportAcc = { positions: [], indices: [], normals: [] };
    const railBallastAcc = { positions: [], indices: [], normals: [] };
    const railSteelAcc = { positions: [], indices: [], normals: [] };
    const embankmentWallAcc = { positions: [], indices: [], normals: [] };
    const embankmentParapetAcc = { positions: [], indices: [], normals: [] };
    const embankmentRailAcc = { positions: [], indices: [], normals: [] };
    const embankmentStairAcc = { positions: [], indices: [], normals: [] };
    this.embankmentStairCount = 0;
    const bridgeRecords = [];
    const bridgeLampPaths = [];
    const motorBridgeEntries = [];
    const pedBridgeEntries = [];
    this.bridgeMergedCount = 0;
    this.railwaySegments = 0;
    // Лента шириной w выходит за центрлайн на w/2 — сдвигаем окно внутрь,
    // чтобы дороги целиком помещались в границах города.
    const inset = 6;
    const clipWin = {
      minX: win.minX + inset, maxX: win.maxX - inset,
      minZ: win.minZ + inset, maxZ: win.maxZ - inset,
    };

    for (const f of geojson.features) {
      const cls = f.properties?.highway;
      const gtype = f.geometry?.type;
      if (gtype === 'LineString') {
        const isPed = PEDESTRIAN_CLASSES.has(cls);
        const isMain = ALLOWED_CLASSES.has(cls);
        const isLocal = LOCAL_CLASSES.has(cls);
        if (!isPed && !isMain && !isLocal) continue;
        const pts = f.geometry.coordinates.map(([lon, lat]) => projection.project(lon, lat));
        if (pts.length < 2) continue;

        // Overpass отдаёт ways целиком — режем по границам города.
        for (const piece of clipPolyline(pts, clipWin)) {
          if (piece.length < 2) continue;
          if (isBridgeFeature(f.properties)) {
            const width = isPed
              ? (PEDESTRIAN_WIDTHS[cls] || 2)
              : (isMain ? WIDTHS[cls] : LOCAL_ROAD_WIDTHS[cls]);
            const deckExtra = isPed ? PEDESTRIAN_Y_EXTRA : 0;
            if (isPed) {
              pedBridgeEntries.push({
                piece, width, cls, props: f.properties, deckExtra,
              });
            } else {
              motorBridgeEntries.push({
                piece, width, cls, props: f.properties, deckExtra,
                sides: getSidewalkSides(f.properties, cls),
              });
            }
            continue;
          }
          if (isPed) {
            const halfW = (PEDESTRIAN_WIDTHS[cls] || 2) / 2;
            this._appendRibbon(pedestrianAcc, piece, halfW, PEDESTRIAN_Y_EXTRA);
            continue;
          }
          if (isLocal) {
            this._appendRibbon(localAcc, piece, LOCAL_ROAD_WIDTHS[cls] / 2, LOCAL_Y_EXTRA);
            continue;
          }
          const width = WIDTHS[cls];
          this.paths.push({ points: piece, width });

          let acc = byClass.get(cls);
          if (!acc) { acc = { positions: [], indices: [], normals: [] }; byClass.set(cls, acc); }
          this._appendRibbon(acc, piece, width / 2);

          // Тротуары вдоль магистралей: сдвиг от края проезжей части.
          const sides = getSidewalkSides(f.properties, cls);
          if (sides.length) {
            const offset = width / 2 + SIDEWALK_GAP + SIDEWALK_WIDTH / 2;
            for (const side of sides) {
              const shifted = this._offsetPolyline(piece, side * offset);
              if (shifted.length >= 2) {
                this._appendRibbon(sidewalkAcc, shifted, SIDEWALK_WIDTH / 2, SIDEWALK_Y_EXTRA);
              }
            }
          }
        }
        continue;
      }

      // Пешеходные площади/площадки (area=yes): полигоны natural pedestrian/footway.
      if (!PEDESTRIAN_CLASSES.has(cls) || (gtype !== 'Polygon' && gtype !== 'MultiPolygon')) continue;
      const polys = gtype === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const rings of polys) {
        const toLocal = (ring) => ring.map(([lon, lat]) => {
          const p = projection.project(lon, lat);
          return { x: p.x, z: p.z };
        });
        const outer = clipRing(toLocal(rings[0]), clipWin);
        if (outer.length < 3) continue;
        const holes = rings.slice(1).map((h) => clipRing(toLocal(h), clipWin)).filter((h) => h.length >= 3);
        this._appendPolygon(pedestrianAcc, outer, holes, PEDESTRIAN_Y_EXTRA);
      }
    }

    if (motorBridgeEntries.length) {
      this._appendMotorBridges(
        motorBridgeEntries, bridgeMotorAcc, sidewalkAcc, bridgeLampPaths, bridgeRecords,
        pedBridgeEntries
      );
    }
    if (pedBridgeEntries.length) {
      this._appendPedestrianBridges(pedBridgeEntries, bridgePedAcc, bridgeRecords);
    }

    // Железнодорожные пути (балласт + две стальные нити), включая ж/д мосты.
    if (railways?.features?.length) {
      this._appendRailways(
        railways, projection, clipWin, railBallastAcc, railSteelAcc, bridgeRecords
      );
    }

    if (embankments?.features?.length) {
      const bridgeCorridors = this._buildBridgeCorridors(bridgeRecords);
      this._appendEmbankments(
        embankments, projection, clipWin,
        embankmentWallAcc, embankmentParapetAcc, embankmentRailAcc, embankmentStairAcc,
        bridgeCorridors
      );
    }

    this._buildBridgeDetails(bridgeRecords, bridgeRailAcc, bridgeSupportAcc);

    for (const [cls, acc] of byClass) {
      const mesh = this._finalizeMesh(`roads_${cls}`, acc, this.roadMat);
      if (mesh) this.roadMeshes.push(mesh);
    }
    this.sidewalkMesh = this._finalizeMesh('sidewalks', sidewalkAcc, this.sidewalkMat);
    this.pedestrianMesh = this._finalizeMesh('pedestrian_paths', pedestrianAcc, this.pedestrianMat);
    this.localRoadMesh = this._finalizeMesh('local_roads', localAcc, this.localRoadMat);
    const bridgeMotor = this._finalizeMesh('bridge_roads', bridgeMotorAcc, this.roadMat);
    const bridgePed = this._finalizeMesh('bridge_pedestrian', bridgePedAcc, this.pedestrianMat);
    const bridgeRails = this._finalizeMesh('bridge_rails', bridgeRailAcc, this.bridgeRailMat);
    const bridgeSupports = this._finalizeMesh('bridge_supports', bridgeSupportAcc, this.bridgeSupportMat);
    this.railBallastMesh = this._finalizeMesh('railways_ballast', railBallastAcc, this.railBallastMat);
    this.railSteelMesh = this._finalizeMesh('railways_rails', railSteelAcc, this.railSteelMat);
    this.embankmentWallsMesh = this._finalizeMesh(
      'embankment_walls', embankmentWallAcc, this.embankmentWallMat
    );
    this.embankmentParapetsMesh = this._finalizeMesh(
      'embankment_parapets', embankmentParapetAcc, this.embankmentParapetMat
    );
    this.embankmentRailingsMesh = this._finalizeMesh(
      'embankment_railings', embankmentRailAcc, this.embankmentRailingMat
    );
    this.embankmentStairsMesh = this._finalizeMesh(
      'embankment_stairs', embankmentStairAcc, this.embankmentStairsMat
    );
    this.embankmentMeshes = [
      this.embankmentWallsMesh, this.embankmentParapetsMesh,
      this.embankmentRailingsMesh, this.embankmentStairsMesh,
    ].filter(Boolean);
    this.bridgePedestrianMesh = bridgePed;
    this.bridgeMeshes = [bridgeMotor, bridgePed, bridgeRails, bridgeSupports].filter(Boolean);
    this.bridgeLampPaths = bridgeLampPaths;
    this.lightPaths = this.paths.concat(bridgeLampPaths);
  }

  _finalizeMesh(name, acc, material) {
    if (acc.indices.length === 0) return null;
    const mesh = new Mesh(name, this.scene);
    const vd = new VertexData();
    // Типизированные буферы: не держим number[] в Buffer._data (память).
    vd.positions = acc.positions instanceof Float32Array ? acc.positions : new Float32Array(acc.positions);
    vd.indices = acc.indices instanceof Uint32Array ? acc.indices : new Uint32Array(acc.indices);
    vd.normals = acc.normals instanceof Float32Array ? acc.normals : new Float32Array(acc.normals);
    vd.applyToMesh(mesh);
    mesh.material = material;
    mesh.parent = this.parent;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.freezeWorldMatrix();
    this.meshes.push(mesh);
    return mesh;
  }

  _surfaceY(x, z, yExtra = 0) {
    if (!this.terrainData) return ROAD_Y + yExtra;
    const terrain = this.terrainData.getElevationAt(x, z);
    const water = Number.isFinite(this.terrainData.waterLevel)
      ? this.terrainData.waterLevel : -Infinity;
    return Math.max(terrain, water) + ROAD_Y + yExtra;
  }

  _roadY(x, z) {
    return this._surfaceY(x, z, 0);
  }

  _offsetPolyline(pts, offset) {
    const clean = [];
    for (const p of pts) {
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > 0.01) clean.push(p);
    }
    if (clean.length < 2) return [];
    const segN = [];
    for (let i = 0; i < clean.length - 1; i++) {
      const dx = clean[i + 1].x - clean[i].x;
      const dz = clean[i + 1].z - clean[i].z;
      const len = Math.hypot(dx, dz) || 1;
      segN.push({ x: -dz / len, z: dx / len });
    }
    const out = [];
    for (let i = 0; i < clean.length; i++) {
      const p = clean[i];
      const nPrev = i > 0 ? segN[i - 1] : null;
      const nNext = i < clean.length - 1 ? segN[i] : null;
      let nx, nz, scale = 1;
      if (nPrev && nNext) {
        let ax = nPrev.x + nNext.x, az = nPrev.z + nNext.z;
        const al = Math.hypot(ax, az);
        if (al < 1e-4) { nx = nNext.x; nz = nNext.z; }
        else {
          ax /= al; az /= al;
          const dot = Math.max(0.45, ax * nNext.x + az * nNext.z);
          nx = ax; nz = az; scale = 1 / dot;
        }
      } else {
        const n = nNext || nPrev;
        nx = n.x; nz = n.z;
      }
      out.push({ x: p.x + nx * offset * scale, z: p.z + nz * offset * scale });
    }
    return out;
  }

  _polylineLength(pts) {
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    }
    return total;
  }

  _resamplePolyline(pts, step) {
    if (!pts || pts.length < 2) return [];
    const lens = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      lens.push(len);
      total += len;
    }
    if (total < 0.05) return [{ x: pts[0].x, z: pts[0].z, frac: 0 }];
    const n = Math.max(1, Math.ceil(total / Math.max(step, 1)));
    const out = [];
    let seg = 0, segStart = 0;
    for (let k = 0; k <= n; k++) {
      const frac = k / n;
      const target = frac * total;
      while (seg < lens.length - 1 && segStart + lens[seg] < target) {
        segStart += lens[seg];
        seg++;
      }
      const a = pts[seg], b = pts[seg + 1];
      const local = lens[seg] > 1e-6
        ? Math.min(1, Math.max(0, (target - segStart) / lens[seg]))
        : 0;
      out.push({
        x: a.x + (b.x - a.x) * local,
        z: a.z + (b.z - a.z) * local,
        frac,
      });
    }
    return out;
  }

  _samplePolylineAtFraction(pts, frac) {
    if (!pts || pts.length < 2) return null;
    const lens = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      lens.push(len);
      total += len;
    }
    if (total < 0.05) return null;
    const target = Math.min(1, Math.max(0, frac)) * total;
    let acc = 0;
    for (let i = 0; i < lens.length; i++) {
      const len = lens[i];
      if (acc + len >= target || i === lens.length - 1) {
        const local = len > 1e-6 ? Math.min(1, Math.max(0, (target - acc) / len)) : 0;
        const a = pts[i], b = pts[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const l = Math.hypot(dx, dz) || 1;
        return {
          x: a.x + dx * local,
          z: a.z + dz * local,
          ux: dx / l,
          uz: dz / l,
        };
      }
      acc += len;
    }
    return null;
  }

  _groundBaseY(x, z) {
    if (!this.terrainData) return 0;
    const terrain = this.terrainData.getElevationAt(x, z);
    const water = Number.isFinite(this.terrainData.waterLevel)
      ? this.terrainData.waterLevel : -Infinity;
    return Math.max(Number.isFinite(terrain) ? terrain : 0, water);
  }

  _addQuad(acc, p0, p1, p2, p3, nx, ny, nz) {
    const base = acc.positions.length / 3;
    for (const p of [p0, p1, p2, p3]) {
      acc.positions.push(p[0], p[1], p[2]);
      acc.normals.push(nx, ny, nz);
    }
    acc.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  _appendRailways(geojson, projection, clipWin, ballastAcc, steelAcc, bridgeRecords) {
    for (const f of geojson.features || []) {
      const props = f.properties || {};
      if (!RAIL_CLASSES.has(props.railway)) continue;
      if (props.tunnel && props.tunnel !== 'no') continue;
      if (f.geometry?.type !== 'LineString') continue;
      const pts = f.geometry.coordinates.map(([lon, lat]) => projection.project(lon, lat));
      if (pts.length < 2) continue;
      for (const piece of clipPolyline(pts, clipWin)) {
        if (piece.length < 2) continue;
        this.railwaySegments++;
        const isBridge = isBridgeFeature(props);
        const len = this._polylineLength(piece);
        let profile = null;
        if (isBridge) {
          const liftPeak = Math.min(
            BRIDGE_MAX_LIFT,
            Math.max(BRIDGE_MIN_LIFT, len * BRIDGE_LIFT_RATE)
          );
          profile = (frac) => liftPeak * Math.sin(Math.PI * Math.min(1, Math.max(0, frac)));
        }
        const width = RAIL_BALLAST_WIDTH;
        this._appendRibbon(ballastAcc, piece, width / 2, RAIL_Y_EXTRA, profile);
        for (const side of [1, -1]) {
          const shifted = this._offsetPolyline(piece, side * RAIL_GAUGE / 2);
          if (shifted.length >= 2) {
            this._appendRibbon(steelAcc, shifted, RAIL_HEAD_WIDTH / 2, RAIL_HEAD_EXTRA, profile);
          }
        }
        if (isBridge) {
          bridgeRecords.push({
            piece,
            width,
            deckExtra: RAIL_Y_EXTRA,
            profile,
            length: len,
            sidewalkSides: new Set(),
            isPed: false,
          });
        }
      }
    }
  }

  _polylineEndDir(pts, atEnd = false) {
    if (!pts || pts.length < 2) return { x: 0, z: 0 };
    if (!atEnd) {
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1].x - pts[i].x, dz = pts[i + 1].z - pts[i].z;
        const l = Math.hypot(dx, dz);
        if (l > 0.2) return { x: dx / l, z: dz / l };
      }
    } else {
      for (let i = pts.length - 1; i > 0; i--) {
        const dx = pts[i].x - pts[i - 1].x, dz = pts[i].z - pts[i - 1].z;
        const l = Math.hypot(dx, dz);
        if (l > 0.2) return { x: dx / l, z: dz / l };
      }
    }
    return { x: 0, z: 0 };
  }

  _chordDir(pts) {
    if (!pts || pts.length < 2) return { x: 0, z: 0 };
    const a = pts[0], b = pts[pts.length - 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    return { x: dx / l, z: dz / l };
  }

  _distPointPolyline(px, pz, pts) {
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 1e-9 ? ((px - a.x) * dx + (pz - a.z) * dz) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
      if (d < best) best = d;
    }
    return best;
  }

  _appendPedestrianBridges(entries, pedAcc, bridgeRecords) {
    for (const entry of entries) {
      const piece = entry.piece;
      const width = entry.width;
      const deckExtra = entry.deckExtra ?? 0;
      const len = this._polylineLength(piece);
      const liftPeak = Math.min(
        BRIDGE_MAX_LIFT,
        Math.max(BRIDGE_MIN_LIFT, len * BRIDGE_LIFT_RATE)
      );
      const profile = (frac) => liftPeak * Math.sin(Math.PI * Math.min(1, Math.max(0, frac)));
      this._appendRibbon(pedAcc, piece, width / 2, deckExtra, profile);
      bridgeRecords.push({
        piece, width, deckExtra, profile, length: len,
        sidewalkSides: new Set(), isPed: true,
      });
    }
  }

  _projectPointOnPolyline(px, pz, pts) {
    let best = null;
    let acc = 0;
    const total = this._polylineLength(pts);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const l2 = dx * dx + dz * dz;
      let t = ((px - a.x) * dx + (pz - a.z) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const cx = a.x + dx * t, cz = a.z + dz * t;
      const dist = Math.hypot(px - cx, pz - cz);
      if (!best || dist < best.dist) {
        const ux = dx / len, uz = dz / len;
        const side = (px - cx) * (-uz) + (pz - cz) * ux;
        best = {
          x: cx, z: cz, ux, uz, dist, side,
          frac: total > 0 ? (acc + len * t) / total : 0,
        };
      }
      acc += len;
    }
    return best;
  }

  /**
   * Ищет отдельные пешеходные мосты-тротуары, идущие параллельно проезжему мосту.
   * Нужны, чтобы ширина деки доходила до внутреннего края тротуара без щели.
   */
  _adjacentFootwaySides(centerPts, pedEntries) {
    const result = { left: null, right: null };
    if (!pedEntries?.length || !centerPts || centerPts.length < 2) return result;
    const mainLen = this._polylineLength(centerPts);
    if (mainLen < 12) return result;
    const mainDir = this._chordDir(centerPts);
    for (const entry of pedEntries) {
      const piece = entry.piece;
      if (!piece || piece.length < 2) continue;
      const footLen = this._polylineLength(piece);
      if (footLen < mainLen * 0.4 || footLen < 10) continue;
      const dir = this._chordDir(piece);
      if (Math.abs(dir.x * mainDir.x + dir.z * mainDir.z) < 0.65) continue;
      const samples = [];
      let ok = true;
      for (let k = 1; k <= 9; k++) {
        const s = this._samplePolylineAtFraction(piece, k / 10);
        if (!s) { ok = false; break; }
        const pr = this._projectPointOnPolyline(s.x, s.z, centerPts);
        if (!pr || pr.dist > 32) { ok = false; break; }
        samples.push(pr);
      }
      if (!ok || !samples.length) continue;
      const sign = Math.sign(samples[Math.floor(samples.length / 2)].side);
      if (!sign) continue;
      const minSide = Math.max(0.8, entry.width * 0.25);
      if (!samples.every((s) => Math.sign(s.side) === sign && Math.abs(s.side) > minSide)) continue;
      const dists = samples.map((s) => Math.abs(s.side)).sort((a, b) => a - b);
      const med = dists[Math.floor(dists.length / 2)];
      if (med > 25) continue;
      const key = sign > 0 ? 'left' : 'right';
      if (!result[key] || med < result[key].offset) {
        result[key] = { offset: med, width: entry.width };
      }
    }
    return result;
  }

  _expandDeckForFootways(centerPts, width, pedEntries) {
    const half = width / 2;
    const adj = this._adjacentFootwaySides(centerPts, pedEntries);
    let leftExtent = half;
    let rightExtent = half;
    // Небольшой заход деки под тротуар (0.25 м) скрывает шов/щель при изгибе.
    const overlap = 0.25;
    if (adj.left) leftExtent = Math.max(leftExtent, adj.left.offset - adj.left.width / 2 + overlap);
    if (adj.right) rightExtent = Math.max(rightExtent, adj.right.offset - adj.right.width / 2 + overlap);
    if (Math.abs(leftExtent - half) < 0.05 && Math.abs(rightExtent - half) < 0.05) {
      return { piece: centerPts, width };
    }
    const shift = (leftExtent - rightExtent) / 2;
    const shifted = Math.abs(shift) > 0.01 ? this._offsetPolyline(centerPts, shift) : centerPts;
    return {
      piece: shifted.length >= 2 ? shifted : centerPts,
      width: leftExtent + rightExtent,
    };
  }

  _appendSingleMotorBridge(entry, deckAcc, sidewalkAcc, lampPaths, bridgeRecords, pedEntries = []) {
    const expanded = this._expandDeckForFootways(entry.piece, entry.width, pedEntries);
    const piece = expanded.piece;
    const width = expanded.width;
    const deckExtra = entry.deckExtra ?? 0;
    const len = this._polylineLength(piece);
    const liftPeak = Math.min(
      BRIDGE_MAX_LIFT,
      Math.max(BRIDGE_MIN_LIFT, len * BRIDGE_LIFT_RATE)
    );
    const profile = (frac) => liftPeak * Math.sin(Math.PI * Math.min(1, Math.max(0, frac)));
    this._appendRibbon(deckAcc, piece, width / 2, deckExtra, profile);
    const sides = entry.sides || [];
    if (sides.length) {
      const offset = width / 2 + SIDEWALK_GAP + SIDEWALK_WIDTH / 2;
      for (const side of sides) {
        const shifted = this._offsetPolyline(piece, side * offset);
        if (shifted.length >= 2) {
          this._appendRibbon(sidewalkAcc, shifted, SIDEWALK_WIDTH / 2, SIDEWALK_Y_EXTRA, profile);
        }
      }
    }
    bridgeRecords.push({
      piece, width, deckExtra, profile, length: len,
      sidewalkSides: new Set(sides), isPed: false,
    });
    const lampBase = width / 2 + SIDEWALK_GAP + SIDEWALK_WIDTH * 0.55;
    // StreetLights смещает фонарь по правой нормали: +offset — правая сторона way.
    const lampOffset = sides.includes(-1)
      ? lampBase
      : sides.includes(1)
        ? -lampBase
        : width / 2 - 0.4;
    lampPaths.push({
      points: piece,
      width,
      isBridge: true,
      lampOffset,
      lampBaseAt: (x, z, frac) => this._surfaceY(x, z, deckExtra) + profile(frac) - 0.10,
    });
  }

  _appendMotorBridges(entries, deckAcc, sidewalkAcc, lampPaths, bridgeRecords, pedEntries = []) {
    this.bridgeMergedCount = 0;
    const used = new Array(entries.length).fill(false);
    const chains = [];
    const dot2 = (a, b) => a.x * b.x + a.z * b.z;
    const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

    // 1. Склеиваем соседние куски одной проезжей части (OSM иногда режет way на мосту).
    for (let i = 0; i < entries.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      const pts = entries[i].piece.map((p) => ({ x: p.x, z: p.z }));
      const members = [entries[i]];
      let extended = true;
      while (extended) {
        extended = false;
        const start = pts[0], end = pts[pts.length - 1];
        const endDir = this._polylineEndDir(pts, true);
        const startDir = this._polylineEndDir(pts, false);
        for (let j = 0; j < entries.length; j++) {
          if (used[j]) continue;
          const cand = entries[j];
          const cp = cand.piece;
          const cStart = cp[0], cEnd = cp[cp.length - 1];
          const cStartDir = this._polylineEndDir(cp, false);
          const cEndDir = this._polylineEndDir(cp, true);
          if (dist2(end, cStart) <= 3.0 && dot2(endDir, cStartDir) >= 0.6) {
            for (let k = 1; k < cp.length; k++) pts.push({ x: cp[k].x, z: cp[k].z });
            members.push(cand); used[j] = true; extended = true; break;
          }
          if (dist2(end, cEnd) <= 3.0 && dot2(endDir, { x: -cEndDir.x, z: -cEndDir.z }) >= 0.6) {
            for (let k = cp.length - 2; k >= 0; k--) pts.push({ x: cp[k].x, z: cp[k].z });
            members.push(cand); used[j] = true; extended = true; break;
          }
          if (dist2(start, cEnd) <= 3.0 && dot2(startDir, cEndDir) >= 0.6) {
            const pre = [];
            for (let k = 0; k < cp.length - 1; k++) pre.push({ x: cp[k].x, z: cp[k].z });
            pts.unshift(...pre);
            members.push(cand); used[j] = true; extended = true; break;
          }
          if (dist2(start, cStart) <= 3.0 && dot2(startDir, { x: -cStartDir.x, z: -cStartDir.z }) >= 0.6) {
            const pre = [];
            for (let k = cp.length - 1; k >= 1; k--) pre.push({ x: cp[k].x, z: cp[k].z });
            pts.unshift(...pre);
            members.push(cand); used[j] = true; extended = true; break;
          }
        }
      }
      chains.push({
        pts,
        members,
        width: Math.max(...members.map((m) => m.width)),
        name: String(members[0].props?.name || '').trim().toLowerCase(),
        sides: members.some((m) => m.sides.length > 0) ? [1, -1] : [],
        length: this._polylineLength(pts),
      });
    }

    // 2. Сдвоенные полотна: две близкие параллельные проезжие части с
    //    противоположными направлениями сливаются в одну широкую деку моста.
    const chainUsed = new Array(chains.length).fill(false);
    const mergePair = (A, B) => {
      let bPts = B.pts;
      const dFwd = Math.hypot(A.pts[0].x - bPts[0].x, A.pts[0].z - bPts[0].z);
      const dRev = Math.hypot(
        A.pts[0].x - bPts[bPts.length - 1].x, A.pts[0].z - bPts[bPts.length - 1].z
      );
      if (dRev < dFwd) bPts = bPts.slice().reverse();

      const samples = Math.max(4, Math.ceil(Math.max(A.length, B.length) / 12));
      const mergedPts = [];
      let sepSum = 0, sepCount = 0;
      for (let k = 0; k <= samples; k++) {
        const frac = k / samples;
        const sa = this._samplePolylineAtFraction(A.pts, frac);
        const sb = this._samplePolylineAtFraction(bPts, frac);
        if (!sa || !sb) continue;
        mergedPts.push({ x: (sa.x + sb.x) / 2, z: (sa.z + sb.z) / 2 });
        if (k > 0 && k < samples) {
          const lat = Math.abs((sb.x - sa.x) * (-sa.uz) + (sb.z - sa.z) * sa.ux);
          sepSum += lat; sepCount++;
        }
      }
      if (mergedPts.length < 2) return false;
      const meanSep = sepCount ? sepSum / sepCount : 0;
      const baseWidth = Math.max(A.width, B.width, (A.width + B.width) / 2 + meanSep);
      const expanded = this._expandDeckForFootways(mergedPts, baseWidth, pedEntries);
      const deckPts = expanded.piece;
      const fullWidth = expanded.width;
      const len = this._polylineLength(deckPts);
      const liftPeak = Math.min(
        BRIDGE_MAX_LIFT,
        Math.max(BRIDGE_MIN_LIFT, len * BRIDGE_LIFT_RATE)
      );
      const profile = (frac) => liftPeak * Math.sin(Math.PI * Math.min(1, Math.max(0, frac)));
      this._appendRibbon(deckAcc, deckPts, fullWidth / 2, 0, profile);

      const hasSides = A.sides.length > 0 || B.sides.length > 0;
      const sidewalkSides = new Set(hasSides ? [1, -1] : []);
      if (hasSides) {
        const offset = fullWidth / 2 + SIDEWALK_GAP + SIDEWALK_WIDTH / 2;
        for (const side of [1, -1]) {
          const shifted = this._offsetPolyline(deckPts, side * offset);
          if (shifted.length >= 2) {
            this._appendRibbon(sidewalkAcc, shifted, SIDEWALK_WIDTH / 2, SIDEWALK_Y_EXTRA, profile);
          }
        }
      }
      bridgeRecords.push({
        piece: deckPts, width: fullWidth, deckExtra: 0, profile, length: len,
        sidewalkSides, isPed: false, merged: true,
      });
      const lampBase = fullWidth / 2
        + (hasSides ? SIDEWALK_GAP + SIDEWALK_WIDTH * 0.55 : 0.45);
      for (const side of [1, -1]) {
        lampPaths.push({
          points: deckPts,
          width: fullWidth,
          isBridge: true,
          lampOffset: -side * lampBase,
          lampBaseAt: (x, z, frac) => this._surfaceY(x, z, 0) + profile(frac) - 0.10,
        });
      }
      this.bridgeMergedCount++;
      return true;
    };

    for (let i = 0; i < chains.length; i++) {
      if (chainUsed[i]) continue;
      const A = chains[i];
      let bestIdx = -1, bestScore = Infinity;
      for (let j = 0; j < chains.length; j++) {
        if (i === j || chainUsed[j]) continue;
        const B = chains[j];
        if (A.name && B.name && A.name !== B.name) continue;
        const lenRatio = Math.min(A.length, B.length) / Math.max(A.length, B.length);
        if (lenRatio < 0.5) continue;
        const dirA = this._chordDir(A.pts);
        const dirB = this._chordDir(B.pts);
        if (dirA.x * dirB.x + dirA.z * dirB.z > -0.5) continue;
        const separations = [];
        let maxSep = 0, ok = true;
        for (let k = 1; k <= 9; k++) {
          const s = this._samplePolylineAtFraction(A.pts, k / 10);
          if (!s) { ok = false; break; }
          const d = this._distPointPolyline(s.x, s.z, B.pts);
          separations.push(d);
          if (d > maxSep) maxSep = d;
        }
        if (!ok || maxSep > 45) continue;
        separations.sort((a, b) => a - b);
        const med = separations[Math.floor(separations.length / 2)];
        if (med > 24) continue;
        const score = med + Math.abs(A.length - B.length) * 0.05;
        if (score < bestScore) { bestScore = score; bestIdx = j; }
      }
      if (bestIdx >= 0 && mergePair(A, chains[bestIdx])) {
        chainUsed[i] = true;
        chainUsed[bestIdx] = true;
        continue;
      }
      chainUsed[i] = true;
      for (const m of A.members) {
        this._appendSingleMotorBridge(m, deckAcc, sidewalkAcc, lampPaths, bridgeRecords, pedEntries);
      }
    }
  }

  _buildBridgeCorridors(bridgeRecords) {
    const corridors = [];
    for (const br of bridgeRecords) {
      if (!br.piece || br.piece.length < 2) continue;
      const sample = this._resamplePolyline(br.piece, EMBANKMENT_SAMPLE_STEP);
      if (sample.length < 2) continue;
      const sideExtra = br.sidewalkSides && br.sidewalkSides.size > 0
        ? SIDEWALK_GAP + SIDEWALK_WIDTH : 0;
      const halfW = br.width / 2 + sideExtra + EMBANKMENT_BRIDGE_CLEARANCE;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of sample) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      corridors.push({ sample, halfW, minX, maxX, minZ, maxZ });
    }
    return corridors;
  }

  _isBridgeBlocked(corridors, x, z) {
    for (const c of corridors) {
      const margin = c.halfW + EMBANKMENT_SAMPLE_STEP;
      if (x < c.minX - margin || x > c.maxX + margin
        || z < c.minZ - margin || z > c.maxZ + margin) continue;
      const r2 = c.halfW * c.halfW;
      for (const p of c.sample) {
        const dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz <= r2) return true;
      }
    }
    return false;
  }

  _bridgeClearance(corridors, x, z) {
    let best = Infinity;
    for (const c of corridors) {
      const margin = 40;
      if (x < c.minX - margin || x > c.maxX + margin
        || z < c.minZ - margin || z > c.maxZ + margin) continue;
      for (const p of c.sample) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < best) best = d;
      }
    }
    return best;
  }

  _appendEmbankments(geojson, projection, clipWin, wallAcc, parapetAcc, railAcc, stairAcc, bridgeCorridors = []) {
    for (const f of geojson.features || []) {
      const props = f.properties || {};
      const role = props.role;
      if (role !== 'retaining_wall' && role !== 'promenade' && role !== 'street' && role !== 'stairs') continue;
      if (f.geometry?.type !== 'LineString') continue;
      const pts = f.geometry.coordinates.map(([lon, lat]) => {
        const p = projection.project(lon, lat);
        return { x: p.x, z: p.z };
      });
      if (pts.length < 2) continue;
      if (role === 'stairs') {
        for (const piece of clipPolyline(pts, clipWin)) {
          if (piece.length >= 2) this._appendStairFlight(stairAcc, railAcc, piece, props);
        }
        continue;
      }
      let yExtra = 0;
      let lineOffset = 0;
      if (role === 'promenade' || role === 'street') {
        const side = Number(props.bankSide) === 1 ? 1 : -1;
        if (role === 'promenade') {
          const width = PEDESTRIAN_WIDTHS[props.highway] || 2.0;
          yExtra = PEDESTRIAN_Y_EXTRA;
          lineOffset = side * (width / 2 + EMBANKMENT_PARAPET_THICKNESS / 2 + 0.02);
        } else {
          const width = WIDTHS[props.highway] || LOCAL_ROAD_WIDTHS[props.highway] || 6;
          yExtra = SIDEWALK_Y_EXTRA;
          lineOffset = side * (width / 2 + SIDEWALK_GAP + SIDEWALK_WIDTH
            + EMBANKMENT_PARAPET_THICKNESS / 2 + 0.02);
        }
      }
      for (const piece of clipPolyline(pts, clipWin)) {
        if (piece.length < 2) continue;
        this.embankmentSegments++;
        const sampled = this._resamplePolyline(piece, EMBANKMENT_SAMPLE_STEP);
        if (sampled.length < 2) continue;
        const line = lineOffset !== 0 ? this._offsetPolyline(sampled, lineOffset) : sampled;
        if (line.length < 2) continue;
        // Разрыв набережной в створе моста/путепровода: стенка, парапет и перила
        // не должны проходить сквозь проезжую часть или упираться в деку.
        const runs = [];
        let run = [];
        for (const p of line) {
          if (this._isBridgeBlocked(bridgeCorridors, p.x, p.z)) {
            if (run.length >= 2) runs.push(run);
            run = [];
          } else {
            run.push(p);
          }
        }
        if (run.length >= 2) runs.push(run);
        for (const runPts of runs) {
          const runLen = this._polylineLength(runPts);
          if (runLen < 1.0) continue;
          // Короткие обрывки у моста (съезды/примыкания) не оставляем торчать.
          if (runLen < 12) {
            const mid = runPts[Math.floor(runPts.length / 2)];
            if (this._bridgeClearance(bridgeCorridors, mid.x, mid.z) < 25) continue;
          }
          this._appendEmbankmentRun(wallAcc, parapetAcc, railAcc, runPts, yExtra);
        }
      }
    }
  }

  _appendEmbankmentRun(wallAcc, parapetAcc, railAcc, points, yExtra) {
    const wallHalf = EMBANKMENT_WALL_THICKNESS / 2;
    const parapetHalf = EMBANKMENT_PARAPET_THICKNESS / 2;
    const leftWall = this._offsetPolyline(points, wallHalf);
    const rightWall = this._offsetPolyline(points, -wallHalf);
    const leftParapet = this._offsetPolyline(points, parapetHalf);
    const rightParapet = this._offsetPolyline(points, -parapetHalf);
    const count = Math.min(
      points.length, leftWall.length, rightWall.length,
      leftParapet.length, rightParapet.length
    );
    if (count < 2) return;
    const waterLevel = this.terrainData && Number.isFinite(this.terrainData.waterLevel)
      ? this.terrainData.waterLevel : null;
    const topAt = (p) => this._surfaceY(p.x, p.z, yExtra) + EMBANKMENT_TOP_LIFT;
    const bottomAt = (p) => (waterLevel !== null
      ? waterLevel - EMBANKMENT_BASE_DEPTH
      : this._groundBaseY(p.x, p.z) - 1.5);

    for (let i = 0; i < count - 1; i++) {
      const cA = points[i], cB = points[i + 1];
      const dx = cB.x - cA.x, dz = cB.z - cA.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const nx = -dz / len, nz = dx / len;
      const topA = topAt(cA), topB = topAt(cB);
      const botA = bottomAt(cA), botB = bottomAt(cB);
      const parTopA = topA + EMBANKMENT_PARAPET_HEIGHT;
      const parTopB = topB + EMBANKMENT_PARAPET_HEIGHT;

      const lwA = leftWall[i], lwB = leftWall[i + 1];
      const rwA = rightWall[i], rwB = rightWall[i + 1];
      // Подпорная стенка: две боковые грани и верхняя кромка.
      this._addQuad(wallAcc,
        [lwA.x, botA, lwA.z], [lwB.x, botB, lwB.z],
        [lwB.x, topB, lwB.z], [lwA.x, topA, lwA.z], nx, 0, nz);
      this._addQuad(wallAcc,
        [rwB.x, botB, rwB.z], [rwA.x, botA, rwA.z],
        [rwA.x, topA, rwA.z], [rwB.x, topB, rwB.z], -nx, 0, -nz);
      this._addQuad(wallAcc,
        [lwA.x, topA, lwA.z], [lwB.x, topB, lwB.z],
        [rwB.x, topB, rwB.z], [rwA.x, topA, rwA.z], 0, 1, 0);

      const lpA = leftParapet[i], lpB = leftParapet[i + 1];
      const rpA = rightParapet[i], rpB = rightParapet[i + 1];
      // Парапет поверх стенки.
      this._addQuad(parapetAcc,
        [lpA.x, topA, lpA.z], [lpB.x, topB, lpB.z],
        [lpB.x, parTopB, lpB.z], [lpA.x, parTopA, lpA.z], nx, 0, nz);
      this._addQuad(parapetAcc,
        [rpB.x, topB, rpB.z], [rpA.x, topA, rpA.z],
        [rpA.x, parTopA, rpA.z], [rpB.x, parTopB, rpB.z], -nx, 0, -nz);
      this._addQuad(parapetAcc,
        [lpA.x, parTopA, lpA.z], [lpB.x, parTopB, lpB.z],
        [rpB.x, parTopB, rpB.z], [rpA.x, parTopA, rpA.z], 0, 1, 0);

      // Торцы в начале и конце линии.
      if (i === 0) {
        const ux = dx / len, uz = dz / len;
        this._addQuad(wallAcc,
          [rwA.x, botA, rwA.z], [lwA.x, botA, lwA.z],
          [lwA.x, topA, lwA.z], [rwA.x, topA, rwA.z], -ux, 0, -uz);
        this._addQuad(parapetAcc,
          [rpA.x, topA, rpA.z], [lpA.x, topA, lpA.z],
          [lpA.x, parTopA, lpA.z], [rpA.x, parTopA, rpA.z], -ux, 0, -uz);
      }
      if (i === count - 2) {
        const ux = dx / len, uz = dz / len;
        this._addQuad(wallAcc,
          [lwB.x, botB, lwB.z], [rwB.x, botB, rwB.z],
          [rwB.x, topB, rwB.z], [lwB.x, topB, lwB.z], ux, 0, uz);
        this._addQuad(parapetAcc,
          [lpB.x, topB, lpB.z], [rpB.x, topB, rpB.z],
          [rpB.x, parTopB, rpB.z], [lpB.x, parTopB, lpB.z], ux, 0, uz);
      }
    }
    this._appendEmbankmentRailing(railAcc, points, (p) => topAt(p) + EMBANKMENT_PARAPET_HEIGHT);
  }

  _appendEmbankmentRailing(acc, points, baseAt) {
    const size = EMBANKMENT_RAILING_SIZE;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      if (Math.hypot(b.x - a.x, b.z - a.z) < 0.05) continue;
      const baseA = baseAt(a), baseB = baseAt(b);
      // Верхний поручень и средняя перекладина.
      this._appendMetalBar(acc,
        { x: a.x, y: baseA + EMBANKMENT_RAILING_HEIGHT - size / 2, z: a.z },
        { x: b.x, y: baseB + EMBANKMENT_RAILING_HEIGHT - size / 2, z: b.z }, size);
      this._appendMetalBar(acc,
        { x: a.x, y: baseA + EMBANKMENT_RAILING_HEIGHT * 0.52, z: a.z },
        { x: b.x, y: baseB + EMBANKMENT_RAILING_HEIGHT * 0.52, z: b.z }, size * 0.8);
    }
    const posts = this._resamplePolyline(points, EMBANKMENT_RAILING_POST_SPACING);
    for (const p of posts) {
      const s = this._samplePolylineAtFraction(points, p.frac);
      if (!s) continue;
      const base = baseAt(p);
      this._appendPostBox(acc, p.x, p.z, base, base + EMBANKMENT_RAILING_HEIGHT,
        EMBANKMENT_RAILING_POST_SIZE, s.ux, s.uz);
    }
  }

  _appendMetalBar(acc, A, B, thickness) {
    const dx = B.x - A.x, dz = B.z - A.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.02) return;
    const px = -dz / len, pz = dx / len;
    const h = thickness / 2;
    const c = (p, sn, sy) => [p.x + px * sn * h, p.y + sy * h, p.z + pz * sn * h];
    this._addQuad(acc, c(A, 1, -1), c(B, 1, -1), c(B, 1, 1), c(A, 1, 1), px, 0, pz);
    this._addQuad(acc, c(B, -1, -1), c(A, -1, -1), c(A, -1, 1), c(B, -1, 1), -px, 0, -pz);
    this._addQuad(acc, c(A, 1, 1), c(B, 1, 1), c(B, -1, 1), c(A, -1, 1), 0, 1, 0);
    this._addQuad(acc, c(A, -1, -1), c(B, -1, -1), c(B, 1, -1), c(A, 1, -1), 0, -1, 0);
  }

  _appendPostBox(acc, x, z, yBot, yTop, size, ux, uz) {
    const h = size / 2;
    const l = Math.hypot(ux, uz) || 1;
    const vx = ux / l, vz = uz / l;
    const nx = -vz, nz = vx;
    const corner = (su, sn, y) => [
      x + vx * su * h + nx * sn * h, y, z + vz * su * h + nz * sn * h,
    ];
    const b1 = corner(1, 1, yBot), b2 = corner(-1, 1, yBot);
    const b3 = corner(-1, -1, yBot), b4 = corner(1, -1, yBot);
    const t1 = corner(1, 1, yTop), t2 = corner(-1, 1, yTop);
    const t3 = corner(-1, -1, yTop), t4 = corner(1, -1, yTop);
    this._addQuad(acc, b1, b2, t2, t1, nx, 0, nz);
    this._addQuad(acc, b3, b4, t4, t3, -nx, 0, -nz);
    this._addQuad(acc, b2, b3, t3, t2, -vx, 0, -vz);
    this._addQuad(acc, b4, b1, t1, t4, vx, 0, vz);
    this._addQuad(acc, t4, t3, t2, t1, 0, 1, 0);
  }

  _appendStairFlight(stairAcc, railAcc, piece, props) {
    const pts = piece.slice();
    const hAt = (p) => this._surfaceY(p.x, p.z, PEDESTRIAN_Y_EXTRA);
    if (hAt(pts[pts.length - 1]) > hAt(pts[0])) pts.reverse();
    const topY = hAt(pts[0]) + 0.02;
    const bottomY = hAt(pts[pts.length - 1]) + 0.02;
    const drop = Math.max(0, topY - bottomY);
    const steps = Math.max(2, Math.min(20, Math.ceil(drop / EMBANKMENT_STAIR_RISER)));
    const widthTag = Number(props.width);
    const width = widthTag > 0.5 ? Math.max(1.2, Math.min(4, widthTag)) : EMBANKMENT_STAIR_WIDTH;
    const halfW = width / 2;
    const solidBase = bottomY - 0.25;
    const samples = [];
    for (let k = 0; k <= steps; k++) {
      const s = this._samplePolylineAtFraction(pts, k / steps);
      if (s) samples.push(s);
    }
    if (samples.length < 2) return;
    this.embankmentStairCount++;
    const n = samples.length - 1;
    const rise = drop / n;
    for (let i = 0; i < n; i++) {
      const a = samples[i], b = samples[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      const aL = [a.x + nx * halfW, a.z + nz * halfW];
      const aR = [a.x - nx * halfW, a.z - nz * halfW];
      const bL = [b.x + nx * halfW, b.z + nz * halfW];
      const bR = [b.x - nx * halfW, b.z - nz * halfW];
      const treadY = topY - (i + 1) * rise;
      const upperY = topY - i * rise;
      this._addQuad(stairAcc,
        [aL[0], treadY, aL[1]], [bL[0], treadY, bL[1]],
        [bR[0], treadY, bR[1]], [aR[0], treadY, aR[1]], 0, 1, 0);
      this._addQuad(stairAcc,
        [aL[0], solidBase, aL[1]], [bL[0], solidBase, bL[1]],
        [bL[0], treadY, bL[1]], [aL[0], treadY, aL[1]], nx, 0, nz);
      this._addQuad(stairAcc,
        [bR[0], solidBase, bR[1]], [aR[0], solidBase, aR[1]],
        [aR[0], treadY, aR[1]], [bR[0], treadY, bR[1]], -nx, 0, -nz);
      this._addQuad(stairAcc,
        [aR[0], treadY, aR[1]], [aL[0], treadY, aL[1]],
        [aL[0], upperY, aL[1]], [aR[0], upperY, aR[1]], -ux, 0, -uz);
    }
    if (String(props.handrail || '').toLowerCase() !== 'no') {
      this._appendStairRailings(railAcc, samples, topY, rise, halfW);
    }
  }

  _appendStairRailings(acc, samples, topY, rise, halfW) {
    const n = samples.length - 1;
    const offset = halfW + 0.05;
    const railH = EMBANKMENT_STAIR_RAIL_HEIGHT;
    for (const side of [1, -1]) {
      const pts = [];
      for (let k = 0; k <= n; k++) {
        const s = samples[k];
        const nx = -s.uz, nz = s.ux;
        pts.push({
          x: s.x + nx * side * offset,
          z: s.z + nz * side * offset,
          y: topY - k * rise,
        });
      }
      for (let k = 0; k < n; k++) {
        const A = pts[k], B = pts[k + 1];
        this._appendMetalBar(acc,
          { x: A.x, y: A.y + railH, z: A.z },
          { x: B.x, y: B.y + railH, z: B.z }, 0.055);
      }
      for (let k = 0; k <= n; k++) {
        if (k !== 0 && k !== n && k % 2 !== 0) continue;
        const s = samples[k];
        const p = pts[k];
        this._appendPostBox(acc, p.x, p.z, p.y - 0.02, p.y + railH + 0.03,
          0.055, s.ux, s.uz);
      }
    }
  }

  _buildBridgeDetails(records, railAcc, supportAcc) {
    for (const br of records) {
      const sample = this._resamplePolyline(br.piece, 8);
      if (sample.length >= 2) {
        // Парапет/ограждение по обоим краям деки с запасом по высоте и фасцией снизу.
        for (const side of [1, -1]) {
          const offset = br.width / 2
            + (br.sidewalkSides.has(side) ? SIDEWALK_GAP + SIDEWALK_WIDTH : 0)
            + 0.15;
          const shifted = this._offsetPolyline(sample, side * offset);
          const count = Math.min(shifted.length, sample.length);
          for (let i = 0; i < count - 1; i++) {
            const a = shifted[i], b = shifted[i + 1];
            const dx = b.x - a.x, dz = b.z - a.z;
            const len = Math.hypot(dx, dz);
            if (len < 0.05) continue;
            const nx = -dz / len, nz = dx / len;
            const half = BRIDGE_RAIL_THICKNESS / 2;
            const ya = this._surfaceY(a.x, a.z, br.deckExtra) + br.profile(sample[i].frac);
            const yb = this._surfaceY(b.x, b.z, br.deckExtra) + br.profile(sample[i + 1].frac);
            const aOut = [a.x + nx * half, a.z + nz * half];
            const aIn = [a.x - nx * half, a.z - nz * half];
            const bOut = [b.x + nx * half, b.z + nz * half];
            const bIn = [b.x - nx * half, b.z - nz * half];
            const yaBot = ya - BRIDGE_FASCIA_H, yaTop = ya + BRIDGE_RAIL_H;
            const ybBot = yb - BRIDGE_FASCIA_H, ybTop = yb + BRIDGE_RAIL_H;
            this._addQuad(railAcc,
              [aOut[0], yaBot, aOut[1]], [bOut[0], ybBot, bOut[1]],
              [bOut[0], ybTop, bOut[1]], [aOut[0], yaTop, aOut[1]],
              nx, 0, nz);
            this._addQuad(railAcc,
              [aIn[0], yaBot, aIn[1]], [bIn[0], ybBot, bIn[1]],
              [bIn[0], ybTop, bIn[1]], [aIn[0], yaTop, aIn[1]],
              -nx, 0, -nz);
            this._addQuad(railAcc,
              [aOut[0], yaTop, aOut[1]], [bOut[0], ybTop, bOut[1]],
              [bIn[0], ybTop, bIn[1]], [aIn[0], yaTop, aIn[1]],
              0, 1, 0);
          }
        }
      }

      // Опоры под длинными мостами/путепроводами.
      if (br.length >= 18) {
        const count = Math.max(1, Math.round(br.length / 45));
        for (let pi = 0; pi < count; pi++) {
          const frac = (pi + 0.5) / count;
          const s = this._samplePolylineAtFraction(br.piece, frac);
          if (!s) continue;
          const deckY = this._surfaceY(s.x, s.z, br.deckExtra) + br.profile(frac);
          const bottomY = this._groundBaseY(s.x, s.z) - 0.5;
          const topY = deckY - BRIDGE_FASCIA_H;
          if (topY - bottomY < 0.3) continue;
          const halfAlong = 0.8;
          const halfAcross = br.merged
            ? Math.max(0.8, Math.min(9, br.width * 0.42))
            : Math.max(0.5, Math.min(2.2, br.width * 0.32));
          const nx = -s.uz, nz = s.ux;
          const corner = (su, sn, y) => [
            s.x + s.ux * su * halfAlong + nx * sn * halfAcross,
            y,
            s.z + s.uz * su * halfAlong + nz * sn * halfAcross,
          ];
          this._addQuad(supportAcc,
            corner(-1, -1, bottomY), corner(1, -1, bottomY),
            corner(1, -1, topY), corner(-1, -1, topY), -nx, 0, -nz);
          this._addQuad(supportAcc,
            corner(-1, 1, bottomY), corner(1, 1, bottomY),
            corner(1, 1, topY), corner(-1, 1, topY), nx, 0, nz);
          this._addQuad(supportAcc,
            corner(-1, -1, bottomY), corner(-1, 1, bottomY),
            corner(-1, 1, topY), corner(-1, -1, topY), -s.ux, 0, -s.uz);
          this._addQuad(supportAcc,
            corner(1, -1, bottomY), corner(1, 1, bottomY),
            corner(1, 1, topY), corner(1, -1, topY), s.ux, 0, s.uz);
        }
      }
    }
  }

  _appendPolygon(acc, outer, holes, yExtra) {
    const flat = [];
    for (const p of outer) flat.push(p.x, p.z);
    const holeIdx = [];
    for (const h of holes) {
      holeIdx.push(flat.length / 2);
      for (const p of h) flat.push(p.x, p.z);
    }
    const tris = earcut(flat, holeIdx, 2);
    if (!tris.length) return;
    const base = acc.positions.length / 3;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], z = flat[i + 1];
      acc.positions.push(x, this._surfaceY(x, z, yExtra), z);
      acc.normals.push(0, 1, 0);
    }
    for (let i = 0; i < tris.length; i += 3) {
      const ia = base + tris[i], ib = base + tris[i + 1], ic = base + tris[i + 2];
      const ax = acc.positions[ia * 3], az = acc.positions[ia * 3 + 2];
      const bx = acc.positions[ib * 3], bz = acc.positions[ib * 3 + 2];
      const cx = acc.positions[ic * 3], cz = acc.positions[ic * 3 + 2];
      const cy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      if (cy < 0) acc.indices.push(ia, ic, ib);
      else acc.indices.push(ia, ib, ic);
    }
  }

  _appendRibbon(acc, pts, halfW, yExtra = 0, profile = null) {
    const totalLen = profile ? this._polylineLength(pts) : 0;
    let accLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const px = (-dz / len) * halfW, pz = (dx / len) * halfW;
      const steps = Math.max(1, Math.ceil(len / 10));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps, t1 = (s + 1) / steps;
        const ax = a.x + dx * t0, az = a.z + dz * t0;
        const bx = a.x + dx * t1, bz = a.z + dz * t1;
        const liftA = profile && totalLen > 0 ? profile((accLen + len * t0) / totalLen) : 0;
        const liftB = profile && totalLen > 0 ? profile((accLen + len * t1) / totalLen) : 0;
        // Высоты по углам ленты — дорога повторяет и продольный, и поперечный уклон.
        const yaL = this._surfaceY(ax + px, az + pz, yExtra) + liftA;
        const yaR = this._surfaceY(ax - px, az - pz, yExtra) + liftA;
        const ybL = this._surfaceY(bx + px, bz + pz, yExtra) + liftB;
        const ybR = this._surfaceY(bx - px, bz - pz, yExtra) + liftB;
        const base = acc.positions.length / 3;
        acc.positions.push(
          ax + px, yaL, az + pz,
          ax - px, yaR, az - pz,
          bx + px, ybL, bz + pz,
          bx - px, ybR, bz - pz
        );
        acc.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
        acc.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
      accLen += len;
    }
  }
}
