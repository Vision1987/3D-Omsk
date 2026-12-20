/**
 * Нормализация сырой колонки «Серия» (plan_series) из выгрузок МинЖКХ / ГИС ЖКХ
 * к семействам серий Омска. Возвращает kind (series / non_series / missing),
 * series_raw, нормализованный код series, family и mapper_texture_set.
 *
 * Используется импортом ГИС ЖКХ в docs/omsk_mingkh_houses.csv и тестом матчера.
 */
import { resolveOmskBuildingTexture } from './omskSeriesMapper.ts';

const LATIN_TO_CYR = {
  A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х',
};

function fixLetters(s) {
  return String(s).replace(/[ABCEHKMOPTX]/g, (ch) => LATIN_TO_CYR[ch] || ch);
}

export function cleanSeriesCode(raw) {
  let s = String(raw || '').replace(/\u00a0/g, ' ').trim();
  s = s.replace(/^[\s.,;:«»"'-]+|[\s.,;:«»"']+$/g, '');
  s = s.replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim().toUpperCase();
  s = fixLetters(s);
  s = s.replace(/^ХРII-/, 'II-');
  s = s.replace(/^I-(\d)/, '1-$1');
  s = s.replace(/^1-1464-?Д/, '1-464-Д');
  s = s.replace(/^1447-?С/, '1-447С');
  s = s.replace(/^1-447-С/, '1-447С');
  s = s.replace(/^1-464-Д/, '1-464Д');
  if (/^0+(\d{2,3})$/.test(s)) s = String(Number(s));
  if (/^М-?90$/.test(s)) s = '90 (М)';
  if (/^М\s*\(90\)$/.test(s)) s = '90 (М)';
  s = s.replace(/^90\s*М$/, '90 М');
  s = s.replace(/^90[\s(]*М\)?$/, '90 (М)');
  return s;
}

const NO_DATA = /^(?:нет|нет данных|нет сведений|не присвоен[а-я]*|не присвоены|не присвоено|отсутств[а-я]*|отсутствуют сведения|не указан[а-я]*|не указаны|не определен[а-я]*|0|-+|н\/д|б\/н|-?б\/н|технический паспорт|.*паспорт.*|индивид[а-я]*|индивидуальн[а-я]*|индивидуальный проект|типовой|жилой|мкд|многоквартирный(?: дом)?|литер.*|.*сведени[а-я]*)$/i;

const STOP_WORDS = new Set([
  'кирпичный', 'кирпичные', 'кирпич', 'крпичный', 'панельный', 'панельные', 'панель',
  'панел', 'блочный', 'блочные', 'блоч', 'деревянный', 'деревянные', 'монолитный',
  'монолитные', 'смешанный', 'смешанные', 'гипсолитовые', 'шлакоблок', 'газобетон',
  'пенобетон', 'каркасно-засыпные', 'крупнопанельный', 'крупнопанельные',
  'крупнопанельных', 'ж/б', 'железобетонные', 'бетонные', 'иные', 'прочее', 'отсутствует',
  'б/н', 'индивидуальный', 'индивидуальная', 'проект', 'типовой', 'серия', 'серии',
  'серийный', 'тип', 'дом', 'жилой', 'многоквартирный', 'мкд', 'застройка',
  'позднесоветская', 'советская', 'постсоветская', 'современная', 'раннесоветская',
  'микрорайонная', 'пятиэтажная', 'пятиэтажка', 'среднеэтажная', 'малоэтажная',
  'многоэтажная', 'повышенной', 'этажности', 'переходного', 'типа', 'ленинградского',
  'спецпроект', 'многоквартирная', 'литер', 'буква', 'корпус', 'строение', 'нет',
  'данных', 'не', 'указано', 'тех', 'паспорте', 'технической', 'документации', 'и',
  'с', 'на', 'в', 'по', 'для', 'от', 'до', 'проекта',
]);

function splitParts(raw) {
  return raw.split(/;|,(?!\d)/).map((s) => s.trim()).filter(Boolean);
}

function extractRawCodeToken(part) {
  const tokens = part.split(/[\s,;]+/)
    .map((t) => t.replace(/^[«»"()]+|[«»"()]+$/g, '').replace(/[:.]+$/g, ''))
    .filter(Boolean);
  for (const tok of tokens) {
    if (!/\d/.test(tok)) continue;
    if (STOP_WORDS.has(tok.toLowerCase())) continue;
    if (/^(?:19|20)\d{2}$/.test(tok) && tokens.length > 1 && /^(?:ип|год|года)$/i.test(tokens[0])) continue;
    return tok;
  }
  return '';
}

const B = '(?<![А-Яа-яA-Za-z0-9.-])';
const E = '(?![А-Яа-яA-Za-z0-9-])';

const KNOWN_PATTERNS = [
  ['1-464d', new RegExp(B + '1[\\s-]*1464[\\s-]*д(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-464Д'],
  ['1-447s', new RegExp(B + '(?:1[\\s-]*)?447[\\s-]*с(?:[\\s-]*[0-9А-ЯA-Z./-]*)?', 'i'), '1-447С'],
  ['1-447', new RegExp(B + '(?:1[\\s-]*)?447(?:[\\s-]*[0-9А-ЯA-Z./-]*)?', 'i'), '1-447'],
  ['1-464', new RegExp(B + '(?:1[\\s-]*)?464(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-464'],
  ['1-335om', new RegExp(B + '1[\\s-]*335[\\s-]*ом(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-335-ОМ'],
  ['om335', new RegExp(B + 'ом[\\s-]*335(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-335-ОМ'],
  ['1-335pk', new RegExp(B + '1[\\s-]*335[\\s-]*пк(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-335ПК'],
  ['1-335', new RegExp(B + '1[\\s-]*335(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-335'],
  ['335', new RegExp(B + '335(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '335'],
  ['1-467', new RegExp(B + '(?:1[\\s-]*)?467(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-467'],
  ['1-300', new RegExp(B + '(?:1[\\s-]*)?300(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '1-300'],
  ['114', new RegExp(B + '114[\\s-]*8[56](?:[\\s-]*[0-9А-ЯA-Z./-]*)?', 'i'), ''],
  ['111-90', new RegExp(B + '111[\\s-]*90(?:[\\s-:]*(?:[0-9А-ЯA-Zа-я].*))?', 'i'), ''],
  ['111-97', new RegExp(B + '111[\\s-]*97(?:[\\s-:]*(?:[0-9А-ЯA-Zа-я].*))?', 'i'), ''],
  ['okps90', new RegExp(B + 'окпс[\\s-]*90', 'i'), 'ОКПС-90'],
  ['okps97', new RegExp(B + 'окпс[\\s-]*97', 'i'), 'ОКПС-97'],
  ['iii90', new RegExp(B + 'iii[\\s-]*90(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), 'III-90'],
  ['iii97', new RegExp(B + 'iii[\\s-]*97(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), 'III-97'],
  ['ser90', new RegExp(B + 'серия[\\s-]*90(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '90'],
  ['ser97', new RegExp(B + 'серия[\\s-]*97(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '97'],
  ['ser86', new RegExp(B + 'серия[\\s-]*86(?:[\\s-]*[0-9А-ЯA-Z.-]*)?', 'i'), '86'],
  ['ser90b', new RegExp(B + '90[\\s-]*(?:серия|серии)', 'i'), '90'],
  ['ser97b', new RegExp(B + '97[\\s-]*(?:серия|серии)', 'i'), '97'],
  ['090', new RegExp(B + '090' + E), '90'],
  ['097', new RegExp(B + '097' + E), '97'],
  ['086', new RegExp(B + '086' + E), '86'],
  ['m90', /^м[\s-]*90$/i, '90 (М)'],
  ['m90b', /^м\s*\(90\)$/i, '90 (М)'],
  ['90', new RegExp(B + '90(?:[\\s-]*(?:\\(М\\)|м))?(?:[\\s:/-]+[0-9А-ЯA-Zа-я][0-9А-ЯA-Zа-я./-]*)?' + E, 'i'), ''],
  ['97', new RegExp(B + '97(?:[\\s-]+[0-9А-ЯA-Z][0-9А-ЯA-Z./-]*)?' + E, 'i'), '97'],
  ['86', new RegExp(B + '86(?:[\\s-]+[0-9А-ЯA-Z][0-9А-ЯA-Z./-]*)?' + E, 'i'), '86'],
  ['ii', new RegExp(B + 'II[\\s-]*\\d+(?:[\\s/.-]*[0-9А-ЯA-Z./-]*)?', 'i'), ''],
  ['121', new RegExp(B + '(?:111[\\s-]*121|121\\d*)(?:[\\s-]*[0-9А-ЯA-Z./-]*)?', 'i'), ''],
];

function matchKnown(part) {
  let norm = fixLetters(part.replace(/\u00a0/g, ' ').replace(/\s+/g, ' '));
  norm = norm.replace(/^ХРII-/, 'II-').replace(/^I-(\d)/, '1-$1');
  for (const [name, re, def] of KNOWN_PATTERNS) {
    const mm = norm.match(re);
    if (!mm) continue;
    const rawMatch = mm[0].replace(/\u00a0/g, ' ').trim();
    let token = cleanSeriesCode(rawMatch);
    if (name === '1-464d' || name === '1-464') token = token.replace(/^1-464-Д/, '1-464Д').replace(/^464/, '1-464');
    if (name === '1-447s') token = token.replace(/^1-447-С/, '1-447С').replace(/^447С/, '1-447С');
    if (name === '1-447') token = token.replace(/^447/, '1-447');
    if (name === '1-467') token = token.replace(/^467/, '1-467');
    if (name === '1-300') token = token.replace(/^300/, '1-300');
    if (name === '1-335om') token = token.replace(/^1-335-ОМ/, '1-335-ОМ');
    if (name === 'om335') token = token.replace(/^ОМ[\s-]*335\s*-?\s*/, '1-335-ОМ-').replace(/-$/, '');
    if (name === '1-335pk') token = token.replace(/^1-335-ПК/, '1-335ПК');
    if (name === '114') token = token.replace(/^114-8([56])-?/, '114-8$1');
    if (['okps90', 'okps97', 'm90', 'm90b', '090', '097', '086', 'ser90', 'ser97', 'ser86'].includes(name)) {
      token = def;
    }
    if (name === '90' && /^90\s*\(М\)/i.test(token)) token = '90 (М)';
    return { rawMatch, token };
  }
  return null;
}

export function classifySeries(series, rawSource = '') {
  let s = cleanSeriesCode(series);
  if (/^ОМ[\s-]*335/i.test(s)) s = s.replace(/^ОМ[\s-]*335\s*-?\s*/i, '1-335-ОМ-').replace(/-$/, '');
  let family = '';
  let textureSet = '';
  const res = resolveOmskBuildingTexture({ 'design:ref': s });
  if (!res.isFallback) {
    textureSet = res.textureSetId;
    const c = res.canonicalSeries;
    const familyByCanonical = {
      '1-335-ОМ': '1-335-ОМ',
      '1-335ПК': '1-335ПК',
      '1-335': '1-335 / 1-335А (модификации)',
      '111-90 (ОКПС-90)': '111-90 (ОКПС-90 / Омск-90)',
      '111-97 (ОКПС-97)': '97 / 111-97',
      '1-447С': '1-447С',
      '1-464Д': '1-464Д',
      '1-447': '1-447',
      '1-464': '1-464',
      '1-467': '1-467',
      '111-121': '111-121',
      '114-86': '114-86',
      '114-85': '114-85',
      'II-29': 'II-29',
      'II-18/12': 'II-18/12',
      'II-18/9': 'II-18/9',
    };
    family = familyByCanonical[c] || c;
  } else {
    const u = s;
    if (/ОМ[\s-]*335|335[\s-]*ОМ/i.test(u)) {
      family = '1-335-ОМ'; textureSet = 'khrush_panel_335_om';
    } else if (/^114-8[56]/.test(u)) {
      family = u.startsWith('114-85') ? '114-85' : '114-86';
    } else if (/^86(?:$|[-\s])/.test(u)) {
      family = '86 (неоднозначно, не 114-86)';
    } else if (/^1-300/.test(u)) {
      family = '1-300';
    } else if (/^II-\d+/.test(u)) {
      family = `II-${u.match(/^II-(\d+)/)[1]}`;
    } else if (/^335/.test(u)) {
      family = '1-335 / 1-335А (модификации)'; textureSet = 'khrush_panel_335';
    } else if (/^1-335/.test(u)) {
      family = '1-335 / 1-335А (модификации)'; textureSet = 'khrush_panel_335';
    } else if (/^1-447С/.test(u)) {
      family = '1-447С'; textureSet = 'khrush_brick_447s';
    } else if (/^1-464Д/.test(u)) {
      family = '1-464Д'; textureSet = 'brezh_panel_464d';
    } else if (/^1-464/.test(u)) {
      family = '1-464'; textureSet = 'khrush_panel_464';
    } else if (/^1-447/.test(u)) {
      family = '1-447'; textureSet = 'khrush_brick_447';
    } else if (/^1-467/.test(u)) {
      family = '1-467'; textureSet = 'khrush_panel_467';
    } else {
      family = 'прочее / индивидуальный проект / неясный код';
    }
  }
  if (/^(?:90|111-90|III-90|ОКПС-90)/i.test(s)) family = '111-90 (ОКПС-90 / Омск-90)';
  if (/^(?:97|111-97|ОКПС-97|III-97)(?:$|[-\s])/i.test(s)) family = '97 / 111-97';
  if (/^86(?:$|[-\s])/.test(s)) family = '86 (неоднозначно, не 114-86)';
  return {
    kind: 'series',
    seriesRaw: rawSource,
    series: s,
    family,
    mapperTextureSet: textureSet,
  };
}

/** Разбирает сырую «серию» из справочника в поля строки omsk_mingkh_houses.csv. */
export function normalizeMingkhSeries(raw) {
  const orig = String(raw || '').replace(/\u00a0/g, ' ').trim();
  if (!orig) {
    return { kind: 'missing', seriesRaw: '', series: '', family: '', mapperTextureSet: '' };
  }
  if (!/\d/.test(orig) && !/окпс/i.test(orig)) {
    return { kind: 'non_series', seriesRaw: orig, series: '', family: '', mapperTextureSet: '' };
  }
  if (NO_DATA.test(orig)) {
    return { kind: 'non_series', seriesRaw: orig, series: '', family: '', mapperTextureSet: '' };
  }
  if (/^г\.?\s*Омск/i.test(orig)) {
    return {
      kind: 'series',
      seriesRaw: orig,
      series: `Г. ОМСК, ${cleanSeriesCode(orig.split(',').slice(2).join(','))}`,
      family: 'прочее / индивидуальный проект / неясный код',
      mapperTextureSet: '',
    };
  }
  for (const part of splitParts(orig)) {
    if (!/\d/.test(part) && !/окпс/i.test(part)) continue;
    const known = matchKnown(part);
    if (known) {
      return classifySeries(known.token, known.rawMatch);
    }
    const token = extractRawCodeToken(part);
    if (token) {
      return classifySeries(token, token);
    }
  }
  return { kind: 'non_series', seriesRaw: orig, series: '', family: '', mapperTextureSet: '' };
}
