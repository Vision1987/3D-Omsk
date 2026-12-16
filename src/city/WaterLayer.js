/**
 * Водная поверхность из OSM (design D6): плоские полигоны natural=water/riverbank,
 * замена прямоугольной заглушки. LineString-ручьи в v1 не рендерятся.
 * Отсутствие файла = пустой слой (обрабатывается в CityBuilder).
 */
import {
  MeshBuilder, StandardMaterial, Color3, Mesh,
} from '@babylonjs/core';
import earcut from 'earcut';
import { clipRing } from './clip.js';

const WATER_Y = 0.3;

export class WaterLayer {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;
    this.meshes = [];
    this.polygons = []; // обрезанные полигоны для индекса коллизий зелени

    this.waterMat = new StandardMaterial('mat_water', this.scene);
    this.waterMat.diffuseColor = new Color3(0.1, 0.22, 0.35);
    this.waterMat.specularColor = new Color3(0.4, 0.5, 0.6);
    this.waterMat.specularPower = 64;
    // Непрозрачная: перекрывающиеся полигоны выгрузки не дают артефактов смешивания.
    this.waterMat.backFaceCulling = false;
    this.waterMat.freeze();
  }

  build(geojson, projection, win, terrainData = null) {
    const waterY = terrainData && Number.isFinite(terrainData.waterLevel)
      ? terrainData.waterLevel : WATER_Y;
    const parts = [];

    for (const f of geojson.features) {
      const t = f.geometry?.type;
      const polys =
        t === 'Polygon' ? [f.geometry.coordinates] :
        t === 'MultiPolygon' ? f.geometry.coordinates : null;
      if (!polys) continue;

      for (const rings of polys) {
        const toLocal = (ring) => ring.map(([lon, lat]) => {
          const { x, z } = projection.project(lon, lat);
          return { x, y: 0, z };
        });
        // Overpass отдаёт отношения целиком — режем по границам города.
        const outer = clipRing(toLocal(rings[0]), win);
        if (outer.length < 3) continue;
        const holes = rings.slice(1)
          .map((h) => clipRing(toLocal(h), win))
          .filter((h) => h.length >= 3);
        this.polygons.push({ outer, holes });
        const mesh = MeshBuilder.ExtrudePolygon('water_part', {
          shape: outer,
          holes,
          depth: 0.3,
        }, this.scene, earcut);
        mesh.position.y = waterY;
        parts.push(mesh);
      }
    }

    if (parts.length === 0) return;

    const merged = parts.length === 1
      ? parts[0]
      : Mesh.MergeMeshes(parts, true, true, undefined, false, false);
    merged.name = 'water_surface';
    merged.material = this.waterMat;
    merged.parent = this.parent;
    merged.isPickable = false;
    merged.freezeWorldMatrix();
    this.meshes.push(merged);
  }
}
