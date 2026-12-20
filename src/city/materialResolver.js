/**
 * Автоматическое назначение материалов фасада и кровли (design D2).
 * Приоритет: ручное переопределение → распознанный по снимкам цвет кровли →
 * OSM-тег → правило типа → правило категории → материал по умолчанию.
 */
import { LANDMARK_MODELS } from './landmarks/models.js';
import { resolveOmskBuildingTexture } from '../../scripts/omskSeriesMapper.ts';
import { resolveSeriesTemplate } from './series/seriesTemplates.js';
import { classifyKhrushchevkaZones } from '../data/khrushchevkaZone.js';

export const SERIES_MATERIAL_PREFIX = 'series_';

/** Базовый цвет/штукатурка Ленинградской пл., 1 для хрущёвок правого берега. */
export const KHRUSH_BEIGE_TEXTURE_SET = 'khrush_stucco_beige';
/** Шаблон центральной хрущёвки (модель Ленинградской пл., 1 с витринами и вывесками). */
export const CENTRAL_KHRUSH_TEMPLATE_KEY = 'khrush_central_stalin';

export function isLandmarkRecord(record) {
  return Boolean(record && LANDMARK_MODELS[record.id]);
}

function isMassHousingRecord(record, props) {
  const type = String(record?.type || props.building || '').trim().toLowerCase();
  if (type === 'apartments' || type === 'residential' || type === 'dormitory') return true;
  if (type !== 'yes') return false;
  if (record?.category && record.category !== 'residential') return false;
  const levels = parseFloat(props['building:levels']) || Number(record?.floors) || 0;
  const area = Number(record?.area) || 0;
  return levels >= 4 || area >= 350;
}

function propsWithoutDesignRef(props) {
  const copy = { ...props };
  delete copy['design:ref'];
  return copy;
}

function eraFromTextureSet(textureSetId) {
  const id = String(textureSetId || '');
  if (id.startsWith('stalin_')) return 'stalin';
  if (id.startsWith('khrush_')) return 'khrushchev';
  if (id.startsWith('late_')) return 'late_soviet';
  if (id.startsWith('brezh_')) return 'brezhnev';
  return 'fallback';
}

/**
 * Серия Омска для записи.
 * Приоритет: OSM design:ref (если распознан) → sidecar МинЖКХ → fallback по этажности/материалу.
 * Возвращает null для нежилых/малоэтажных объектов и лендмарков.
 */
// Архитектурные исключения по референсным фото (здание сверено с фото).
const REFERENCE_OVERRIDES = {
  'way/31634306': {
    canonicalSeries: 'STALIN_STUCCO_5_SHOPS',
    textureSetId: 'stalin_stucco_shops',
    era: 'stalin',
    isFallback: false,
    family: null,
    templateKey: 'stalin_stucco_shops',
    source: 'reference',
    seriesRaw: '',
  },
};

// Группа высоток в границах участка Красный Путь, 101 к4 — 101 к1 — 105Б — 105 к4:
// фасад из белого/жёлтого кирпича, 2 нижних этажа — красный кирпич (референс).
const KP101_BRICK_IDS = [
  'way/377451734', 'way/377451731', 'way/523223110', 'way/523223104',
  'way/377451725', 'way/523223112', 'way/523223106',
  'way/377451726', 'way/377451729', 'way/377451732', 'way/377451728',
  'way/523223108', 'way/478014882', 'way/159965172',
];
const KP101_BRICK_OVERRIDE = {
  canonicalSeries: 'KP101_BRICK_HIGHRISE',
  textureSetId: 'kp_white_yellow_brick',
  lowerTextureSetId: 'kp_red_brick',
  lowerFloors: 2,
  era: 'post_soviet',
  isFallback: false,
  family: null,
  templateKey: 'kp101_brick',
  source: 'reference',
  seriesRaw: '',
};
for (const id of KP101_BRICK_IDS) REFERENCE_OVERRIDES[id] = { ...KP101_BRICK_OVERRIDE };

