/**
 * Панель атрибутов и инструментов режима редактирования.
 * Поля связаны с записью через MapEditorManager; высота и этажность
 * синхронизируются в обе стороны (1 этаж = 3 м).
 */
import { TYPE_LABELS, buildingLabel } from '../data/buildingModel.js';
import { resolveAutoChannelMaterial } from '../city/materialResolver.js';
import { downloadGeoJSON } from './geojsonExport.js';

export class EditPanel {
  constructor(manager) {
    this.manager = manager;
    this.toolbar = document.getElementById('edit-toolbar');
    this.panel = document.getElementById('edit-panel');
    this.statusEl = document.getElementById('edit-status');
    this.toolButtons = Array.from(this.toolbar.querySelectorAll('[data-tool]'));
    this.titleEl = document.getElementById('edit-title');
    this.hintEl = document.getElementById('edit-hint');
    this.idEl = document.getElementById('edit-id');
    this.buildingEl = document.getElementById('edit-building');
    this.facadeMaterialEl = document.getElementById('edit-facade-material');
    this.roofMaterialEl = document.getElementById('edit-roof-material');
    this.catalog = this.manager.catalog || null;
    this.heightEl = document.getElementById('edit-height');
    this.heightRangeEl = document.getElementById('edit-height-range');
    this.levelsEl = document.getElementById('edit-levels');
    this.nameEl = document.getElementById('edit-name');
    this.drawOptsEl = document.getElementById('draw-panel');
    this.drawBuildingEl = document.getElementById('draw-building');
    this.drawHeightEl = document.getElementById('draw-height');
    this.current = null;
    this._populateTypes();
    this._populateMaterials();
    this._bind();
    this.setMode(false);
  }

  _populateMaterials() {
    for (const [el, channel] of [
      [this.facadeMaterialEl, 'facade'],
      [this.roofMaterialEl, 'roof'],
    ]) {
      if (!el) continue;
      el.innerHTML = '';
      const auto = document.createElement('option');
      auto.value = '';
      auto.textContent = 'Авто';
      el.appendChild(auto);
      const list = this.catalog?.listMaterials?.(channel) || [];
      for (const def of list) {
        const opt = document.createElement('option');
        opt.value = def.id;
        opt.textContent = def.label || def.id;
        el.appendChild(opt);
      }
    }
  }

  _populateTypes() {
    for (const el of [this.buildingEl, this.drawBuildingEl]) {
      for (const [type, label] of Object.entries(TYPE_LABELS)) {
        const opt = document.createElement('option');
        opt.value = type;
        opt.textContent = label;
        el.appendChild(opt);
      }
    }
    this.drawBuildingEl.value = this.manager.drawOptions.building;
    this.drawHeightEl.value = String(this.manager.drawOptions.height);
  }

