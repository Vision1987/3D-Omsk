/**
 * Генеративный слой деревьев: аллеи вдоль магистралей OSM, дворовое/квартальное
 * и фоновое озеленение. Детерминированный ГПСЧ, Thin Instances (ствол и крона
 * отдельными мешами на породу), запреты: футпринты зданий/вода, проезжая часть,
 * минимальная дистанция между стволами.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3,
  Matrix, Quaternion, Mesh,
} from '@babylonjs/core';

export const VEGETATION_DEFAULTS = {
  seed: 20261213,
  maxTrees: 14000,
  streetTarget: 5000,
  yardTarget: 7000,
  streetSpacing: 24,
  minSpacing: 4.8,
};

export const TREE_SPECIES = [
  { id: 'broadleaf', foliage: [0.20, 0.38, 0.16] },
  { id: 'poplar', foliage: [0.24, 0.42, 0.18] },
  { id: 'conifer', foliage: [0.12, 0.27, 0.15] },
];

const ROAD_CELL = 64;
const ROAD_PAD = 12;
const SPACING_CELL = 6;

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function segmentDistance(px, pz, seg) {
  const { ax, az, bx, bz } = seg;
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Пространственный индекс сегментов дорог: ближайшее расстояние и полуширина. */
export function buildRoadIndex(roadPaths = []) {
  const cells = new Map();
  const key = (cx, cz) => `${cx},${cz}`;
  for (const path of roadPaths) {
    const points = Array.isArray(path?.points) ? path.points : [];
    if (points.length < 2) continue;
    const halfW = Math.max(1, (Number(path.width) || 5) / 2);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      if (![a?.x, a?.z, b?.x, b?.z].every(Number.isFinite)) continue;
      const seg = { ax: a.x, az: a.z, bx: b.x, bz: b.z, halfW };
      const pad = halfW + ROAD_PAD;
      const x0 = Math.floor((Math.min(seg.ax, seg.bx) - pad) / ROAD_CELL);
      const x1 = Math.floor((Math.max(seg.ax, seg.bx) + pad) / ROAD_CELL);
      const z0 = Math.floor((Math.min(seg.az, seg.bz) - pad) / ROAD_CELL);
      const z1 = Math.floor((Math.max(seg.az, seg.bz) + pad) / ROAD_CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const k = key(cx, cz);
          let list = cells.get(k);
          if (!list) { list = []; cells.set(k, list); }
          list.push(seg);
        }
      }
    }
  }

  return {
    nearest(x, z) {
      const list = cells.get(key(Math.floor(x / ROAD_CELL), Math.floor(z / ROAD_CELL)));
      if (!list || !list.length) return { distance: Infinity, halfWidth: 0 };
      let best = Infinity;
      let halfW = 0;
      for (const seg of list) {
        const d = segmentDistance(x, z, seg);
        if (d < best) { best = d; halfW = seg.halfW; }
      }
      return { distance: best, halfWidth: halfW };
    },
    isOnRoad(x, z, clearance = 0) {
      const n = this.nearest(x, z);
      return Number.isFinite(n.distance) && n.distance <= n.halfWidth + clearance;
    },
  };
}

class SpacingGrid {
  constructor(cellSize = SPACING_CELL) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  _key(x, z) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  canPlace(x, z, minDistance) {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const min2 = minDistance * minDistance;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const p of list) {
          const ddx = p.x - x, ddz = p.z - z;
          if (ddx * ddx + ddz * ddz < min2) return false;
        }
      }
    }
    return true;
  }

  add(x, z) {
    const k = this._key(x, z);
    let list = this.cells.get(k);
    if (!list) { list = []; this.cells.set(k, list); }
    list.push({ x, z });
  }
}

