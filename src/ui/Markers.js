/**
 * POI-маркеры из именованных зданий выгрузки (курируемые лендмарки + landmark-категория).
 * Парение — один общий тик вместо анимаций на каждый маркер.
 */
import { MeshBuilder, StandardMaterial, Color3, Vector3 } from '@babylonjs/core';

const COLORS = {
  landmark: '#ffcc00',
  transport: '#4a9eff',
  commercial: '#8a6cff',
  residential: '#6cff8a',
};

export class Markers {
  constructor(scene, poiRecords, parentNode) {
    this.scene = scene;
    this.poiRecords = poiRecords || [];
    this.parent = parentNode;
    this.markers = [];
    this._materials = {};
  }

  create() {
    this.poiRecords.forEach((record, index) => {
      const marker = MeshBuilder.CreateSphere(`marker_${index}`, { diameter: 8, segments: 8 }, this.scene);
      const baseY = (Number(record.baseElevation) || 0) + record.height + 14;
      marker.position = new Vector3(record.centroid.x, baseY, record.centroid.z);

      const cat = record.category;
      if (!this._materials[cat]) {
        const mat = new StandardMaterial(`markerMat_${cat}`, this.scene);
        mat.emissiveColor = Color3.FromHexString(COLORS[cat] || '#ffffff');
        mat.disableLighting = true;
        this._materials[cat] = mat;
      }
      marker.material = this._materials[cat];
      marker.isPickable = true;
      marker.parent = this.parent;
      marker.metadata = { poiMarker: true, record };

      this.markers.push({ mesh: marker, baseY, phase: index * 0.7 });
    });

    this.scene.onBeforeRenderObservable.add(() => {
      const t = performance.now() / 1000;
      for (const m of this.markers) {
        m.mesh.position.y = m.baseY + Math.sin(t * 1.5 + m.phase) * 2;
      }
    });
  }

  /**
   * Маркер следует за зданием, перемещённым в режиме редактирования.
   * Высота парения (baseY) не меняется.
   */
  updatePosition(record) {
    const entry = this.markers.find((m) => m.mesh.metadata.record.id === record.id);
    if (!entry) return;
    entry.mesh.position.x = record.centroid.x;
    entry.mesh.position.z = record.centroid.z;
    entry.baseY = (Number(record.baseElevation) || 0) + record.height + 14;
    entry.mesh.position.y = entry.baseY;
  }

  setVisible(filteredRecords) {
    const visibleIds = new Set(filteredRecords.map((r) => r.id));
    this.markers.forEach(({ mesh }) => {
      mesh.setEnabled(visibleIds.has(mesh.metadata.record.id));
    });
  }
}
