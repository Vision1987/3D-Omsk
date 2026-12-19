/**
 * Оркестратор режима редактирования зданий (изменение map-edit-mode).
 * Записи модели — источник правды; меши всегда производны от записей.
 * Подключаемый к существующей сцене менеджер: выбор, вершины, трансформы,
 * рисование, высота/атрибуты, экспорт в GeoJSON.
 */
import { Color3, Vector3, Matrix, Plane, GizmoManager, MeshBuilder, StandardMaterial, PointerDragBehavior, PointerEventTypes } from '@babylonjs/core';
import { LANDMARK_MODELS } from '../city/landmarks/models.js';
import { recomputeGeometry, categorize, buildingDescription } from '../data/buildingModel.js';
import { resolveBuildingMaterials } from '../city/materialResolver.js';
import { computeFootprintTerrainProfile } from '../data/terrain/TerrainData.js';
import { signedArea, isSimpleRing } from './ringUtils.js';
import { exportBuildings } from './geojsonExport.js';

const SELECT_COLOR = Color3.FromHexString('#ffcc00');

/**
 * @typedef {object} EditorCallbacks
 * @property {(editing: boolean) => void} [onModeChange]
 * @property {(record: object|null) => void} [onSelect]
 * @property {() => void} [onDeselect]
 * @property {() => void} [onRecordsChanged]
 */

export class MapEditorManager {
  /**
   * @param {import('@babylonjs/core').Scene} scene
   * @param {object} city результат CityBuilder.build()
   * @param {object} cameraController
   * @param {object} [deps] { picker, markers, callbacks }
   */
  constructor(scene, city, cameraController, deps = {}) {
    this.scene = scene;
    this.city = city;
    this.cameraCtl = cameraController;
    this.canvas = cameraController.canvas;
    this.factory = city.factory;
    this.catalog = city.materialCatalog || null;
    this.picker = deps.picker || null;
    this.markers = deps.markers || null;
    /** @type {EditorCallbacks} */
    this.callbacks = deps.callbacks || {};

    /** @type {'view'|'edit'} */
    this.mode = 'view';
    /** @type {'select'|'vertex'|'transform'|'draw'} */
    this.tool = 'select';
    this.selected = null;
    /** @type {Set<string>} */
    this.dirty = new Set();
    /** @type {Map<string, import('@babylonjs/core').Mesh>} */
    this.standalone = new Map();
    this.selectionOverlay = null;
    this.vertexMarkers = [];
    this._vertexPointerObserver = null;
    this.gizmoManager = null;
    this._transformBaseline = null;
    this._drawPoints = [];
    this._drawPreview = [];
    this._drawCursor = null;
    this._drawObserver = null;
    this._keyHandler = null;
    this._nextNewId = -1;
    this.drawOptions = { building: 'yes', height: 6 };
  }

  isLandmark(record) {
    return Boolean(record && LANDMARK_MODELS[record.id]);
  }

  /**
   * Лендмарки: только трансформ целиком; вершины и высота недоступны.
   */
  isHeightEditable(record) {
    return !this.isLandmark(record);
  }

  enterEdit() {
    if (this.mode === 'edit') return;
    this.mode = 'edit';
    if (this.picker) this.picker.setOverlaysEnabled(false);
    this._keyHandler = (e) => {
      if (e.key === 'Escape') this.drawCancel();
    };
    this.canvas.addEventListener?.('keydown', this._keyHandler);
    if (this.callbacks.onModeChange) this.callbacks.onModeChange(true);
  }

  exitEdit() {
    if (this.mode === 'view') return;
    this._endDrawSession();
    this._disposeVertexMarkers();
    this._detachGizmos();
    this._disposeOverlay();
    this.selected = null;
    this.tool = 'select';
    this.mode = 'view';
    if (this.picker) this.picker.setOverlaysEnabled(true);
    if (this._keyHandler) {
      this.canvas.removeEventListener?.('keydown', this._keyHandler);
      this._keyHandler = null;
    }
    if (this.callbacks.onModeChange) this.callbacks.onModeChange(false);
  }

  /**
   * Переключает инструмент. Для лендмарка вершины недоступны.
   * @returns {boolean} принят ли инструмент
   */
  setTool(tool) {
    if (this.mode !== 'edit') return false;
    if (tool === 'vertex' && this.isLandmark(this.selected)) return false;
    this._disposeVertexMarkers();
    this._detachGizmos();
    this._endDrawSession();
    this.tool = tool;
    if (tool === 'draw') {
      this.selectRecord(null);
      this._beginDrawSession();
    } else if (tool === 'vertex' && this.selected) {
      this._beginVertexMarkers(this.selected);
    } else if (tool === 'transform' && this.selected) {
      this._attachGizmos(this.selected);
    }
    return true;
  }

