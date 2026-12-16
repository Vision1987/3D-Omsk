/**
 * Фабрика зданий: экструзия реальных футпринтов OSM (design D3/D4).
 * Геометрия генерируется раздельно: стены с метрическими UV и крыша
 * с планарными UV; материалы берутся из MaterialCatalog с цветным fallback.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, VertexData,
} from '@babylonjs/core';
import earcut from 'earcut';

function samePoint(a, b) {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.z - b.z) < 1e-9;
}

function openRing(ring) {
  const pts = [];
  for (let i = 0; i < ring.length; i++) {
    if (i > 0 && i === ring.length - 1 && samePoint(ring[i], ring[0])) continue;
    pts.push({ x: ring[i].x, z: ring[i].z });
  }
  return pts;
}

function signedAreaXZ(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

function ringWithWinding(ring, wantCCW) {
  const pts = openRing(ring);
  if (pts.length < 3) return [];
  const area = signedAreaXZ(pts);
  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) pts.reverse();
  return pts;
}

function pushVertex(target, x, y, z, nx, ny, nz, u, v) {
  target.positions.push(x, y, z);
  target.normals.push(nx, ny, nz);
  target.uvs.push(u, v);
  return target.positions.length / 3 - 1;
}

const PITCHED_TILE_ROOFS = new Set([
  'roof_tiles', 'roof_tiles_dark', 'roof_tiles_red', 'roof_tiles_terracotta', 'roof_tiles_brown',
]);
const PITCHED_METAL_ROOFS = new Set([
  'roof_metal', 'roof_metal_blue', 'roof_metal_green', 'roof_metal_dark_green',
]);
const LOWRISE_TYPES = new Set([
  'detached', 'house', 'yes', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut',
  'shed', 'barn', 'garage', 'garages', 'roof',
]);

function isPitchedRoofRecord(record) {
  const mat = record?.recognizedRoofMaterial;
  if (!mat) return false;
  const floors = Number(record.floors) || 1;
  const height = Number(record.height) || 6;
  if (PITCHED_TILE_ROOFS.has(mat)) return height <= 18 && floors <= 6;
  if (PITCHED_METAL_ROOFS.has(mat)) {
    return LOWRISE_TYPES.has(String(record.type || '').toLowerCase())
      && floors <= 3 && (Number(record.area) || 0) <= 500;
  }
  return false;
}

function createMeshFromData(name, scene, data, material) {
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = data.positions;
  vd.normals = data.normals;
  vd.uvs = data.uvs;
  vd.indices = data.indices;
  vd.applyToMesh(mesh);
  if (material) mesh.material = material;
  return mesh;
}

export class BuildingFactory {
  constructor(scene, parentNode, materialCatalog = null) {
    this.scene = scene;
    this.parent = parentNode;
    this.catalog = materialCatalog;

    this.materials = {
      residential: this._mat('mat_res', new Color3(0.55, 0.52, 0.48)),
      commercial: this._mat('mat_com', new Color3(0.35, 0.42, 0.52)),
      transport: this._mat('mat_tra', new Color3(0.45, 0.45, 0.45)),
      landmark: this._mat('mat_lmk', new Color3(0.65, 0.55, 0.40)),
      other: this._mat('mat_oth', new Color3(0.48, 0.47, 0.45)),
      roof: this._mat('mat_roof_fallback', new Color3(0.27, 0.27, 0.29)),
    };
  }

  _mat(name, color) {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = color;
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    m.useLogarithmicDepth = true;
    m.freeze();
    return m;
  }

  setCatalog(catalog) {
    this.catalog = catalog;
  }

  facadeMaterialKey(record) {
    const id = record?.facadeMaterial;
    if (id && this.catalog?.getMaterial(id)) return `tex:${id}`;
    return `fallback:${record?.category || 'other'}`;
  }

  roofMaterialKey(record) {
    const id = record?.roofMaterial;
    if (id && this.catalog?.getMaterial(id)) return `tex:${id}`;
    return `fallback:roof:${record?.category || 'other'}`;
  }

  materialForKey(key) {
    if (key?.startsWith('tex:')) {
      const m = this.catalog?.getMaterial(key.slice(4));
      if (m) return m;
    }
    if (key?.startsWith('fallback:roof:')) {
      return this.materials.roof || this.materials.other;
    }
    if (key?.startsWith('fallback:')) {
      const cat = key.split(':')[1];
      return this.materials[cat] || this.materials.other;
    }
    return this.materials.other;
  }

  getFacadeMaterial(record) {
    return this.materialForKey(this.facadeMaterialKey(record));
  }

  getRoofMaterial(record) {
    return this.materialForKey(this.roofMaterialKey(record));
  }

  tileOf(record, channel) {
    const def = this.catalog?.getDefinition?.(channel === 'facade' ? record?.facadeMaterial : record?.roofMaterial);
    const w = Number(def?.tileWidth) > 0 ? Number(def.tileWidth) : 3;
    const h = Number(def?.tileHeight) > 0 ? Number(def.tileHeight) : w;
    return { w, h };
  }

  /**
   * Геометрия стен: квады по всем рёбрам колец, нормали наружу/в двор,
   * u накапливается по периметру в метрах / tileWidth, v по высоте / tileHeight.
   */
  _buildWallData(record, centered = false, includeBase = true) {
    const height = Number(record.height) > 0 ? Number(record.height) : 6;
    const { w: tileW, h: tileH } = this.tileOf(record, 'facade');
    const cx = centered ? record.centroid.x : 0;
    const cz = centered ? record.centroid.z : 0;
    const baseY = includeBase ? (Number(record.baseElevation) || 0) : 0;
    const foundation = baseY > 0 ? 1.5 : 0;
    const bottomY = baseY - foundation;
    const topY = baseY + height;
    const data = { positions: [], normals: [], uvs: [], indices: [] };

    for (const part of record.polygons || []) {
      const rings = [
        ringWithWinding(part.outer, true),
        ...(part.holes || []).map((h) => ringWithWinding(h, false)),
      ];
      for (const ring of rings) {
        if (ring.length < 3) continue;
        let perimeter = 0;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const len = Math.hypot(dx, dz);
          if (len < 1e-9) continue;
          const nx = dz / len;
          const nz = -dx / len;
          const u0 = perimeter / tileW;
          const u1 = (perimeter + len) / tileW;
          const vTop = (topY - bottomY) / tileH;
          // Порядок вершин и индексов как у ExtrudePolygon: лицевая сторона наружу.
          const iA = pushVertex(data, a.x - cx, bottomY, a.z - cz, nx, 0, nz, u0, 0);
          const iB = pushVertex(data, b.x - cx, bottomY, b.z - cz, nx, 0, nz, u1, 0);
          const iC = pushVertex(data, b.x - cx, topY, b.z - cz, nx, 0, nz, u1, vTop);
          const iD = pushVertex(data, a.x - cx, topY, a.z - cz, nx, 0, nz, u0, vTop);
          data.indices.push(iD, iA, iC, iA, iB, iC);
          perimeter += len;
        }
      }
    }
    return data;
  }

  /** Вальмовая крыша для выпуклого 4-угольного футпринта. */
  _appendHipRoof(data, corners, height, tileW, tileH, cx, cz) {
    if (corners.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
      if (cross < -1e-6) return false;
    }
    const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
    const lens = [0, 1, 2, 3].map((i) => dist(corners[i], corners[(i + 1) % 4]));
    const k = lens.indexOf(Math.max(...lens));
    const q = [0, 1, 2, 3].map((i) => corners[(k + i) % 4]);
    const L1 = dist(q[0], q[1]), L2 = dist(q[2], q[3]);
    const W1 = dist(q[3], q[0]), W2 = dist(q[1], q[2]);
    const L = (L1 + L2) / 2, W = (W1 + W2) / 2;
    if (L < 2 || W < 1.5) return false;
    if (Math.abs(L1 - L2) / L > 0.35 || Math.abs(W1 - W2) / W > 0.35) return false;
    const roofH = Math.min(4.5, Math.max(1.0, 0.32 * W));
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
    let ridgeA, ridgeB;
    if (L <= W * 1.08) {
      const center = {
        x: q.reduce((s, p) => s + p.x, 0) / 4,
        z: q.reduce((s, p) => s + p.z, 0) / 4,
      };
      ridgeA = center; ridgeB = center;
    } else {
      const len = dist(q[0], q[1]) || 1;
      const dx = (q[1].x - q[0].x) / len, dz = (q[1].z - q[0].z) / len;
      const inset = Math.min(W / 2, L / 2);
      const c0 = mid(q[0], q[3]), c1 = mid(q[1], q[2]);
      ridgeA = { x: c0.x + dx * inset, z: c0.z + dz * inset };
      ridgeB = { x: c1.x - dx * inset, z: c1.z - dz * inset };
    }
    const at = (p, y) => ({ x: p.x - cx, y, z: p.z - cz });
    const e = q.map((p) => at(p, height));
    const rA = at(ridgeA, height + roofH);
    const rB = at(ridgeB, height + roofH);
    const faces = (L <= W * 1.08)
      ? [[e[0], e[1], rA], [e[1], e[2], rA], [e[2], e[3], rA], [e[3], e[0], rA]]
      : [[e[0], e[1], rB, rA], [e[2], e[3], rA, rB], [e[3], e[0], rA], [e[1], e[2], rB]];
    const avg = (list) => ({
      x: list.reduce((s, v) => s + v.x, 0) / list.length,
      y: list.reduce((s, v) => s + v.y, 0) / list.length,
      z: list.reduce((s, v) => s + v.z, 0) / list.length,
    });
    const addFace = (verts) => {
      let nx, ny, nz;
      for (let i = 1; i < verts.length - 1; i++) {
        const a = verts[0], b = verts[i], c = verts[i + 1];
        const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
        const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
        nx = vy * uz - vz * uy;
        ny = vz * ux - vx * uz;
        nz = vx * uy - vy * ux;
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-9) { nx /= len; ny /= len; nz /= len; break; }
      }
      if (!Number.isFinite(nx)) return;
      const minY = Math.min(...verts.map((v) => v.y));
      const eave = verts.filter((v) => Math.abs(v.y - minY) < 1e-6);
      const high = verts.filter((v) => Math.abs(v.y - minY) >= 1e-6);
      const baseA = eave[0] || verts[0];
      const baseB = eave[1] || verts[1] || verts[0];
      let ex = baseB.x - baseA.x, ez = baseB.z - baseA.z;
      const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
      const midEave = eave.length ? avg(eave) : baseA;
      const midHigh = high.length ? avg(high) : midEave;
      let sx = midHigh.x - midEave.x, sy = midHigh.y - midEave.y, sz = midHigh.z - midEave.z;
      const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      const base = data.positions.length / 3;
      for (const v of verts) {
        const u = ((v.x - baseA.x) * ex + (v.z - baseA.z) * ez) / tileW;
        const vv = ((v.x - midEave.x) * sx + (v.y - midEave.y) * sy + (v.z - midEave.z) * sz) / tileH;
        pushVertex(data, v.x, v.y, v.z, nx, ny, nz, u, vv);
      }
      for (let i = 1; i < verts.length - 1; i++) data.indices.push(base, base + i, base + i + 1);
    };
    faces.forEach(addFace);
    return true;
  }

  /**
   * Геометрия крыши: плоские части — триангуляция с дырками на y=height,
   * подходящие части с распознанной скатной кровлей — вальмовая крыша.
   */
  _buildRoofData(record, centered = false, includeBase = true) {
    const height = Number(record.height) > 0 ? Number(record.height) : 6;
    const { w: tileW, h: tileH } = this.tileOf(record, 'roof');
    const cx = centered ? record.centroid.x : 0;
    const cz = centered ? record.centroid.z : 0;
    const baseY = includeBase ? (Number(record.baseElevation) || 0) : 0;
    const eaveY = baseY + height;
    const data = { positions: [], normals: [], uvs: [], indices: [] };
    const pitched = isPitchedRoofRecord(record);

    for (const part of record.polygons || []) {
      const outer = ringWithWinding(part.outer, true);
      if (outer.length < 3) continue;
      const holes = (part.holes || []).map((h) => ringWithWinding(h, false)).filter((h) => h.length >= 3);
      if (pitched && outer.length === 4 && holes.length === 0
        && this._appendHipRoof(data, outer, eaveY, tileW, tileH, cx, cz)) {
        continue;
      }
      const flat = [];
      for (const p of outer) flat.push(p.x, p.z);
      const holeIndices = [];
      for (const hole of holes) {
        holeIndices.push(flat.length / 2);
        for (const p of hole) flat.push(p.x, p.z);
      }
      const tris = earcut(flat, holeIndices, 2);
      for (let t = 0; t < tris.length; t += 3) {
        let ia = tris[t], ib = tris[t + 1], ic = tris[t + 2];
        const ax = flat[ia * 2], az = flat[ia * 2 + 1];
        const bx = flat[ib * 2], bz = flat[ib * 2 + 1];
        const cross = (bx - ax) * (flat[ic * 2 + 1] - az) - (bz - az) * (flat[ic * 2] - ax);
        if (cross < 0) { const tmp = ib; ib = ic; ic = tmp; }
        const idx = [];
        for (const k of [ia, ib, ic]) {
          const x = flat[k * 2], z = flat[k * 2 + 1];
          idx.push(pushVertex(
            data, x - cx, eaveY, z - cz, 0, 1, 0, x / tileW, z / tileH
          ));
        }
        data.indices.push(idx[0], idx[1], idx[2]);
      }
    }
    return data;
  }

  createWallMesh(record, { centered = false, material = null, includeBase = true } = {}) {
    const mesh = createMeshFromData(
      `b_${record.id}_wall`, this.scene, this._buildWallData(record, centered, includeBase), material
    );
    mesh.material = material || this.getFacadeMaterial(record);
    mesh.metadata = { record, part: 'wall' };
    mesh.receiveShadows = true;
    return mesh;
  }

  createRoofMesh(record, { centered = false, material = null, includeBase = true } = {}) {
    const mesh = createMeshFromData(
      `b_${record.id}_roof`, this.scene, this._buildRoofData(record, centered, includeBase), material
    );
    mesh.material = material || this.getRoofMaterial(record);
    mesh.metadata = { record, part: 'roof' };
    mesh.receiveShadows = true;
    return mesh;
  }

  /**
   * Совместимый меш здания (стены + крыша) для проверок и разовых вызовов.
   * В тайлах используются раздельные createWallMesh/createRoofMesh.
   */
  createBuildingMesh(record) {
    const wall = this.createWallMesh(record);
    const roof = this.createRoofMesh(record);
    const merged = Mesh.MergeMeshes([wall, roof], true, true, undefined, false, false);
    if (!merged) {
      wall.metadata = { record };
      return wall;
    }
    merged.name = `b_${record.id}`;
    merged.material = this.getFacadeMaterial(record);
    merged.metadata = { record };
    merged.receiveShadows = true;
    return merged;
  }

  /**
   * Редактируемый меш: основной меш стен (геометрия относительно центроида,
   * позиция = центроид) с дочерним мешем крыши. Крыша наследует трансформ стен.
   */
  createEditableMesh(record) {
    const wall = this.createWallMesh(record, { centered: true, includeBase: false });
    const roof = this.createRoofMesh(record, { centered: true, includeBase: false });
    roof.parent = wall;
    wall.metadata = { record, editable: true, part: 'wall', roofMesh: roof };
    roof.metadata = { record, editable: true, part: 'roof' };
    wall.position.set(record.centroid.x, Number(record.baseElevation) || 0, record.centroid.z);
    return wall;
  }

  /**
   * Подсветка здания (hover/selection): слегка расширенный контур, эмиссия.
   */
  createOverlay(record, color, alpha = 0.4) {
    const expand = 1.03;
    const c = record.centroid;
    const baseElevation = Number(record.baseElevation) || 0;
    const foundation = baseElevation > 0 ? 1.5 : 0;
    const grow = (v) => new Vector3(c.x + (v.x - c.x) * expand, 0, c.z + (v.z - c.z) * expand);
    const parts = record.polygons.map((p, i) =>
      MeshBuilder.ExtrudePolygon(`overlay_${record.id}_${i}`, {
        shape: p.outer.map(grow),
        holes: p.holes.map((h) => h.map(grow)),
        depth: record.height + 0.5 + foundation,
      }, this.scene, earcut)
    );

    let mesh;
    if (parts.length === 1) {
      mesh = parts[0];
    } else {
      mesh = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
    }
    mesh.position.y = baseElevation + record.height + 0.5;

    const mat = new StandardMaterial(`overlayMat_${record.id}`, this.scene);
    mat.emissiveColor = color;
    mat.disableLighting = true;
    mat.alpha = alpha;
    mat.useLogarithmicDepth = true;
    mesh.material = mat;
    mesh.isPickable = false;
    return mesh;
  }
}
