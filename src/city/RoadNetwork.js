/**
 * Дорожная сеть из OSM (design D5): ленты по LineString магистралей,
 * ширина по классу highway, слияние в один меш на класс.
 * Отсутствие файла = пустой слой (обрабатывается в CityBuilder).
 */
import {
  StandardMaterial, Color3, Mesh, VertexData,
} from '@babylonjs/core';
import { clipPolyline } from './clip.js';

const WIDTHS = {
  motorway: 12, trunk: 10, primary: 8, secondary: 6, tertiary: 5,
  motorway_link: 4, trunk_link: 4, primary_link: 4, secondary_link: 4, tertiary_link: 4,
};
// Спека roads-water: только магистрали; service/footway/residential и пр. — позже.
const ALLOWED_CLASSES = new Set(Object.keys(WIDTHS));
const ROAD_Y = 0.25;

export class RoadNetwork {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.paths = []; // проецированные полилинии для размещения фонарей
    this.meshes = [];

    this.roadMat = new StandardMaterial('mat_road', this.scene);
    this.roadMat.diffuseColor = new Color3(0.12, 0.12, 0.13);
    this.roadMat.specularColor = new Color3(0.05, 0.05, 0.05);
    this.roadMat.backFaceCulling = false;
    this.roadMat.freeze();
  }

  build(geojson, projection, win, terrainData = null) {
    this.terrainData = terrainData;
    const byClass = new Map();
    // Лента шириной w выходит за центрлайн на w/2 — сдвигаем окно внутрь,
    // чтобы дороги целиком помещались в границах города.
    const inset = 6;
    const clipWin = {
      minX: win.minX + inset, maxX: win.maxX - inset,
      minZ: win.minZ + inset, maxZ: win.maxZ - inset,
    };

    for (const f of geojson.features) {
      if (f.geometry?.type !== 'LineString') continue;
      const cls = f.properties?.highway;
      if (!ALLOWED_CLASSES.has(cls)) continue;
      const width = WIDTHS[cls];
      const pts = f.geometry.coordinates.map(([lon, lat]) => projection.project(lon, lat));
      if (pts.length < 2) continue;

      // Overpass отдаёт ways целиком — режем по границам города.
      for (const piece of clipPolyline(pts, clipWin)) {
        if (piece.length < 2) continue;
        this.paths.push({ points: piece, width });

        let acc = byClass.get(cls);
        if (!acc) { acc = { positions: [], indices: [], normals: [] }; byClass.set(cls, acc); }
        this._appendRibbon(acc, piece, width / 2);
      }
    }

    for (const [cls, acc] of byClass) {
      if (acc.indices.length === 0) continue;
      const mesh = new Mesh(`roads_${cls}`, this.scene);
      const vd = new VertexData();
      vd.positions = acc.positions;
      vd.indices = acc.indices;
      vd.normals = acc.normals;
      vd.applyToMesh(mesh);
      mesh.material = this.roadMat;
      mesh.parent = this.parent;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.freezeWorldMatrix();
      this.meshes.push(mesh);
    }
  }

  _roadY(x, z) {
    if (!this.terrainData) return ROAD_Y;
    const terrain = this.terrainData.getElevationAt(x, z);
    const water = Number.isFinite(this.terrainData.waterLevel)
      ? this.terrainData.waterLevel : -Infinity;
    return Math.max(terrain, water) + ROAD_Y;
  }

  _appendRibbon(acc, pts, halfW) {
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
        // Высоты по углам ленты — дорога повторяет и продольный, и поперечный уклон.
        const yaL = this._roadY(ax + px, az + pz);
        const yaR = this._roadY(ax - px, az - pz);
        const ybL = this._roadY(bx + px, bz + pz);
        const ybR = this._roadY(bx - px, bz - pz);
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
    }
  }
}