  /**
   * Выделяет запись (или снимает выделение при null).
   */
  selectRecord(record) {
    if (this.mode !== 'edit') return;
    this._disposeVertexMarkers();
    this._detachGizmos();
    this.selected = record || null;
    this._refreshOverlay();
    if (record) {
      if (this.tool === 'vertex' && !this.isLandmark(record)) this._beginVertexMarkers(record);
      if (this.tool === 'transform') this._attachGizmos(record);
      if (this.callbacks.onSelect) this.callbacks.onSelect(record);
    } else if (this.callbacks.onDeselect) {
      this.callbacks.onDeselect();
    }
  }

  /**
   * Отдельный редактируемый меш записи (извлечение из тайла при первой правке).
   * Лендмарк уже отдельный — возвращается его детальная модель.
   */
  _applyTerrainElevation(record) {
    const terrain = this.city?.terrainData || this.city?.terrain?.data || null;
    if (!terrain) {
      record.baseElevation = 0;
      record.foundation = 0;
      return;
    }
    const profile = computeFootprintTerrainProfile(record, terrain);
    record.baseElevation = profile.base;
    record.foundation = profile.foundation;
  }

  _ensureStandalone(record) {
    const existing = this.standalone.get(record.id);
    if (existing && !existing.isDisposed()) return existing;
    const mesh = this.city.builder.detachRecord(record);
    if (mesh) this.standalone.set(record.id, mesh);
    return mesh;
  }

  /**
   * Перестраивает редактируемый меш из записи (dispose старого).
   * Лендмарки не перестраиваются: только трансформ целиком.
   */
  _rebuildStandalone(record) {
    if (this.isLandmark(record)) return this.standalone.get(record.id) || null;
    const old = this.standalone.get(record.id);
    const gizmoAttached = this.gizmoManager && old && this.gizmoManager.attachedMesh === old;
    if (old) old.dispose();
    this._applyTerrainElevation(record);
    const mesh = this.factory.createEditableMesh(record);
    mesh.parent = this.city.layers.buildings;
    this.standalone.set(record.id, mesh);
    if (gizmoAttached) {
      this.gizmoManager.attachToMesh(mesh);
      this._transformBaseline = { position: mesh.position.clone(), rotationY: mesh.rotation.y };
    }
    this._refreshOverlay();
    return mesh;
  }

  _refreshOverlay() {
    this._disposeOverlay();
    if (!this.selected) return;
    this.selectionOverlay = this.factory.createOverlay(this.selected, SELECT_COLOR, 0.45);
    this.selectionOverlay.parent = this.city.layers.buildings;
  }

  _disposeOverlay() {
    if (this.selectionOverlay) {
      this.selectionOverlay.dispose();
      this.selectionOverlay = null;
    }
  }

  /**
   * Точка на плоскости земли y=0 под курсором (аналитический raycast,
   * земля остаётся isPickable=false).
   */
  _groundPoint() {
    const ray = this.scene.createPickingRay(
      this.scene.pointerX, this.scene.pointerY, Matrix.Identity(), this.cameraCtl.camera
    );
    const dist = ray.intersectsPlane(new Plane(0, 1, 0, 0));
    if (dist == null || dist < 0) return null;
    return ray.origin.add(ray.direction.scale(dist));
  }

  _beginDrawSession() {
    this._drawObserver = this.scene.onPointerObservable.add((pi) => {
      if (this.tool !== 'draw' || this.mode !== 'edit') return;
      // POINTERTAP, не POINTERPICK: pick не попадает в меш, когда под курсором
      // пустая земля (ground.isPickable=false), а POINTERTAP срабатывает всегда.
      if (pi.type === PointerEventTypes.POINTERTAP) {
        const p = this._groundPoint();
        if (p) this.drawAddPoint(p.x, p.z);
      } else if (pi.type === PointerEventTypes.POINTERDOUBLETAP) {
        this.drawFinish();
      } else if (pi.type === PointerEventTypes.POINTERMOVE) {
        this._drawCursor = this._groundPoint();
        this._updateDrawPreview();
      }
    });
  }

  _endDrawSession() {
    this.drawCancel();
    if (this._drawObserver) {
      this.scene.onPointerObservable.remove(this._drawObserver);
      this._drawObserver = null;
    }
  }

