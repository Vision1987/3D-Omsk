/**
 * Headless-проверка UI панели материалов (задача 5.1) на минимальном DOM.
 * Запуск: node scripts/verify-edit-panel.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../src/city/MaterialCatalog.js';
import { resolveBuildingMaterials, resolveAutoChannelMaterial } from '../src/city/materialResolver.js';
import { categorize } from '../src/data/buildingModel.js';

class FakeClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach((n) => this.set.add(n)); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); }
  toggle(name, force) {
    if (force === undefined) { if (this.set.has(name)) this.set.delete(name); else this.set.add(name); }
    else if (force) this.set.add(name);
    else this.set.delete(name);
  }
  contains(name) { return this.set.has(name); }
}

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.classList = new FakeClassList();
    this.disabled = false;
    this._value = '';
    this._textContent = '';
    this._listeners = new Map();
  }
  appendChild(child) { this.children.push(child); return child; }
  get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get textContent() { return this._textContent; }
  set textContent(v) { this._textContent = String(v); }
  get innerHTML() { return this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { if (v === '') this.children = []; }
  get value() { return this._value; }
  set value(v) { this._value = String(v); }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatch(type) {
    for (const fn of this._listeners.get(type) || []) fn({ target: this });
  }
  querySelectorAll(selector) {
    const out = [];
    const wantTool = selector === '[data-tool]';
    const walk = (node) => {
      for (const child of node.children) {
        if (wantTool && child.dataset.tool) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

const ids = {};
const make = (tag, id = null) => {
  const el = new FakeElement(tag);
  if (id) ids[id] = el;
  return el;
};
globalThis.document = {
  getElementById: (id) => ids[id] || null,
  createElement: (tag) => new FakeElement(tag),
  addEventListener: () => {},
  removeEventListener: () => {},
};

const toolbar = make('div', 'edit-toolbar');
for (const tool of ['select', 'vertex', 'transform', 'draw']) {
  const btn = make('button');
  btn.dataset.tool = tool;
  toolbar.appendChild(btn);
}
for (const id of [
  'edit-panel', 'edit-status', 'edit-title', 'edit-hint', 'edit-id', 'edit-building',
  'edit-facade-material', 'edit-roof-material', 'edit-height', 'edit-height-range',
  'edit-levels', 'edit-name', 'draw-panel', 'draw-building', 'draw-height',
  'edit-exit', 'edit-export', 'draw-finish', 'draw-cancel',
]) make('div', id).tagName = id === 'edit-building' || id.startsWith('edit-facade') || id.startsWith('edit-roof')
  ? 'SELECT' : (id === 'edit-height' || id === 'edit-levels' || id === 'edit-name' || id === 'draw-height' ? 'INPUT' : 'DIV');
ids['edit-facade-material'].tagName = 'SELECT';
ids['edit-roof-material'].tagName = 'SELECT';
ids['edit-building'].tagName = 'SELECT';
ids['draw-building'].tagName = 'SELECT';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes('id="edit-facade-material"'), 'index.html содержит селектор фасада');
assert.ok(html.includes('id="edit-roof-material"'), 'index.html содержит селектор кровли');

const manifest = JSON.parse(readFileSync(new URL('../public/textures/manifest.json', import.meta.url), 'utf8'));
const engine = new NullEngine();
const scene = new Scene(engine);
const catalog = await MaterialCatalog.load(scene, {
  manifest,
  createTexture: async () => new Texture(null, scene, false, true),
});

const { EditPanel } = await import('../src/edit/EditPanel.js');
const calls = [];
let landmarkMode = false;
const manager = {
  catalog,
  drawOptions: { building: 'yes', height: 6 },
  dirty: new Set(),
  isLandmark: () => landmarkMode,
  setTool: () => true,
  exitEdit: () => {},
  drawFinish: () => {},
  drawCancel: () => {},
  exportGeoJSON: () => ({ type: 'FeatureCollection', features: [] }),
  applyHeight: () => true,
  applyLevels: () => true,
  applyName: () => true,
  applyType(rec, type) {
    calls.push(['type', type]);
    rec.type = type;
    rec.category = categorize(type, rec.name);
    resolveBuildingMaterials(rec, catalog);
    return true;
  },
  applyFacadeMaterial(rec, id) {
    calls.push(['facade', id]);
    if (id && !catalog.hasMaterial(id, 'facade')) return false;
    rec.facadeOverride = id;
    resolveBuildingMaterials(rec, catalog);
    manager.dirty.add(rec.id);
    return true;
  },
  applyRoofMaterial(rec, id) {
    calls.push(['roof', id]);
    if (id && !catalog.hasMaterial(id, 'roof')) return false;
    rec.roofOverride = id;
    resolveBuildingMaterials(rec, catalog);
    manager.dirty.add(rec.id);
    return true;
  },
};

const panel = new EditPanel(manager);
const facadeEl = ids['edit-facade-material'];
const roofEl = ids['edit-roof-material'];
assert.equal(facadeEl.options.length, 1 + catalog.listMaterials('facade').length, 'все фасады в селекторе');
assert.equal(roofEl.options.length, 1 + catalog.listMaterials('roof').length, 'все кровли в селекторе');

const rec = {
  id: 'test/panel/1', type: 'detached', category: 'residential', name: null,
  height: 6, floors: 2, feature: { properties: {} },
  facadeMaterial: null, roofMaterial: null, facadeOverride: null, roofOverride: null,
};
resolveBuildingMaterials(rec, catalog);
panel.show(rec);
assert.equal(facadeEl.disabled, false, 'селектор фасада доступен для обычного здания');
assert.equal(roofEl.disabled, false, 'селектор кровли доступен для обычного здания');
assert.equal(facadeEl.value, '', 'по умолчанию выбран «Авто»');
assert.equal(roofEl.value, '', 'по умолчанию выбран «Авто»');
assert.ok(facadeEl.options[0].textContent.includes('Штукатурка'), 'подсказка авто-фасада');
const expectedRoofLabel = catalog.getDefinition(resolveAutoChannelMaterial(rec, 'roof', catalog)).label;
assert.equal(roofEl.options[0].textContent, `Авто — ${expectedRoofLabel}`, 'подсказка авто-кровли');

facadeEl.value = 'facade_brick_dark';
facadeEl.dispatch('change');
assert.deepEqual(calls.at(-1), ['facade', 'facade_brick_dark']);
assert.equal(rec.facadeOverride, 'facade_brick_dark');
assert.equal(facadeEl.value, 'facade_brick_dark', 'селектор показывает выбранный фасад');

facadeEl.value = '';
facadeEl.dispatch('change');
assert.equal(rec.facadeOverride, null, 'возврат к «Авто» сбросил переопределение');
assert.equal(rec.facadeMaterial, 'facade_plaster', 'фасад вернулся к авто-материалу');
assert.equal(facadeEl.value, '');

roofEl.value = 'roof_metal';
roofEl.dispatch('change');
assert.equal(rec.roofOverride, 'roof_metal');
assert.equal(roofEl.value, 'roof_metal');

// Смена типа: авто-фасад обновился, ручная кровля сохранилась
ids['edit-building'].value = 'office';
ids['edit-building'].dispatch('change');
assert.equal(rec.type, 'office');
assert.equal(rec.facadeMaterial, 'facade_glass', 'авто-фасад обновился после смены типа');
assert.equal(rec.roofMaterial, 'roof_metal', 'ручная кровля сохранилась');
assert.ok(facadeEl.options[0].textContent.includes('Стеклянный'), 'подсказка авто-фасада обновилась');
assert.equal(roofEl.value, 'roof_metal', 'селектор кровли сохранил значение');

// Лендмарк: селекторы заблокированы
landmarkMode = true;
const landmark = { ...rec, id: 'test/panel/landmark', facadeOverride: null, roofOverride: null };
panel.show(landmark);
assert.equal(facadeEl.disabled, true, 'лендмарк: фасад заблокирован');
assert.equal(roofEl.disabled, true, 'лендмарк: кровля заблокирована');
panel.hide();
assert.equal(panel.current, null, 'панель скрыта');

engine.dispose();
console.log('OK: панель материалов прошла headless-проверку');
