/**
 * Поиск по зданиям: имя + адрес (улица, номер дома), фильтр по категориям.
 */
import { buildingLabel, typeLabel } from '../data/buildingModel.js';

const SEARCH_TOKEN_MAP = {
  ул: 'улица', улиц: 'улица',
  пр: 'проспект', просп: 'проспект', пркт: 'проспект',
  пер: 'переулок', пл: 'площадь', наб: 'набережная',
  бул: 'бульвар', ш: 'шоссе',
  д: '', дом: '', кв: '', корп: '', корпус: '', стр: '', строение: '',
};

function rawSearchTokens(text) {
  let s = String(text || '').toLowerCase().replace(/ё/g, 'е');
  s = s.replace(/\bпр[\s.-]*(?:кт|т|осп)\b/g, 'проспект');
  s = s.replace(/\bб[\s.-]*р\b/g, 'бульвар');
  s = s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!s) return [];
  return s.split(/\s+/).filter(Boolean);
}

export function normalizeSearchText(value) {
  const out = [];
  for (const token of rawSearchTokens(value)) {
    const mapped = Object.prototype.hasOwnProperty.call(SEARCH_TOKEN_MAP, token)
      ? SEARCH_TOKEN_MAP[token] : token;
    if (mapped) out.push(mapped);
  }
  return out.join(' ');
}

export function searchTokens(query) {
  return normalizeSearchText(query).split(/\s+/).filter(Boolean);
}

export function filterRecords(records, query, category) {
  const tokens = searchTokens(query);
  return records.filter((r) => {
    if (category !== 'all' && r.category !== category) return false;
    if (tokens.length === 0) return true;
    const hay = normalizeSearchText(
      `${r.name || ''} ${r.address || ''} ${r.street || ''} ${r.houseNumber || ''}`
    );
    return tokens.every((t) => hay.includes(t));
  });
}

export class SearchFilter {
  constructor(allObjects, onChange, onSelect = null) {
    this.allObjects = allObjects;
    this.onChange = onChange;
    this.onSelect = onSelect;
    this.activeCategory = 'all';
    this.query = '';
    this.filtered = [];
    this.activeResult = -1;

    this.searchInput = document.getElementById('search-input');
    this.resultsEl = document.getElementById('search-results');
    this.rootEl = this.searchInput.closest('.search-box') || this.searchInput.parentElement;
    // Только чипы категорий: кнопка «Редактировать» тоже имеет класс filter-chip
    // (для стиля), но не является фильтром и не должна сбрасывать выбираемость.
    this.chips = document.querySelectorAll('#filter-chips .filter-chip');

    this._bindEvents();
    this._apply();
  }

  _bindEvents() {
    this.searchInput.addEventListener('input', (e) => {
      this.query = e.target.value;
      this.activeResult = -1;
      this._apply();
      this._renderResults(true);
    });

    this.searchInput.addEventListener('focus', () => {
      if (searchTokens(this.query).length) this._renderResults(true);
    });

    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this._hideResults();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = this._resultItems();
        if (!items.length) return;
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        this.activeResult = (this.activeResult + delta + items.length) % items.length;
        this._highlightResult();
        return;
      }
      if (e.key === 'Enter') {
        const items = this._resultItems();
        if (!items.length) return;
        e.preventDefault();
        const index = this.activeResult >= 0 && this.activeResult < items.length ? this.activeResult : 0;
        this._select(items[index].dataset.id);
      }
    });

    if (this.resultsEl) {
      this.resultsEl.addEventListener('mousedown', (e) => {
        // Не даём инпуту потерять фокус до выбора результата.
        e.preventDefault();
      });
      this.resultsEl.addEventListener('click', (e) => {
        const item = e.target.closest?.('[data-result-id]');
        if (item) this._select(item.dataset.resultId);
      });
    }

    document.addEventListener('pointerdown', (e) => {
      if (this.rootEl && !this.rootEl.contains(e.target)) this._hideResults();
    });

    this.chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        this.chips.forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.activeCategory = chip.dataset.cat;
        this.activeResult = -1;
        this._apply();
        if (document.activeElement === this.searchInput) this._renderResults(true);
      });
    });
  }

  _resultItems() {
    if (!this.resultsEl) return [];
    return Array.from(this.resultsEl.querySelectorAll('[data-result-id]'));
  }

  _select(id) {
    const record = this.filtered.find((r) => r.id === id)
      || this.allObjects.find((r) => r.id === id);
    if (!record) return;
    this._hideResults();
    this.searchInput.value = '';
    this.query = '';
    this.activeResult = -1;
    this._apply();
    if (this.onSelect) this.onSelect(record);
  }

  _hideResults() {
    if (!this.resultsEl) return;
    this.resultsEl.classList.remove('visible');
    this.resultsEl.innerHTML = '';
    this.activeResult = -1;
  }

  _renderResults(show) {
    if (!this.resultsEl) return;
    const hasQuery = searchTokens(this.query).length > 0;
    if (!hasQuery) {
      this._hideResults();
      return;
    }
    const items = this.filtered.slice(0, 12);
    this.resultsEl.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = 'Ничего не найдено';
      this.resultsEl.appendChild(empty);
    } else {
      items.forEach((record, index) => {
        const item = document.createElement('div');
        item.className = 'search-result';
        item.dataset.resultId = record.id;
        if (index === this.activeResult) item.classList.add('active');
        const title = document.createElement('div');
        title.className = 'search-result-title';
        title.textContent = record.address || record.name || buildingLabel(record);
        const meta = document.createElement('div');
        meta.className = 'search-result-meta';
        const parts = [];
        if (record.name && record.address && record.name !== record.address) parts.push(record.name);
        parts.push(`${typeLabel(record.type)}${record.floors ? ` · ${Math.round(record.floors)} эт.` : ''}`);
        meta.textContent = parts.join(' · ');
        item.appendChild(title);
        item.appendChild(meta);
        this.resultsEl.appendChild(item);
      });
    }
    if (show) this.resultsEl.classList.add('visible');
  }

  _highlightResult() {
    this._resultItems().forEach((el, i) => {
      el.classList.toggle('active', i === this.activeResult);
      if (i === this.activeResult) el.scrollIntoView?.({ block: 'nearest' });
    });
  }

  /**
   * Повторно применяет текущий фильтр (например, после добавления новых зданий).
   */
  refresh() {
    this._apply();
    if (searchTokens(this.query).length && this.resultsEl?.classList.contains('visible')) {
      this._renderResults(true);
    }
  }

  _apply() {
    this.filtered = filterRecords(this.allObjects, this.query, this.activeCategory);
    this.onChange(this.filtered);
  }
}