  drawAddPoint(x, z) {
    if (this.tool !== 'draw') return;
    this._drawPoints.push(new Vector3(x, 0, z));
    this._updateDrawPreview();
  }

  _updateDrawPreview() {
    for (const m of this._drawPreview) m.dispose();
    this._drawPreview = [];
    if (this._drawPoints.length === 0) return;
    this._ensureVertexMat();
    const pts = [...this._drawPoints];
    if (this._drawCursor) pts.push(this._drawCursor);
    if (pts.length >= 2) {
      const lines = MeshBuilder.CreateLines('draw_preview', { points: pts }, this.scene);
      lines.color = Color3.FromHexString('#4a9eff');
      lines.isPickable = false;
      lines.parent = this.city.layers.buildings;
      this._drawPreview.push(lines);
    }
    for (const p of this._drawPoints) {
      const dot = MeshBuilder.CreateSphere('draw_dot', { diameter: 1.2, segments: 6 }, this.scene);
      dot.position.copyFrom(p);
      dot.material = this._vertexMat;
      dot.isPickable = false;
      dot.parent = this.city.layers.buildings;
      this._drawPreview.push(dot);
    }
  }

  /**
   * Завершает контур: ≥3 вершины, обход нормализуется к CCW в (x,z)
   * (как внешние кольца OSM — нормали стен наружу), запись с отрицательным
   * OSM id добавляется в модель и в экспорт.
   * @returns {object|false} новая запись или false
   */
  drawFinish() {
    if (this.tool !== 'draw') return false;
    // Двойной клик добавляет две одинаковые точки — схлопываем повторы.
    const pts = [];
    for (const p of this._drawPoints) {
      const prev = pts[pts.length - 1];
      if (!prev || prev.x !== p.x || prev.z !== p.z) pts.push(p);
    }
    if (pts.length < 3) return false;
    const ring = pts.map((v) => new Vector3(v.x, 0, v.z));
    if (signedArea(ring.map((v) => [v.x, v.z])) < 0) ring.reverse();
    const h = Number(this.drawOptions.height);
    const height = Number.isFinite(h) && h > 0 ? h : 6;
    const type = this.drawOptions.building || 'yes';
    const id = `way/${this._nextNewId--}`;
    const record = {
      id,
      osmId: id,
      feature: null,
      isNew: true,
      name: null,
      type,
      category: categorize(type, null),
      floors: Math.max(1, Math.round(height / 3)),
      height,
      polygons: [{ outer: ring, holes: [] }],
      centroid: Vector3.Zero(),
      area: 0,
      street: null,
      houseNumber: null,
      address: null,
      layer: 'buildings',
      facadeMaterial: null,
      roofMaterial: null,
      facadeOverride: null,
      roofOverride: null,
      recognizedRoofMaterial: null,
      recognizedRoofConfidence: 0,
      recognizedRoofColor: null,
      recognizedFacadeMaterial: null,
      recognizedFacadeConfidence: 0,
      recognizedFacadeBasis: null,
      seriesSidecar: null,
      baseElevation: 0,
      foundation: 0,
    };
    record.description = buildingDescription(record);
    recomputeGeometry(record);
    this._applyTerrainElevation(record);
    resolveBuildingMaterials(record, this.catalog);
    this.city.allObjects.push(record);
    const mesh = this.factory.createEditableMesh(record);
    mesh.parent = this.city.layers.buildings;
    this.standalone.set(id, mesh);
    this._markDirty(record);
    this.drawCancel();
    return record;
  }

  drawCancel() {
    for (const m of this._drawPreview) m.dispose();
    this._drawPreview = [];
    this._drawPoints = [];
    this._drawCursor = null;
  }

  _ensureVertexMat() {
    if (this._vertexMat) return;
    this._vertexMat = new StandardMaterial('mat_vertex_marker', this.scene);
    this._vertexMat.emissiveColor = Color3.FromHexString('#4a9eff');
    this._vertexMat.disableLighting = true;
    this._vertexMat.useLogarithmicDepth = true;
  }

