/**
 * Поиск по зданиям: имя + адрес (улица, номер дома), фильтр по категориям.
 */
export function filterRecords(records, query, category) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return records.filter((r) => {
    if (category !== 'all' && r.category !== category) return false;
    if (tokens.length === 0) return true;
    const hay = `${r.name || ''} ${r.address || ''}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

export class SearchFilter {
  constructor(allObjects, onChange) {
    this.allObjects = allObjects;
    this.onChange = onChange;
    this.activeCategory = 'all';
    this.query = '';

    this.searchInput = document.getElementById('search-input');
    // Только чипы категорий: кнопка «Редактировать» тоже имеет класс filter-chip
    // (для стиля), но не является фильтром и не должна сбрасывать выбираемость.
    this.chips = document.querySelectorAll('#filter-chips .filter-chip');

    this._bindEvents();
    this._apply();
  }

  _bindEvents() {
    this.searchInput.addEventListener('input', (e) => {
      this.query = e.target.value;
      this._apply();
    });

    this.chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        this.chips.forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.activeCategory = chip.dataset.cat;
        this._apply();
      });
    });
  }

  /**
   * Повторно применяет текущий фильтр (например, после добавления новых зданий).
   */
  refresh() {
    this._apply();
  }

  _apply() {
    this.onChange(filterRecords(this.allObjects, this.query, this.activeCategory));
  }
}
