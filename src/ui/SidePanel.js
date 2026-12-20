/**
 * Боковая карточка здания. Работает с записями OSM-модели,
 * включая безымянные здания (подпись из типа и адреса).
 */
import { buildingLabel, typeLabel, CATEGORY_LABELS } from '../data/buildingModel.js';
import { resolveSeriesForRecord } from '../city/materialResolver.js';

/** Название серии дома для карточки (sidecar МинЖКХ, design:ref или «—»). */
export function houseSeriesLabel(record) {
  const side = record?.seriesSidecar;
  if (side && typeof side === 'object') {
    const mapped = String(side.mapperCanonical || '').trim();
    const family = String(side.family || '').trim();
    const raw = String(side.seriesRaw || '').trim();
    if (mapped) return mapped;
    if (family && /прочее|индивидуальн/i.test(family)) return 'индивидуальный проект';
    if (raw) return raw;
    if (family) return family;
  }
  const resolved = resolveSeriesForRecord(record);
  if (resolved && !resolved.isFallback) {
    return String(resolved.canonicalSeries || resolved.seriesRaw || '').trim();
  }
  return '';
}

export class SidePanel {
  constructor(layerManager, onFly) {
    this.layerManager = layerManager;
    this.onFly = onFly;
    this.panel = document.getElementById('side-panel');
    this.titleEl = document.getElementById('panel-title');
    this.typeEl = document.getElementById('panel-type');
    this.descEl = document.getElementById('panel-desc');
    this.metricsEl = document.getElementById('panel-metrics');

    this.currentRecord = null;

    document.getElementById('panel-close').addEventListener('click', () => this.hide());
    document.getElementById('panel-isolate').addEventListener('click', () => this._isolate());
    document.getElementById('panel-fly').addEventListener('click', () => {
      if (this.currentRecord && this.onFly) this.onFly(this.currentRecord);
    });
  }

  show(record) {
    if (!record) return;
    this.currentRecord = record;
    this.titleEl.textContent = buildingLabel(record);
    this.typeEl.textContent = `${CATEGORY_LABELS[record.category] || 'Объект'} · ${typeLabel(record.type)}`;
    this.descEl.textContent = record.description || 'Описание отсутствует.';

    this.metricsEl.innerHTML = '';
    const series = houseSeriesLabel(record);
    const metrics = [
      { label: 'Этажность', value: Math.round(record.floors) },
      { label: 'Высота', value: `${record.height.toFixed(1)} м` },
      { label: 'Площадь', value: `${Math.round(record.area)} м²` },
      { label: 'Серия', value: series || '—' },
      { label: 'Адрес', value: record.address || '—' },
    ];
    metrics.forEach((m) => {
      const div = document.createElement('div');
      div.className = 'metric';
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = m.label;
      const value = document.createElement('div');
      value.className = 'value';
      value.textContent = m.value;
      div.appendChild(label);
      div.appendChild(value);
      this.metricsEl.appendChild(div);
    });

    this.panel.classList.add('visible');
  }

  hide() {
    this.panel.classList.remove('visible');
    this.currentRecord = null;
  }

  _isolate() {
    if (!this.currentRecord) return;
    this.layerManager.isolateLayer(this.currentRecord.layer);
  }
}