  /**
   * Маркеры в углах основания: все кольца всех частей (внешние и дырки).
   * Замыкающая вершина-дубль (OSM: первая == последняя) пропускается.
   */
  _beginVertexMarkers(record) {
    if (this.isLandmark(record)) return;
    this._ensureStandalone(record);
    this._ensureVertexMat();
    record.polygons.forEach((p, pi) => {
      const rings = [{ ring: p.outer, kind: 'outer', hole: -1 }];
      p.holes.forEach((h, hi) => rings.push({ ring: h, kind: 'hole', hole: hi }));
      for (const { ring, kind, hole } of rings) {
        const closed = ring.length > 1 &&
          ring[0].x === ring[ring.length - 1].x && ring[0].z === ring[ring.length - 1].z;
        const count = closed ? ring.length - 1 : ring.length;
        for (let vi = 0; vi < count; vi++) {
          const v = ring[vi];
          const ref = { part: pi, kind, hole, index: vi };
          const marker = MeshBuilder.CreateSphere(
            `vtx_${record.id}_${pi}_${kind}_${hole}_${vi}`,
            { diameter: 2, segments: 6 }, this.scene
          );
          marker.position.set(v.x, 0.4, v.z);
          marker.material = this._vertexMat;
          marker.parent = this.city.layers.buildings;
          marker.metadata = { vertexMarker: true, ref };
          const drag = new PointerDragBehavior({ dragPlaneNormal: new Vector3(0, 1, 0) });
          // Старт/финиш — через observer менеджера: стандартный pick сцены
          // в позиции маркера попадает в стену здания, а не в маркер.
          drag.startAndReleaseDragOnPointerEvents = false;
          drag.dragDeltaRatio = 1; // маркер следует за указателем без сглаживания
          drag.onDragStartObservable.add(() => {
            this._vertexSnapshot = this._snapshotVertex(ring, ref);
            this._lockCamera();
          });
          // Точная точка на плоскости drag, а не позиция маркера (она догоняет в рендере).
          drag.onDragObservable.add((evt) => this.moveVertex(ref, evt.dragPlanePoint));
          drag.onDragEndObservable.add(() => {
            this._unlockCamera();
            this.endVertexEdit(ref);
          });
          marker.addBehavior(drag);
          this.vertexMarkers.push(marker);
        }
      }
    });
    this._vertexPointerObserver = this.scene.onPointerObservable.add((pi) => {
      if (this.tool !== 'vertex' || this.mode !== 'edit') return;
      if (pi.type === PointerEventTypes.POINTERDOWN) {
        const pick = this.scene.pick(
          this.scene.pointerX, this.scene.pointerY,
          (m) => m.metadata?.vertexMarker === true
        );
        if (pick?.hit && pick.pickedMesh) {
          const behavior = pick.pickedMesh.behaviors.find((b) => b.name === 'PointerDrag');
          if (behavior) {
            // Иначе первый же POINTERMOVE завершит drag (button !== _activeDragButton).
            behavior._activeDragButton = pi.event.button;
            behavior.startDrag(pi.event.pointerId, pick.ray, pick.pickedPoint);
          }
        }
      } else if (pi.type === PointerEventTypes.POINTERUP) {
        for (const marker of this.vertexMarkers) {
          const behavior = marker.behaviors.find((b) => b.name === 'PointerDrag');
          if (behavior?.dragging) behavior.releaseDrag();
        }
      }
    });
  }

  _ringByRef(record, ref) {
    const part = record.polygons[ref.part];
    return ref.kind === 'outer' ? part.outer : part.holes[ref.hole];
  }

  /**
   * Перемещает вершину кольца (x/z) и перестраивает экструзию в реальном времени.
   * Замкнутость кольца сохраняется: правка первой вершины дублируется в последнюю.
   */
  moveVertex(ref, position) {
    const record = this.selected;
    if (!record || this.isLandmark(record)) return;
    const ring = this._ringByRef(record, ref);
    const v = ring[ref.index];
    if (!this._vertexSnapshot) this._vertexSnapshot = this._snapshotVertex(ring, ref);
    v.x = position.x;
    v.z = position.z;
    if (this._vertexSnapshot.closed) {
      const last = ring.length - 1;
      if (ref.index === 0) { ring[last].x = v.x; ring[last].z = v.z; }
      else if (ref.index === last) { ring[0].x = v.x; ring[0].z = v.z; }
    }
    this._rebuildStandalone(record);
  }

  _snapshotVertex(ring, ref) {
    const v = ring[ref.index];
    const last = ring.length - 1;
    const closed = last > 0 && ring[0].x === ring[last].x && ring[0].z === ring[last].z;
    return { ref, prev: new Vector3(v.x, 0, v.z), closed };
  }

