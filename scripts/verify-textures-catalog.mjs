/**
 * Headless-проверка каталога PBR-материалов (задачи 1.1–1.4).
 * Запуск: node scripts/verify-textures-catalog.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { NullEngine, Scene, PBRMaterial, Texture, Color3 } from '@babylonjs/core';
import {
  MaterialCatalog, validateManifest,
} from '../src/city/MaterialCatalog.js';

const manifestPath = new URL('../public/textures/manifest.json', import.meta.url);
const publicDir = new URL('../public/textures/', import.meta.url);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

// 1.1/1.2: манифест валиден, покрывает до 20 фасадов и 12 кровель
const validation = validateManifest(manifest);
assert.equal(validation.valid, true, `манифест валиден: ${validation.errors.join('; ')}`);
const facadeDefs = manifest.materials.filter((m) => m.channel === 'facade');
const roofDefs = manifest.materials.filter((m) => m.channel === 'roof');
assert.ok(facadeDefs.length >= 8 && facadeDefs.length <= 20, `фасадов 8–20 (${facadeDefs.length})`);
assert.equal(roofDefs.length, 12, `кровель 12 (${roofDefs.length})`);
for (const m of facadeDefs) {
  assert.ok(m.maps.albedo.includes('albedo_windows.jpg'), `${m.id}: оконная albedo-карта`);
}
assert.equal(new Set(manifest.materials.map((m) => m.id)).size, manifest.materials.length, 'id уникальны');

for (const m of manifest.materials) {
  assert.ok(m.label && m.source && m.license && m.sourceUrl, `${m.id}: метаданные`);
  assert.ok(m.tileWidth > 0 && m.tileHeight > 0, `${m.id}: размер плитки`);
  for (const [mapName, rel] of Object.entries(m.maps)) {
    assert.ok(existsSync(new URL(rel, publicDir)), `${m.id}: файл ${mapName} (${rel}) существует`);
  }
}
for (const channel of ['facade', 'roof']) {
  const defs = channel === 'facade' ? facadeDefs : roofDefs;
  const ids = new Set(defs.map((m) => m.id));
  const rules = manifest.rules[channel];
  const check = (value, where) => {
    const list = Array.isArray(value) ? value : [value];
    assert.ok(list.length > 0, `${channel}.${where}: непустой список материалов`);
    for (const id of list) assert.ok(ids.has(id), `${channel}.${where}: ${id} существует`);
  };
  check(rules.default, 'default');
  for (const [k, value] of Object.entries(rules.types)) check(value, `types.${k}`);
  for (const [k, value] of Object.entries(rules.categories)) check(value, `categories.${k}`);
  for (const [k, value] of Object.entries(rules.osmMaterials)) check(value, `osmMaterials.${k}`);
}
console.log(`манифест: ${facadeDefs.length} фасадов, ${roofDefs.length} кровель, все файлы и правила на месте`);

// 1.3: валидная загрузка каталога (без реального декодирования картинок)
const engine = new NullEngine();
const scene = new Scene(engine);
const made = [];
const stubCreateTexture = async (url) => {
  const tex = new Texture(null, scene, false, true);
  made.push(tex);
  return tex;
};

const catalog = await MaterialCatalog.load(scene, { manifest, createTexture: stubCreateTexture });
assert.equal(catalog.available, true, 'каталог доступен');
assert.equal(catalog.materials.size, manifest.materials.length, 'создан материал на каждую запись');
assert.equal(catalog.errors.length, 0, 'ошибок загрузки нет');
assert.equal(catalog.listMaterials('facade').length, facadeDefs.length);
assert.equal(catalog.listMaterials('roof').length, roofDefs.length);

for (const [id, entry] of catalog.materials) {
  assert.ok(entry.material instanceof PBRMaterial, `${id}: PBRMaterial`);
  assert.equal(entry.material.name, `mat_tex_${id}`);
  if (engine.getCaps().logarithmicDepth) {
    assert.equal(entry.material.useLogarithmicDepth, true, `${id}: logarithmic depth`);
  }
  assert.ok(entry.material.albedoTexture, `${id}: albedo texture`);
  assert.ok(entry.material.bumpTexture, `${id}: normal texture`);
  assert.equal(entry.mapsLoaded.albedo, true);
  assert.equal(entry.mapsLoaded.normal, true);
  if (entry.def.maps.roughness) {
    assert.ok(entry.material.microSurfaceTexture, `${id}: roughness texture`);
    assert.equal(entry.material.roughness, 1, `${id}: roughness масштабируется картой`);
  } else {
    assert.equal(entry.material.roughness, entry.def.roughness, `${id}: скалярный roughness`);
  }
  if (entry.def.maps.ao) assert.ok(entry.material.ambientTexture, `${id}: AO texture`);
  assert.equal(entry.material.metallic, entry.def.metallic, `${id}: metallic`);
}
assert.ok(made.every((t) => t.wrapU === Texture.WRAP_ADDRESSMODE && t.wrapV === Texture.WRAP_ADDRESSMODE), 'текстуры WRAP');
assert.ok(made.every((t) => t.anisotropicFilteringLevel >= 4), 'анизотропия >= 4');
const blueRoof = catalog.getEntry('roof_metal_blue');
assert.ok(blueRoof, 'материал roof_metal_blue загружен');
const tint = Color3.FromHexString(blueRoof.def.tint);
assert.ok(
  Math.abs(blueRoof.material.albedoColor.r - tint.r) < 1e-6
  && Math.abs(blueRoof.material.albedoColor.g - tint.g) < 1e-6
  && Math.abs(blueRoof.material.albedoColor.b - tint.b) < 1e-6,
  'tint материала применяется к albedoColor'
);
console.log('каталог: PBR-материалы, карты, WRAP, tint и fallback-параметры корректны');

// Отсутствующая карта: материал остаётся доступным, но без текстуры
const broken = JSON.parse(JSON.stringify(manifest));
const brokenMat = broken.materials.find((m) => m.channel === 'facade');
brokenMat.maps.albedo = 'missing/albedo.jpg';
const catalogBroken = await MaterialCatalog.load(scene, {
  manifest: broken,
  createTexture: async (url) => {
    if (url.includes('missing/')) throw new Error('404 missing');
    return stubCreateTexture(url);
  },
});
assert.equal(catalogBroken.available, true, 'каталог с отсутствующей картой всё ещё доступен');
const brokenEntry = catalogBroken.getEntry(brokenMat.id);
assert.ok(brokenEntry, 'материал с отсутствующей картой создан');
assert.equal(brokenEntry.mapsLoaded.albedo, false, 'albedo не загружен');
assert.equal(brokenEntry.material.albedoTexture, null, 'albedoTexture отсутствует');
assert.ok(catalogBroken.errors.length > 0, 'ошибка зафиксирована');
const nonWhite = brokenEntry.material.albedoColor;
assert.ok(!(nonWhite.r === 1 && nonWhite.g === 1 && nonWhite.b === 1), 'использован цветной fallback');
console.log('отсутствующая карта: fallback-материал создан, ошибка зафиксирована');

// Отсутствующий манифест: приложение продолжает работу с пустым каталогом
const catalogMissing = await MaterialCatalog.load(scene, {
  manifestUrl: '/missing/manifest.json',
  fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  createTexture: stubCreateTexture,
});
assert.equal(catalogMissing.available, false, 'без манифеста каталог недоступен');
assert.equal(catalogMissing.materials.size, 0, 'материалов нет');
assert.equal(catalogMissing.getMaterial('facade_brick'), null, 'getMaterial возвращает null');
assert.ok(catalogMissing.errors.length > 0, 'ошибка зафиксирована');

// Некорректный манифест: валидатор ловит ссылку на несуществующий материал
const invalid = JSON.parse(JSON.stringify(manifest));
invalid.rules.facade.default = 'no_such_material';
const invalidResult = validateManifest(invalid);
assert.equal(invalidResult.valid, false, 'некорректный манифест отклонён');
assert.ok(invalidResult.errors.some((e) => e.includes('no_such_material')), 'ошибка указывает id');
const catalogInvalid = await MaterialCatalog.load(scene, { manifest: invalid, createTexture: stubCreateTexture });
assert.equal(catalogInvalid.available, false, 'некорректный манифест включает fallback');
const badTint = JSON.parse(JSON.stringify(manifest));
badTint.materials.find((m) => m.id === 'roof_metal_blue').tint = 'blue';
const badTintResult = validateManifest(badTint);
assert.equal(badTintResult.valid, false, 'некорректный tint отклонён');
assert.ok(badTintResult.errors.some((e) => e.includes('tint')), 'ошибка указывает tint');
console.log('отсутствующий/некорректный манифест: безопасный fallback');

engine.dispose();
console.log('OK: каталог текстур прошёл headless-проверку');
