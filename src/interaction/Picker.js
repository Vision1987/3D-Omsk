/**
 * Picking на слитых тайлах: faceId -> запись здания (design D3).
 * Подсветка — overlay-меш контура здания (HighlightLayer подсветил бы весь тайл).
 */
import { Color3, PointerEventTypes } from '@babylonjs/core';
import { CityBuilder } from '../city/CityBuilder.js';

const HOVER_COLOR = Color3.FromHexString('#4a9eff');
const SELECT_COLOR = Color3.FromHexString('#ffcc00');

export class Picker {
  constructor(scene, city, callbacks) {
    this.scene = scene;
    this.city = city;
    this.callbacks = callbacks;

    this.selectableIds = new Set(city.allObjects.map((r) => r.id));
    this.hovered = null;
    this.selected = null;
    this.hoverOverlay = null;
    this.selectionOverlay = null;
    this.overlaysEnabled = true;
  }

  /**
   * В режиме редактирования подсветкой владеет MapEditorManager.
   */
  setOverlaysEnabled(enabled) {
    this.overlaysEnabled = enabled;
    if (!enabled) {
      if (this.hoverOverlay) { this.hoverOverlay.dispose(); this.hoverOverlay = null; }
      if (this.selectionOverlay) { this.selectionOverlay.dispose(); this.selectionOverlay = null; }
    }
  }

  attach() {
    this.scene.onPointerObservable.add((pointerInfo) => {
      switch (pointerInfo.type) {
        case PointerEventTypes.POINTERMOVE:
          this._onMove();
          break;
        case PointerEventTypes.POINTERPICK:
          this._onPick();
          break;
      }
    });
  }

  static isSelectableMesh(mesh) {
    return mesh.isPickable && (
      mesh.metadata?.buildingTile || mesh.metadata?.poiMarker ||
      mesh.metadata?.landmark || mesh.metadata?.editable
    );
  }

  /**
   * Разрешает результат pick в запись здания (тестируемо без указателя).
   */
  resolvePick(pick) {
    if (!pick?.hit || !pick.pickedMesh) return null;

    const mesh = pick.pickedMesh;
    if (mesh.metadata?.poiMarker) return mesh.metadata.record;
    if (mesh.metadata?.landmark || mesh.metadata?.editable) {
      const record = mesh.metadata.record;
      return this.selectableIds.has(record.id) ? record : null;
    }

    const record = CityBuilder.resolveFace(mesh, pick.faceId);
    return this.selectableIds.has(record.id) ? record : null;
  }

  _pickRecord() {
    const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY, Picker.isSelectableMesh);
    return this.resolvePick(pick);
  }

  _onMove() {
    const record = this._pickRecord();
    if (record === this.hovered) return;

    if (this.hoverOverlay) {
      this.hoverOverlay.dispose();
      this.hoverOverlay = null;
    }
    this.hovered = record;
    if (this.overlaysEnabled && record && record !== this.selected) {
      this.hoverOverlay = this.city.factory.createOverlay(record, HOVER_COLOR, 0.35);
      this.hoverOverlay.parent = this.city.layers.buildings;
    }
    if (this.callbacks.onHover) this.callbacks.onHover(record);
  }

  _onPick() {
    const record = this._pickRecord();

    if (this.selectionOverlay) {
      this.selectionOverlay.dispose();
      this.selectionOverlay = null;
    }
    if (this.hoverOverlay) {
      this.hoverOverlay.dispose();
      this.hoverOverlay = null;
    }
    this.hovered = null;
    this.selected = record;

    if (record) {
      if (this.overlaysEnabled) {
        this.selectionOverlay = this.city.factory.createOverlay(record, SELECT_COLOR, 0.45);
        this.selectionOverlay.parent = this.city.layers.buildings;
      }
      if (this.callbacks.onClick) this.callbacks.onClick(record);
    } else if (this.callbacks.onDeselect) {
      this.callbacks.onDeselect();
    }
  }

  setSelectableObjects(records) {
    this.selectableIds = new Set(records.map((r) => r.id));
    if (this.hovered && !this.selectableIds.has(this.hovered.id)) {
      if (this.hoverOverlay) { this.hoverOverlay.dispose(); this.hoverOverlay = null; }
      this.hovered = null;
    }
    if (this.selected && !this.selectableIds.has(this.selected.id)) {
      if (this.selectionOverlay) { this.selectionOverlay.dispose(); this.selectionOverlay = null; }
      this.selected = null;
    }
  }

  dispose() {
    if (this.hoverOverlay) this.hoverOverlay.dispose();
    if (this.selectionOverlay) this.selectionOverlay.dispose();
    this.scene.onPointerObservable.clear();
  }
}