  /**
   * Завершает правку вершины: валидация кольца (площадь ≠ 0, без
   * самопересечений), откат при невалидной форме, пересчёт centroid/area.
   * @returns {boolean} принята ли правка
   */
  endVertexEdit(ref) {
    const record = this.selected;
    if (!record) return false;
    const ring = this._ringByRef(record, ref);
    const pts = ring.map((v) => [v.x, v.z]);
    const valid = Math.abs(signedArea(pts)) > 1e-6 && isSimpleRing(pts);
    if (!valid && this._vertexSnapshot) {
      const v = ring[ref.index];
      v.x = this._vertexSnapshot.prev.x;
      v.z = this._vertexSnapshot.prev.z;
      if (this._vertexSnapshot.closed) {
        const last = ring.length - 1;
        if (ref.index === 0) { ring[last].x = v.x; ring[last].z = v.z; }
        else if (ref.index === last) { ring[0].x = v.x; ring[0].z = v.z; }
      }
      this._rebuildStandalone(record);
      const marker = this.vertexMarkers.find((m) =>
        m.metadata.ref.part === ref.part && m.metadata.ref.kind === ref.kind &&
        m.metadata.ref.hole === ref.hole && m.metadata.ref.index === ref.index);
      if (marker) marker.position.set(v.x, 0.4, v.z);
    } else {
      recomputeGeometry(record);
      this._markDirty(record);
      this._refreshOverlay();
    }
    this._vertexSnapshot = null;
    return valid;
  }

  _disposeVertexMarkers() {
    for (const m of this.vertexMarkers) m.dispose();
    this.vertexMarkers = [];
    this._vertexSnapshot = null;
    if (this._vertexPointerObserver) {
      this.scene.onPointerObservable.remove(this._vertexPointerObserver);
      this._vertexPointerObserver = null;
    }
  }

  /**
   * Гизмо перемещения (только X/Z) и поворота (только Y) на меш записи.
   * Камера блокируется на время drag каждой оси.
   */
  _attachGizmos(record) {
    const mesh = this._ensureStandalone(record);
    if (!mesh) return;
    // Лендмарк-меши заморожены после сборки; для drag нужна живая матрица.
    if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
    if (!this.gizmoManager) {
      this.gizmoManager = new GizmoManager(this.scene);
      this.gizmoManager.positionGizmoEnabled = true;
      this.gizmoManager.rotationGizmoEnabled = true;
      const pg = this.gizmoManager.gizmos.positionGizmo;
      pg.yGizmo.isEnabled = false;
      pg.xPlaneGizmo.isEnabled = false;
      pg.yPlaneGizmo.isEnabled = false;
      pg.zPlaneGizmo.isEnabled = false;
      const rg = this.gizmoManager.gizmos.rotationGizmo;
      rg.xGizmo.isEnabled = false;
      rg.zGizmo.isEnabled = false;
      for (const axis of [pg.xGizmo, pg.zGizmo, rg.yGizmo]) {
        axis.dragBehavior.onDragStartObservable.add(() => this._lockCamera());
        axis.dragBehavior.onDragEndObservable.add(() => {
          this._unlockCamera();
          if (this.selected) this.syncTransform(this.selected);
        });
      }
    }
    this.gizmoManager.attachToMesh(mesh);
    this._transformBaseline = { position: mesh.position.clone(), rotationY: mesh.rotation.y };
  }

  _detachGizmos() {
    if (this.gizmoManager) {
      this.gizmoManager.attachToMesh(null);
    }
    this._transformBaseline = null;
  }

  _lockCamera() {
    this.cameraCtl.camera.detachControl();
  }

  _unlockCamera() {
    this.cameraCtl.camera.attachControl(this.canvas, true);
  }

  /**
   * Переносит трансформ меша (Δпозиции X/Z, Δповорота Y) в кольца записи.
   * Вызывается по завершении drag; поворот — вокруг центроида матрицей
   * RotationY, знак гарантированно совпадает с мешем.
   */
  syncTransform(record) {
    const mesh = this.standalone.get(record.id);
    const base = this._transformBaseline;
    if (!mesh || !base) return;
    const dx = mesh.position.x - base.position.x;
    const dz = mesh.position.z - base.position.z;
    const dAngle = mesh.rotation.y - base.rotationY;
    if (dx !== 0 || dz !== 0) {
      for (const p of record.polygons) {
        for (const ring of [p.outer, ...p.holes]) {
          for (const v of ring) { v.x += dx; v.z += dz; }
        }
      }
      record.centroid.x += dx;
      record.centroid.z += dz;
    }
    if (dAngle !== 0) {
      const rot = Matrix.RotationY(dAngle);
      const c = record.centroid;
      const rel = Vector3.Zero();
      const out = Vector3.Zero();
      for (const p of record.polygons) {
        for (const ring of [p.outer, ...p.holes]) {
          for (const v of ring) {
            rel.set(v.x - c.x, 0, v.z - c.z);
            Vector3.TransformCoordinatesToRef(rel, rot, out);
            v.x = c.x + out.x;
            v.z = c.z + out.z;
          }
        }
      }
    }
    this._applyTerrainElevation(record);
    mesh.position.y = record.baseElevation; // без отрыва от рельефа
    this._transformBaseline = { position: mesh.position.clone(), rotationY: mesh.rotation.y };
    this._markDirty(record);
    this._refreshOverlay();
    if (this.markers) this.markers.updatePosition(record);
  }