function buildBroadleafGeometry(scene) {
  const trunk = MeshBuilder.CreateCylinder('tree_broadleaf_trunk_part', {
    height: 3.4, diameterTop: 0.22, diameterBottom: 0.42, tessellation: 5,
  }, scene);
  trunk.position.y = 1.7;

  const main = MeshBuilder.CreateSphere('tree_broadleaf_crown_main', { diameter: 3.8, segments: 2 }, scene);
  main.position.y = 4.5;
  const lobe = MeshBuilder.CreateSphere('tree_broadleaf_crown_lobe', { diameter: 2.6, segments: 1 }, scene);
  lobe.position.set(0.8, 4.0, 0.4);

  return {
    trunk: Mesh.MergeMeshes([trunk], true, true, undefined, false, false),
    crown: Mesh.MergeMeshes([main, lobe], true, true, undefined, false, false),
  };
}

function buildPoplarGeometry(scene) {
  const trunk = MeshBuilder.CreateCylinder('tree_poplar_trunk_part', {
    height: 5.0, diameterTop: 0.18, diameterBottom: 0.34, tessellation: 5,
  }, scene);
  trunk.position.y = 2.5;

  const crown = MeshBuilder.CreateSphere('tree_poplar_crown', { diameter: 2.2, segments: 2 }, scene);
  crown.scaling.set(0.78, 2.0, 0.78);
  crown.position.y = 6.3;
  const top = MeshBuilder.CreateSphere('tree_poplar_crown_top', { diameter: 1.4, segments: 1 }, scene);
  top.scaling.set(0.7, 1.5, 0.7);
  top.position.y = 8.4;

  return {
    trunk: Mesh.MergeMeshes([trunk], true, true, undefined, false, false),
    crown: Mesh.MergeMeshes([crown, top], true, true, undefined, false, false),
  };
}

function buildConiferGeometry(scene) {
  const trunk = MeshBuilder.CreateCylinder('tree_conifer_trunk_part', {
    height: 2.8, diameterTop: 0.18, diameterBottom: 0.34, tessellation: 5,
  }, scene);
  trunk.position.y = 1.4;

  const lower = MeshBuilder.CreateCylinder('tree_conifer_crown_lower', {
    height: 3.3, diameterTop: 0.05, diameterBottom: 2.8, tessellation: 6,
  }, scene);
  lower.position.y = 3.9;
  const upper = MeshBuilder.CreateCylinder('tree_conifer_crown_upper', {
    height: 2.7, diameterTop: 0.05, diameterBottom: 2.0, tessellation: 6,
  }, scene);
  upper.position.y = 5.9;

  return {
    trunk: Mesh.MergeMeshes([trunk], true, true, undefined, false, false),
    crown: Mesh.MergeMeshes([lower, upper], true, true, undefined, false, false),
  };
}

const GEOMETRY_BUILDERS = {
  broadleaf: buildBroadleafGeometry,
  poplar: buildPoplarGeometry,
  conifer: buildConiferGeometry,
};