export function resolveSeriesForRecord(record) {
  if (!record || isLandmarkRecord(record) || record.untextured) return null;
  const props = osmProperties(record);
  if (!isMassHousingRecord(record, props)) return null;
  const base = resolveBaseSeriesForRecord(record, props);
  if (!base) return null;
  return applyKhrushchevkaZoneRule(record, base);
}

function isKhrushchevkaSeries(record, series) {
  const floors = Math.round(Number(record?.floors) || 0);
  if (floors < 4 || floors > 6) return false;
  const ts = String(series?.textureSetId || '');
  return ts.startsWith('khrush_') || ts === 'fallback_panel_khrush' || ts === 'fallback_brick_khrush';
}

/**
 * Исходный материал — красный кирпич по справочнику текстур
 * (база khrush_brick в SERIES_TEXTURE_LAYOUT: наборы khrush_brick_* и fallback_brick_khrush).
 */
export function isBrickKhrushchevkaTextureSet(textureSetId) {
  const ts = String(textureSetId || '');
  return ts === 'fallback_brick_khrush' || ts.startsWith('khrush_brick_');
}

/**
 * Правый берег: хрущёвки с исходной штукатуркой/панелью получают цвет
 * Ленинградской пл., 1, а стоящие у магистральных улиц — ещё и её модель (шаблон).
 * Здания, у которых по справочнику исходный материал — красный кирпич,
 * сохраняют кирпичную текстуру (им подменяется только шаблон у магистралей).
 * Левый берег не затрагивается.
 */
function applyKhrushchevkaZoneRule(record, series) {
  const zone = record?.khrushZone;
  if (!zone || !isKhrushchevkaSeries(record, series)) return series;
  const central = zone === 'right-bank-central';
  if (isBrickKhrushchevkaTextureSet(series.textureSetId)) {
    if (!central) return series;
    return {
      ...series,
      templateKey: CENTRAL_KHRUSH_TEMPLATE_KEY,
      zoneRule: 'right-bank-central',
    };
  }
  const baseTemplateKey = series.templateKey
    || resolveSeriesTemplate(record, series)?.template?.key
    || null;
  return {
    ...series,
    textureSetId: KHRUSH_BEIGE_TEXTURE_SET,
    era: 'khrushchev',
    templateKey: central ? CENTRAL_KHRUSH_TEMPLATE_KEY : (baseTemplateKey || undefined),
    zoneRule: central ? 'right-bank-central' : 'right-bank',
  };
}

function resolveBaseSeriesForRecord(record, props) {
  const override = REFERENCE_OVERRIDES[record.id];
  if (override) return { ...override };

  const rawRef = props['design:ref'];
  const refResolved = typeof rawRef === 'string' && rawRef.trim()
    ? resolveOmskBuildingTexture(props)
    : null;
  if (refResolved && !refResolved.isFallback) {
    return { ...refResolved, family: null, source: 'design:ref', seriesRaw: rawRef };
  }

  const side = record.seriesSidecar;
  if (side && typeof side === 'object' && (side.family || side.seriesRaw || side.textureSetId)) {
    const sideRef = side.mapperCanonical || side.seriesRaw;
    let mapped = null;
    if (sideRef) {
      const r = resolveOmskBuildingTexture({ 'design:ref': sideRef });
      if (!r.isFallback) mapped = r;
    }
    if (mapped) {
      const textureSetId = (side.textureSetId && typeof side.textureSetId === 'string')
        ? side.textureSetId : mapped.textureSetId;
      return {
        ...mapped,
        canonicalSeries: side.mapperCanonical || mapped.canonicalSeries,
        textureSetId,
        era: eraFromTextureSet(textureSetId),
        isFallback: false,
        family: side.family || null,
        source: 'mingkh',
        seriesRaw: side.seriesRaw || '',
      };
    }
    if (side.textureSetId && typeof side.textureSetId === 'string') {
      return {
        canonicalSeries: side.mapperCanonical || side.family || side.seriesRaw || 'MINGKH',
        textureSetId: side.textureSetId,
        era: eraFromTextureSet(side.textureSetId),
        isFallback: false,
        family: side.family || null,
        source: 'mingkh',
        seriesRaw: side.seriesRaw || '',
      };
    }
    // Неподдерживаемая семейная запись: шаблон уйдёт в fallback-архетип,
    // а текстура — в fallback по этажности/материалу.
    const fallback = resolveOmskBuildingTexture(propsWithoutDesignRef(props));
    return {
      ...fallback,
      family: side.family || null,
      source: 'mingkh-unsupported',
      seriesRaw: side.seriesRaw || '',
    };
  }

  return refResolved || resolveOmskBuildingTexture(props);
}