  /**
   * Высота задаётся точно (без джиттера); этажность = round(h/3).
   * Лендмаркам высота недоступна.
   */
  applyHeight(record, h) {
    if (!record || !this.isHeightEditable(record)) return false;
    const height = Number(h);
    if (!Number.isFinite(height) || height <= 0) return false;
    this._ensureStandalone(record);
    record.height = height;
    record.floors = Math.max(1, Math.round(height / 3));
    record.description = buildingDescription(record);
    this._rebuildStandalone(record);
    this._markDirty(record);
    return true;
  }

  applyLevels(record, levels) {
    if (!record || !this.isHeightEditable(record)) return false;
    const n = Math.round(Number(levels));
    if (!Number.isFinite(n) || n < 1) return false;
    return this.applyHeight(record, n * 3);
  }

  applyType(record, type) {
    if (!record || !type) return false;
    record.type = String(type);
    record.category = categorize(record.type, record.name);
    record.description = buildingDescription(record);
    if (!this.isLandmark(record)) {
      resolveBuildingMaterials(record, this.catalog);
      this._ensureStandalone(record);
      this._applyRecordMaterials(record);
    }
    this._markDirty(record);
    return true;
  }

  /**
   * Обновляет материалы стен и крыши у standalone-меша без перестройки геометрии.
   */
  _applyRecordMaterials(record) {
    const wall = this.standalone.get(record.id);
    if (!wall || this.isLandmark(record)) return;
    wall.material = this.factory.getFacadeMaterial(record);
    const roof = wall.metadata?.roofMesh
      || wall.getChildMeshes?.().find((m) => m.metadata?.part === 'roof');
    if (roof) roof.material = this.factory.getRoofMaterial(record);
  }

  _applyMaterial(record, channel, materialId) {
    if (!record || this.isLandmark(record)) return false;
    let id = materialId == null || materialId === '' || materialId === 'auto' ? null : String(materialId);
    if (id) {
      if (!this.catalog || !this.catalog.hasMaterial(id, channel)) return false;
    }
    const overrideKey = channel === 'facade' ? 'facadeOverride' : 'roofOverride';
    record[overrideKey] = id;
    resolveBuildingMaterials(record, this.catalog);
    this._ensureStandalone(record);
    this._applyRecordMaterials(record);
    this._markDirty(record);
    return true;
  }

  applyFacadeMaterial(record, materialId) {
    return this._applyMaterial(record, 'facade', materialId);
  }

  applyRoofMaterial(record, materialId) {
    return this._applyMaterial(record, 'roof', materialId);
  }

  applyName(record, name) {
    if (!record) return false;
    record.name = name ? String(name) : null;
    this._markDirty(record);
    if (this.selected === record && this.callbacks.onSelect) this.callbacks.onSelect(record);
    return true;
  }

  /**
   * Полный обновлённый FeatureCollection (бросает исключение при невалидной записи).
   */
  exportGeoJSON() {
    return exportBuildings(this.city.allObjects, this.city.projection, this.dirty, this.catalog);
  }

  _markDirty(record) {
    this.dirty.add(record.id);
    if (this.callbacks.onRecordsChanged) this.callbacks.onRecordsChanged();
  }

  dispose() {
    this.exitEdit();
    if (this.gizmoManager) {
      this.gizmoManager.dispose();
      this.gizmoManager = null;
    }
    if (this._vertexMat) {
      this._vertexMat.dispose();
      this._vertexMat = null;
    }
    for (const mesh of this.standalone.values()) {
      if (!this.isLandmark(mesh.metadata.record)) mesh.dispose();
    }
    this.standalone.clear();
  }
}