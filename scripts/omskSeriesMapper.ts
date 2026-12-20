export interface BuildingTags {
  'design:ref'?: string;
  'building:levels'?: string | number;
  'building:material'?: string;
  height?: string | number;
  start_date?: string;
  [key: string]: unknown;
}

export interface NormalizedSeriesResult {
  canonicalSeries: string;   // Каноническое имя серии (напр., "1-335-ОМ")
  textureSetId: string;      // ID папки/набора текстур для 3D-движка
  era: 'stalin' | 'khrushchev' | 'brezhnev' | 'late_soviet' | 'fallback';
  isFallback: boolean;
}

/** Высотные дома без точной серии (современные/индивидуальные проекты): 13+ этажей или 39+ м. */
export const HIGH_RISE_MIN_LEVELS = 13;
export const HIGH_RISE_MIN_HEIGHT_M = 39;

/**
 * Приводит сырую строку design:ref к единому виду:
 * - верхний регистр
 * - замена похожих латинских букв на кириллицу (A->А, K->К, M->М, O->О, P->Р, C->С, T->Т, X->Х)
 * - замена римских цифр в начале на арабские (I-464 -> 1-464, II-18 -> 2-18)
 * - унификация дефисов и пробелов
 */
export function cleanDesignRef(raw: string): string {
  let s = raw.trim().toUpperCase();

  // Унификация тире и пробелов
  s = s.replace(/[—–−_]/g, '-').replace(/\s+/g, '');

  // Замена латиницы на кириллицу
  const latToCyr: Record<string, string> = {
    A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н',
    K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х',
  };
  s = s.replace(/[ABCEHKMOPTX]/g, (ch) => latToCyr[ch] || ch);

  // Замена римских I и II в начале серии (I-335 -> 1-335, II-29 -> 2-29)
  s = s.replace(/^II-/, '2-').replace(/^I-/, '1-');

  return s;
}

export interface SeriesDictionaryEntry {
  canonical: string;
  textureSetId: string;
  era: NormalizedSeriesResult['era'];
  patterns: RegExp[];
}

/**
 * 30 характерных серий жилой застройки Омска -> каноническая серия + набор текстур
 */
export const OMSK_SERIES_DICTIONARY: SeriesDictionaryEntry[] = [
  // --- Сталинки и переходный период (1930–1950-е) ---
  { canonical: '1-204', textureSetId: 'stalin_brick_stucco_204', era: 'stalin', patterns: [/^1-204/] },
  { canonical: '1-207', textureSetId: 'stalin_brick_stucco_207', era: 'stalin', patterns: [/^1-207/] },
  { canonical: '1-211', textureSetId: 'stalin_brick_211', era: 'stalin', patterns: [/^1-211/] },
  { canonical: '1-228', textureSetId: 'stalin_brick_228', era: 'stalin', patterns: [/^1-228/] },
  { canonical: '1-405', textureSetId: 'stalin_brick_405', era: 'stalin', patterns: [/^1-405/] },
  { canonical: '1-410', textureSetId: 'stalin_brick_410', era: 'stalin', patterns: [/^1-410/] },
  { canonical: '1-418', textureSetId: 'stalin_brick_418', era: 'stalin', patterns: [/^1-418/] },
  { canonical: '1-439', textureSetId: 'khrush_brick_439', era: 'khrushchev', patterns: [/^1-439/] },

  // --- Хрущёвки: кирпичные и блочные ---
  { canonical: '1-447С', textureSetId: 'khrush_brick_447s', era: 'khrushchev', patterns: [/^1-447С/] },
  { canonical: '1-447', textureSetId: 'khrush_brick_447', era: 'khrushchev', patterns: [/^1-447/] },
  { canonical: '1-511', textureSetId: 'khrush_brick_511', era: 'khrushchev', patterns: [/^1-511/] },
  { canonical: '1-434', textureSetId: 'khrush_block_434', era: 'khrushchev', patterns: [/^1-434/] },
  { canonical: '1-510', textureSetId: 'khrush_block_510', era: 'khrushchev', patterns: [/^1-510/] },
  { canonical: 'II-29', textureSetId: 'khrush_brick_ii29', era: 'khrushchev', patterns: [/^2-29/] },

  // --- Хрущёвки: панельные (включая омские модификации) ---
  { canonical: '1-335-ОМ', textureSetId: 'khrush_panel_335_om', era: 'khrushchev', patterns: [/^1-335-?ОМ/] },
  { canonical: '1-335ПК', textureSetId: 'khrush_panel_335_pk', era: 'khrushchev', patterns: [/^1-335-?ПК/] },
  { canonical: '1-335', textureSetId: 'khrush_panel_335', era: 'khrushchev', patterns: [/^1-335/] },
  { canonical: '1-464А', textureSetId: 'khrush_panel_464a', era: 'khrushchev', patterns: [/^1-464-?А/] },
  // 1-464Д: текстура заменена на «Брежневку панельную» (fallback_panel_brezh),
  // шаблон и геометрия 1-464Д сохраняются.
  { canonical: '1-464Д', textureSetId: 'fallback_panel_brezh', era: 'brezhnev', patterns: [/^1-464-?Д/] },
  { canonical: '1-464', textureSetId: 'khrush_panel_464', era: 'khrushchev', patterns: [/^1-464/] },
  { canonical: '1-467', textureSetId: 'khrush_panel_467', era: 'khrushchev', patterns: [/^1-467/] },
  { canonical: '1-468', textureSetId: 'khrush_panel_468', era: 'khrushchev', patterns: [/^1-468/] },
  { canonical: '1-515', textureSetId: 'khrush_panel_515', era: 'khrushchev', patterns: [/^1-515/] },

  // --- Брежневки и позднесоветские серии (9–12+ этажей, омский ДСК) ---
  // 111-90 / ОКПС-90 и 111-97 / ОКПС-97: текстура заменена на «Брежневку панельную»
  // (база brezh_panel), геометрия и шаблоны серий при этом сохраняются.
  { canonical: '111-90 (ОКПС-90)', textureSetId: 'fallback_panel_brezh', era: 'brezhnev', patterns: [/^(111-)?90/, /^ОКПС-?90/] },
  { canonical: '111-97 (ОКПС-97)', textureSetId: 'fallback_panel_brezh', era: 'brezhnev', patterns: [/^(111-)?97/, /^ОКПС-?97/] },
  { canonical: '111-121', textureSetId: 'late_panel_121', era: 'late_soviet', patterns: [/^(111-)?121/] },
  { canonical: '111-83', textureSetId: 'late_panel_83', era: 'late_soviet', patterns: [/^(111-)?83/] },
  { canonical: '114-85', textureSetId: 'brezh_brick_85', era: 'brezhnev', patterns: [/^(114-)?85/] },
  { canonical: '114-86', textureSetId: 'brezh_brick_86', era: 'brezhnev', patterns: [/^(114-)?86/] },
  { canonical: 'II-18/12', textureSetId: 'brezh_block_ii18', era: 'brezhnev', patterns: [/^2-18\/12/] },
  { canonical: 'II-18/9', textureSetId: 'brezh_block_ii18', era: 'brezhnev', patterns: [/^2-18/] },
];