export function seriesMaterialId(textureSetId) {
  return `${SERIES_MATERIAL_PREFIX}${textureSetId}`;
}

export function resolveSeriesMaterialId(record) {
  const series = resolveSeriesForRecord(record);
  return series ? seriesMaterialId(series.textureSetId) : null;
}

function osmProperties(record) {
  return record?.feature?.properties || record?.properties || {};
}

function parseBuildYear(record, props) {
  const candidates = [
    props.start_date, props['building:year_built'], props['building:year'],
    props.year, props.construction_date, props.built,
    record?.start_date, record?.year, record?.seriesSidecar?.year,
  ];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === '') continue;
    const m = String(raw).match(/(?:18|19|20)\d{2}/);
    if (m) {
      const year = Number(m[0]);
      if (Number.isFinite(year)) return year;
    }
  }
  return null;
}

/**
 * Красный кирпич для типовых советских школ (3 этажа) и детских садов
 * (2 этажа), построенных до 1991 года. Если год в OSM не указан, считаем
 * здание типовым советским по этажности/типу (явный год >= 1991 исключает).
 */
export function isPre1991SocialBrick(record, props = null) {
  if (!record) return false;
  const type = String(record.type || '').trim().toLowerCase();
  const floors = Math.round(Number(record.floors) || 0);
  const matches = (type === 'school' && floors === 3)
    || (type === 'kindergarten' && floors === 2);
  if (!matches) return false;
  const p = props || osmProperties(record);
  const year = parseBuildYear(record, p);
  return year == null ? true : year < 1991;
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
  // Мелкие нежилые здания (10–300 м²) — серый примитив без текстур и окон.
  if (record.untextured) return null;

  // Серийные фасады Омска (точная серия или fallback) для массового жилья.
  if (channel === 'facade' && catalog?.hasMaterial) {
    const seriesId = resolveSeriesMaterialId(record);
    if (seriesId && catalog.hasMaterial(seriesId, 'facade')) {
      return seriesId;
    }
  }

  // Типовые советские школы (3 эт.) и детские сады (2 эт.) до 1991 года — красный кирпич,
  // важнее распознанного/OSM-материала, но уступает ручному переопределению.
  if (channel === 'facade' && catalog?.hasMaterial?.('facade_brick', 'facade')
      && isPre1991SocialBrick(record, osmProperties(record))) {
    return 'facade_brick';
  }

  // Серийная скатная кровля: материал задаётся шаблоном (напр. roof_tiles_dark),
  // но только когда серийные фасады активны (материалы серии зарегистрированы).
  if (channel === 'roof' && catalog?.hasMaterial) {
    const series = resolveSeriesForRecord(record);
    if (series && catalog.hasMaterial(seriesMaterialId(series.textureSetId), 'facade')) {
      const template = resolveSeriesTemplate(record, series)?.template;
      const roofMat = template?.roof?.materialId;
      if (roofMat && catalog.hasMaterial(roofMat, 'roof')) return roofMat;
    }
  }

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

export function resolveAllBuildingMaterials(records, catalog, context = null) {
  if (context?.water && context?.projection) {
    classifyKhrushchevkaZones(records, context);
  }
  for (const record of records) resolveBuildingMaterials(record, catalog);
  return records;
}
