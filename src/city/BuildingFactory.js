/**
 * Фабрика зданий: экструзия реальных футпринтов OSM (design D3/D4).
 * MultiPolygon-здание — несколько частей, слитых в один меш.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3, Mesh,
} from '@babylonjs/core';
import earcut from 'earcut';

export class BuildingFactory {
  constructor(scene, parentNode) {
    this.scene = scene;
    this.parent = parentNode;

    this.materials = {
      residential: this._mat('mat_res', new Color3(0.55, 0.52, 0.48)),
      commercial: this._mat('mat_com', new Color3(0.35, 0.42, 0.52)),
      transport: this._mat('mat_tra', new Color3(0.45, 0.45, 0.45)),
      landmark: this._mat('mat_lmk', new Color3(0.65, 0.55, 0.40)),
      other: this._mat('mat_oth', new Color3(0.48, 0.47, 0.45)),
    };
  }

  _mat(name, color) {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = color;
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    m.freeze();
    return m;
  }

  /**
   * Меш здания из записи (все части MultiPolygon сливаются).
   * Экструзия Babylon идёт вниз от y=0, поэтому поднимаем на высоту.
   */
  createBuildingMesh(record) {
    const parts = record.polygons.map((p, i) => {
      const mesh = MeshBuilder.ExtrudePolygon(`b_${record.id}_${i}`, {
        shape: p.outer,
        holes: p.holes,
        depth: record.height,
      }, this.scene, earcut);
      mesh.position.y = record.height;
      return mesh;
    });

    let mesh;
    if (parts.length === 1) {
      mesh = parts[0];
      mesh.name = `b_${record.id}`;
    } else {
      mesh = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
      mesh.name = `b_${record.id}`;
    }
    mesh.material = this.materials[record.category] || this.materials.other;
    mesh.metadata = { record };
    return mesh;
  }

  /**
   * Редактируемый меш: геометрия относительно центроида, позиция = центроид.
   * Центрирование нужно, чтобы поворот гизмо вокруг Y шёл вокруг центра
   * здания, а не начала координат (центра города).
   */
  createEditableMesh(record) {
    const c = record.centroid;
    const shift = (v) => new Vector3(v.x - c.x, 0, v.z - c.z);
    const rel = {
      ...record,
      polygons: record.polygons.map((p) => ({
        outer: p.outer.map(shift),
        holes: p.holes.map((h) => h.map(shift)),
      })),
    };
    const mesh = this.createBuildingMesh(rel);
    mesh.position.set(c.x, record.height, c.z);
    mesh.metadata = { record, editable: true };
    return mesh;
  }

  /**
   * Подсветка здания (hover/selection): слегка расширенный контур, эмиссия.
   */
  createOverlay(record, color, alpha = 0.4) {
    const expand = 1.03;
    const c = record.centroid;
    const grow = (v) => new Vector3(c.x + (v.x - c.x) * expand, 0, c.z + (v.z - c.z) * expand);
    const parts = record.polygons.map((p, i) =>
      MeshBuilder.ExtrudePolygon(`overlay_${record.id}_${i}`, {
        shape: p.outer.map(grow),
        holes: p.holes.map((h) => h.map(grow)),
        depth: record.height + 0.5,
      }, this.scene, earcut)
    );

    let mesh;
    if (parts.length === 1) {
      mesh = parts[0];
    } else {
      mesh = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
    }
    mesh.position.y = record.height + 0.5;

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