export class Vegetation {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.positions = [];
    this.meshes = [];
    this.count = 0;
    this.triangleCount = 0;
    this.roadIndex = null;
  }

  /**
   * @param {import('./FootprintIndex.js').FootprintIndex} index здания + вода
   * @param {{minX:number,maxX:number,minZ:number,maxZ:number}} bounds
   * @param {object} [options]
   * @param {object|null} [options.terrainData]
   * @param {Array<{points: Array<{x:number,z:number}>, width:number}>} [options.roadPaths]
   * @param {Array<object>} [options.records] записи зданий (дворовое озеленение)
   * @param {number} [options.target] старый алиас maxTrees
   * @param {number} [options.maxTrees]
   * @param {number} [options.streetTarget]
   * @param {number} [options.yardTarget]
   * @param {number} [options.streetSpacing]
   * @param {number} [options.minSpacing]
   * @param {number} [options.seed]
   */
  populate(index, bounds, options = {}) {
    const {
      terrainData = null,
      roadPaths = [],
      records = [],
      seed = VEGETATION_DEFAULTS.seed,
    } = options;
    const maxTrees = Math.max(1, Math.floor(options.maxTrees ?? options.target ?? VEGETATION_DEFAULTS.maxTrees));
    const streetTarget = Math.max(0, Math.min(maxTrees, Math.floor(options.streetTarget ?? VEGETATION_DEFAULTS.streetTarget)));
    const yardTarget = Math.max(0, Math.min(maxTrees, Math.floor(options.yardTarget ?? VEGETATION_DEFAULTS.yardTarget)));
    const streetSpacing = Math.max(8, Number(options.streetSpacing) || VEGETATION_DEFAULTS.streetSpacing);
    const minSpacing = Math.max(1, Number(options.minSpacing) || VEGETATION_DEFAULTS.minSpacing);

    this.positions = [];
    this.meshes = [];
    this.count = 0;
    this.triangleCount = 0;

    const rand = mulberry32(seed);
    const spacingGrid = new SpacingGrid(SPACING_CELL);
    const roadIndex = buildRoadIndex(roadPaths);
    this.roadIndex = roadIndex;
    const matricesByVariant = new Map(TREE_SPECIES.map((s) => [s.id, { list: [], count: 0 }]));

    const inBounds = (x, z) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
    const elevationAt = (x, z) => {
      if (terrainData && typeof terrainData.getElevationAt === 'function') {
        const y = terrainData.getElevationAt(x, z);
        if (Number.isFinite(y)) return y;
      }
      return 0;
    };

    const chooseVariant = () => {
      if (this.positions.length < TREE_SPECIES.length) return TREE_SPECIES[this.positions.length].id;
      const r = rand();
      if (r < 0.50) return 'broadleaf';
      if (r < 0.76) return 'poplar';
      return 'conifer';
    };

    const placeAt = (x, z) => {
      if (this.positions.length >= maxTrees) return false;
      const variant = chooseVariant();
      const scale = 0.8 + rand() * 0.5;
      const rotation = rand() * Math.PI * 2;
      const y = elevationAt(x, z);
      const matrix = Matrix.Compose(
        new Vector3(scale, scale, scale),
        Quaternion.RotationAxis(Vector3.Up(), rotation),
        new Vector3(x, y, z)
      );
      const arr = matrix.toArray();
      const bucket = matricesByVariant.get(variant);
      for (let i = 0; i < 16; i++) bucket.list.push(arr[i]);
      bucket.count++;
      spacingGrid.add(x, z);
      this.positions.push({ x, z, y, variant, scale, rotation });
      return true;
    };

    const canPlace = (x, z, roadClearance) => {
      if (!inBounds(x, z)) return false;
      if (index && index.contains(x, z)) return false;
      if (roadIndex.isOnRoad(x, z, roadClearance)) return false;
      return spacingGrid.canPlace(x, z, minSpacing);
    };

    // 1. Уличные аллеи вдоль магистралей (детерминированный порядок путей).
    const sortedPaths = (Array.isArray(roadPaths) ? roadPaths : [])
      .filter((p) => Array.isArray(p?.points) && p.points.length >= 2)
      .slice()
      .sort((a, b) => (
        (a.points[0].x - b.points[0].x)
        || (a.points[0].z - b.points[0].z)
        || ((Number(a.width) || 0) - (Number(b.width) || 0))
      ));
    let streetPlaced = 0;
    for (const path of sortedPaths) {
      if (streetPlaced >= streetTarget || this.positions.length >= maxTrees) break;
      const points = path.points;
      const halfW = Math.max(1, (Number(path.width) || 5) / 2);
      let next = streetSpacing / 2;
      let acc = 0;
      for (let i = 0; i < points.length - 1; i++) {
        if (streetPlaced >= streetTarget || this.positions.length >= maxTrees) break;
        const a = points[i], b = points[i + 1];
        if (![a?.x, a?.z, b?.x, b?.z].every(Number.isFinite)) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.5) continue;
        const ux = dx / segLen, uz = dz / segLen;
        const nx = -uz, nz = ux;
        while (next <= acc + segLen && streetPlaced < streetTarget && this.positions.length < maxTrees) {
          const t = (next - acc) / segLen;
          const cx = a.x + dx * t, cz = a.z + dz * t;
          for (const side of [-1, 1]) {
            if (streetPlaced >= streetTarget || this.positions.length >= maxTrees) break;
            const offset = halfW + 2.8 + rand() * 1.7;
            const x = cx + nx * side * offset;
            const z = cz + nz * side * offset;
            if (!canPlace(x, z, 0.3)) continue;
            if (placeAt(x, z)) streetPlaced++;
          }
          next += streetSpacing * (0.88 + rand() * 0.24);
        }
        acc += segLen;
      }
    }

    // 2. Дворовое/квартальное озеленение вокруг массовых жилых записей.
    const residential = (Array.isArray(records) ? records : [])
      .filter((r) => {
        if (!r?.centroid || !Number.isFinite(r.centroid.x) || !Number.isFinite(r.centroid.z)) return false;
        const type = String(r.type || '').toLowerCase();
        const cat = String(r.category || '').toLowerCase();
        return cat === 'residential'
          || type === 'apartments' || type === 'residential' || type === 'dormitory';
      })
      .slice()
      .sort((a, b) => {
        const ia = String(a.id ?? ''), ib = String(b.id ?? '');
        return ia.localeCompare(ib) || (a.centroid.x - b.centroid.x) || (a.centroid.z - b.centroid.z);
      });
    let yardPlaced = 0;
    for (const record of residential) {
      if (yardPlaced >= yardTarget || this.positions.length >= maxTrees) break;
      const c = record.centroid;
      for (let k = 0; k < 2; k++) {
        if (yardPlaced >= yardTarget || this.positions.length >= maxTrees) break;
        const angle = rand() * Math.PI * 2;
        const radius = 10 + rand() * 30;
        const x = c.x + Math.cos(angle) * radius;
        const z = c.z + Math.sin(angle) * radius;
        if (!canPlace(x, z, 2.5)) continue;
        if (placeAt(x, z)) yardPlaced++;
      }
    }

    // 3. Фоновое озеленение (rejection sampling по границам города).
    const width = bounds.maxX - bounds.minX;
    const depth = bounds.maxZ - bounds.minZ;
    const maxAttempts = maxTrees * 10 + 200;
    let attempts = 0;
    while (this.positions.length < maxTrees && attempts < maxAttempts && width > 0 && depth > 0) {
      attempts++;
      const x = bounds.minX + rand() * width;
      const z = bounds.minZ + rand() * depth;
      if (!canPlace(x, z, 2.5)) continue;
      placeAt(x, z);
    }

    this._createMeshes(matricesByVariant);
    this.count = this.positions.length;
    return this.positions;
  }

  _createMeshes(matricesByVariant) {
    const scene = this.scene;
    let barkMat = null;
    let triangleCount = 0;

    for (const species of TREE_SPECIES) {
      const bucket = matricesByVariant.get(species.id);
      if (!bucket || bucket.count === 0) continue;
      const builder = GEOMETRY_BUILDERS[species.id];
      const geometry = builder(scene);
      if (!barkMat) {
        barkMat = new StandardMaterial('mat_tree_bark', scene);
        barkMat.diffuseColor = new Color3(0.23, 0.17, 0.12);
        barkMat.specularColor = new Color3(0.02, 0.02, 0.02);
      }
      const crownMat = new StandardMaterial(`mat_tree_${species.id}`, scene);
      crownMat.diffuseColor = new Color3(...species.foliage);
      crownMat.specularColor = new Color3(0.02, 0.05, 0.02);

      const matrices = new Float32Array(bucket.list);
      const parts = [
        { mesh: geometry.trunk, material: barkMat, suffix: 'trunk' },
        { mesh: geometry.crown, material: crownMat, suffix: 'crown' },
      ];
      for (const part of parts) {
        if (!part.mesh) continue;
        const mesh = part.mesh;
        mesh.name = `tree_${species.id}_${part.suffix}`;
        mesh.material = part.material;
        mesh.parent = this.parent;
        mesh.isPickable = false;
        mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
        mesh.freezeWorldMatrix();
        this.meshes.push(mesh);
        triangleCount += (mesh.getTotalIndices() / 3) * bucket.count;
      }
    }
    this.triangleCount = Math.round(triangleCount);
  }
}