function fallbackLevels(tags: BuildingTags): number {
  const levels = Number(tags['building:levels']);
  if (Number.isFinite(levels) && levels > 0) return levels;
  const height = Number(tags.height);
  if (Number.isFinite(height) && height > 0) return Math.max(1, Math.round(height / 3));
  return 5;
}

/**
 * Основная функция маппинга тегов OSM-здания на текстурный атлас
 */
export function resolveOmskBuildingTexture(tags: BuildingTags): NormalizedSeriesResult {
  const rawRef = tags['design:ref'];

  if (rawRef && typeof rawRef === 'string') {
    // Если в теге указано несколько серий через точку с запятой (например, "1-335;1-335ПК"), берём первую
    const primaryRef = rawRef.split(';')[0];
    const cleaned = cleanDesignRef(primaryRef);

    for (const entry of OMSK_SERIES_DICTIONARY) {
      if (entry.patterns.some((rx) => rx.test(cleaned))) {
        return {
          canonicalSeries: entry.canonical,
          textureSetId: entry.textureSetId,
          era: entry.era,
          isFallback: false,
        };
      }
    }
  }

  // Фолбэк, если design:ref отсутствует или не совпал со словарём
  const levels = fallbackLevels(tags);
  const heightM = Number(tags.height);
  const material = String(tags['building:material'] || '').toLowerCase();
  const isBrick = material === 'brick' || material.includes('кирпич');
  // Высотные дома (13+ этажей или 39+ м) — отдельный современный fallback,
  // чтобы 13–18-этажные индивидуальные проекты не получали «Брежневку».
  const isHighRise = levels >= HIGH_RISE_MIN_LEVELS
    || (Number.isFinite(heightM) && heightM >= HIGH_RISE_MIN_HEIGHT_M);

  if (isBrick) {
    if (isHighRise) {
      return {
        canonicalSeries: 'GENERIC_BRICK_HIGHRISE',
        textureSetId: 'fallback_brick_highrise',
        era: 'fallback',
        isFallback: true,
      };
    }
    return {
      canonicalSeries: levels <= 5 ? 'GENERIC_BRICK_5' : 'GENERIC_BRICK_9',
      textureSetId: levels <= 5 ? 'fallback_brick_khrush' : 'fallback_brick_brezh',
      era: 'fallback',
      isFallback: true,
    };
  }

  if (isHighRise) {
    return {
      canonicalSeries: 'GENERIC_PANEL_HIGHRISE',
      textureSetId: 'fallback_panel_highrise',
      era: 'fallback',
      isFallback: true,
    };
  }

  return {
    canonicalSeries: levels <= 5 ? 'GENERIC_PANEL_5' : 'GENERIC_PANEL_9',
    textureSetId: levels <= 5 ? 'fallback_panel_khrush' : 'fallback_panel_brezh',
    era: 'fallback',
    isFallback: true,
  };
}