  _bind() {
    this.toolButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.manager.setTool(btn.dataset.tool)) this.setTool(btn.dataset.tool);
      });
    });
    document.getElementById('edit-exit').addEventListener('click', () => this.manager.exitEdit());
    document.getElementById('edit-export').addEventListener('click', () => this._export());
    document.getElementById('draw-finish').addEventListener('click', () => this.manager.drawFinish());
    document.getElementById('draw-cancel').addEventListener('click', () => this.manager.drawCancel());

    const onHeight = (value) => {
      if (!this.current) return;
      if (this.manager.applyHeight(this.current, value)) this._fillGeometryFields();
    };
    this.heightEl.addEventListener('change', () => onHeight(this.heightEl.value));
    this.heightRangeEl.addEventListener('input', () => onHeight(this.heightRangeEl.value));
    this.levelsEl.addEventListener('change', () => {
      if (!this.current) return;
      if (this.manager.applyLevels(this.current, this.levelsEl.value)) this._fillGeometryFields();
    });
    this.buildingEl.addEventListener('change', () => {
      if (!this.current) return;
      if (this.manager.applyType(this.current, this.buildingEl.value)) {
        this.titleEl.textContent = buildingLabel(this.current);
        this._fillMaterialFields();
      }
    });
    this.facadeMaterialEl?.addEventListener('change', () => {
      if (!this.current) return;
      if (this.manager.applyFacadeMaterial(this.current, this.facadeMaterialEl.value || null)) {
        this._fillMaterialFields();
      }
    });
    this.roofMaterialEl?.addEventListener('change', () => {
      if (!this.current) return;
      if (this.manager.applyRoofMaterial(this.current, this.roofMaterialEl.value || null)) {
        this._fillMaterialFields();
      }
    });
    this.nameEl.addEventListener('change', () => {
      if (!this.current) return;
      this.manager.applyName(this.current, this.nameEl.value);
      this.titleEl.textContent = buildingLabel(this.current);
    });
    this.drawBuildingEl.addEventListener('change', () => {
      this.manager.drawOptions.building = this.drawBuildingEl.value;
    });
    this.drawHeightEl.addEventListener('change', () => {
      this.manager.drawOptions.height = Number(this.drawHeightEl.value) || 6;
    });
  }

  _export() {
    try {
      const fc = this.manager.exportGeoJSON();
      downloadGeoJSON(fc);
      this.statusEl.textContent = `Экспортировано объектов: ${fc.features.length}`;
    } catch (err) {
      this.statusEl.textContent = err.message;
    }
  }

  setMode(editing) {
    this.toolbar.style.display = editing ? 'flex' : 'none';
    if (!editing) {
      this.panel.classList.remove('visible');
      this.drawOptsEl.style.display = 'none';
      this.current = null;
    }
    this.updateStatus();
  }

  setTool(tool) {
    this.toolButtons.forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    this.drawOptsEl.style.display = tool === 'draw' ? 'block' : 'none';
    this._updateDisabled();
  }

  show(record) {
    this.current = record;
    this.titleEl.textContent = buildingLabel(record);
    this.idEl.value = record.id;
    if (!Array.from(this.buildingEl.options).some((o) => o.value === record.type)) {
      const opt = document.createElement('option');
      opt.value = record.type;
      opt.textContent = record.type;
      this.buildingEl.appendChild(opt);
    }
    this.buildingEl.value = record.type;
    this.nameEl.value = record.name || '';
    this._fillGeometryFields();
    this._fillMaterialFields();
    this.hintEl.textContent = this.manager.isLandmark(record)
      ? 'Лендмарк: доступно только перемещение/поворот целиком.'
      : '';
    this.panel.classList.add('visible');
    this._updateDisabled();
  }

  hide() {
    this.panel.classList.remove('visible');
    this.current = null;
  }

  _fillGeometryFields() {
    if (!this.current) return;
    const h = this.current.height;
    this.heightEl.value = h.toFixed(1);
    this.heightRangeEl.value = String(Math.min(150, Math.max(1, h)));
    this.levelsEl.value = String(this.current.floors);
  }

  _fillMaterialFields() {
    if (!this.current) return;
    const record = this.current;
    for (const [el, channel, overrideKey] of [
      [this.facadeMaterialEl, 'facade', 'facadeOverride'],
      [this.roofMaterialEl, 'roof', 'roofOverride'],
    ]) {
      if (!el) continue;
      const autoId = resolveAutoChannelMaterial(record, channel, this.catalog);
      const autoDef = autoId ? this.catalog?.getDefinition?.(autoId) : null;
      if (el.options[0]) {
        el.options[0].textContent = autoDef ? `Авто — ${autoDef.label}` : 'Авто';
      }
      const override = record[overrideKey];
      if (override) {
        if (!Array.from(el.options).some((o) => o.value === override)) {
          const opt = document.createElement('option');
          opt.value = override;
          opt.textContent = this.catalog?.getDefinition?.(override)?.label || override;
          el.appendChild(opt);
        }
        el.value = override;
      } else {
        el.value = '';
      }
    }
  }

  _updateDisabled() {
    const landmark = this.manager.isLandmark(this.current);
    const noSelection = !this.current;
    this.heightEl.disabled = landmark || noSelection;
    this.heightRangeEl.disabled = landmark || noSelection;
    this.levelsEl.disabled = landmark || noSelection;
    this.buildingEl.disabled = noSelection;
    this.nameEl.disabled = noSelection;
    const noChannel = (channel) => !this.catalog || this.catalog.listMaterials(channel).length === 0;
    if (this.facadeMaterialEl) this.facadeMaterialEl.disabled = landmark || noSelection || noChannel('facade');
    if (this.roofMaterialEl) this.roofMaterialEl.disabled = landmark || noSelection || noChannel('roof');
    const vertexBtn = this.toolButtons.find((b) => b.dataset.tool === 'vertex');
    if (vertexBtn) vertexBtn.disabled = landmark;
  }

  updateStatus() {
    this.statusEl.textContent = `Изменено объектов: ${this.manager.dirty.size}`;
  }
}