/**
 * Автоматическое назначение материалов фасада и кровли (design D2).
 * Приоритет: ручное переопределение → распознанный по снимкам цвет кровли →
 * OSM-тег → правило типа → правило категории → материал по умолчанию.
 */
import { LANDMARK_MODELS } from './landmarks/models.js';

export function isLandmarkRecord(record) {
  return Boolean(record && LANDMARK_MODELS[record.id]);
}

function osmProperties(record) {
  return record?.feature?.properties || record?.properties || {};
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Правило может быть одним id или взвешенным списком id (повторы = вес).
 * Выбор из списка детерминирован по id здания, чтобы цвет не менялся между загрузками.
 */
function selectRuleMaterial(rule, record, channel, catalog) {
  if (!rule) return null;
  const ids = Array.isArray(rule) ? rule : [rule];
  const valid = ids.filter((id) => typeof id === 'string' && catalog.hasMaterial(id, channel));
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const idx = hashString(`${record.id ?? ''}:${channel}`) % valid.length;
  return valid[idx];
}

/**
 * Автоматический материал канала (без ручного переопределения).
 */
export function resolveAutoChannelMaterial(record, channel, catalog) {
  if (!record || isLandmarkRecord(record)) return null;
  const recognized = channel === 'facade'
    ? record.recognizedFacadeMaterial
    : record.recognizedRoofMaterial;
  if (recognized && catalog?.hasMaterial?.(recognized, channel)) {
    return recognized;
  }
  const rules = catalog?.getRules?.(channel);
  if (!rules) return null;

  const tagKey = channel === 'facade' ? 'building:material' : 'roof:material';
  const rawTag = osmProperties(record)[tagKey];
  const tag = typeof rawTag === 'string' ? rawTag.trim().toLowerCase() : '';
  if (tag) {
    const byTag = selectRuleMaterial(rules.osmMaterials?.[tag], record, channel, catalog);
    if (byTag) return byTag;
  }

  const type = record.type ? String(record.type).toLowerCase() : '';
  if (type) {
    const byType = selectRuleMaterial(rules.types?.[type], record, channel, catalog);
    if (byType) return byType;
  }

  const category = record.category ? String(record.category).toLowerCase() : '';
  if (category) {
    const byCategory = selectRuleMaterial(rules.categories?.[category], record, channel, catalog);
    if (byCategory) return byCategory;
  }

  return selectRuleMaterial(rules.default, record, channel, catalog);
}

/**
 * Определяет id материала для одного канала без изменения записи.
 */
export function resolveChannelMaterial(record, channel, catalog) {
  if (!record || isLandmarkRecord(record)) return null;
  const override = channel === 'facade' ? record.facadeOverride : record.roofOverride;
  if (override) return override;
  return resolveAutoChannelMaterial(record, channel, catalog);
}

/**
 * Заполняет/пересчитывает материалы записи. Ручные переопределения
 * сохраняются; лендмарки не получают массовых материалов.
 */
export function resolveBuildingMaterials(record, catalog) {
  if (!record) return record;
  if (!('facadeOverride' in record)) record.facadeOverride = null;
  if (!('roofOverride' in record)) record.roofOverride = null;
  if (isLandmarkRecord(record)) {
    record.facadeMaterial = null;
    record.roofMaterial = null;
    record.facadeOverride = null;
    record.roofOverride = null;
    return record;
  }
  record.facadeMaterial = resolveChannelMaterial(record, 'facade', catalog);
  record.roofMaterial = resolveChannelMaterial(record, 'roof', catalog);
  return record;
}

export function resolveAllBuildingMaterials(records, catalog) {
  for (const record of records) resolveBuildingMaterials(record, catalog);
  return records;
}
