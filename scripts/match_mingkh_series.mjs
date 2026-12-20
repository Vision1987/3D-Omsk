/**
 * Офлайн-сопоставление домов МинЖКХ (docs/omsk_mingkh_houses.csv) с массовыми
 * МКД OSM (public/data/omsk_buildings.geojson) и генерация sidecar точных серий
 * public/data/omsk_series.json.
 *
 * Запуск: node scripts/match_mingkh_series.mjs
 * Детерминирован: не использует время/случайность, ключи buildings отсортированы.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { resolveOmskBuildingTexture } from './omskSeriesMapper.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MINGKH_CSV = resolve(ROOT, 'docs/omsk_mingkh_houses.csv');
const BUILDINGS_GEOJSON = resolve(ROOT, 'public/data/omsk_buildings.geojson');
const OUT_SIDECAR = resolve(ROOT, 'public/data/omsk_series.json');

const STREET_TYPE_ALIASES = new Map([
  ['ул', 'ul'], ['улица', 'ul'],
  ['пр-кт', 'pr'], ['пр-т', 'pr'], ['просп', 'pr'], ['проспект', 'pr'], ['пр', 'pr'],
  ['б-р', 'bul'], ['бул', 'bul'], ['бульв', 'bul'], ['бульвар', 'bul'],
  ['пер', 'per'], ['переулок', 'per'],
  ['пр-д', 'prd'], ['проезд', 'prd'],
  ['пл', 'pl'], ['площадь', 'pl'],
  ['ш', 'sh'], ['шоссе', 'sh'],
  ['линия', 'lin'],
  ['туп', 'tup'], ['тупик', 'tup'],
  ['наб', 'nab'], ['набережная', 'nab'],
  ['тракт', 'trakt'],
]);
const ORDINAL_RE = /^\d+-[а-я]+$/;

const LATIN_TO_CYR = {
  A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х',
};

function cyrHouseLetters(s) {
  return s.replace(/[ABCEHKMOPTX]/g, (ch) => LATIN_TO_CYR[ch] || ch);
}

function stripStreetPunct(token) {
  return token.replace(/^[.,()«»"]+|[.,()«»"]+$/g, '');
}

/**
 * Нормализует улицу к ключу `<тип>|<имя>`.
 * "улица Орловского", "ул. Орловского", "ул. Орловского." -> "ul|орловского"
 * "1-я Амурская улица" / "ул. 1-я Амурская" -> "ul|1-я амурская"
 */
export function normalizeStreet(raw) {
  let s = String(raw || '').toLowerCase().replace(/ё/g, 'е').replace(/\u00a0/g, ' ').trim();
  s = s.replace(/[«»"]/g, ' ');
  const tokens = s.split(/\s+/).map(stripStreetPunct).filter(Boolean);
  if (!tokens.length) return '';
  let type = '';
  let typeIndex = -1;
  if (STREET_TYPE_ALIASES.has(tokens[0])) {
    type = STREET_TYPE_ALIASES.get(tokens[0]);
    typeIndex = 0;
  } else if (STREET_TYPE_ALIASES.has(tokens[tokens.length - 1])) {
    type = STREET_TYPE_ALIASES.get(tokens[tokens.length - 1]);
    typeIndex = tokens.length - 1;
  }
  if (typeIndex >= 0) tokens.splice(typeIndex, 1);
  // "Амурская 21-я" и "21-я Амурская" -> один порядок слов.
  if (tokens.length > 1 && ORDINAL_RE.test(tokens[tokens.length - 1]) && !ORDINAL_RE.test(tokens[0])) {
    tokens.unshift(tokens.pop());
  }
  const name = tokens.join(' ')
    .replace(/[.,;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${type}|${name}`;
}

function splitStreetKey(key) {
  const idx = String(key || '').indexOf('|');
  return idx >= 0
    ? { type: key.slice(0, idx), name: key.slice(idx + 1) }
    : { type: '', name: String(key || '') };
}

/** Ключи дома: "3/2" даёт и "3/2", и "3#2" (корпус через дробь). */
export function houseKeys(base, corpus) {
  const out = new Set();
  const b = String(base || '');
  const c = String(corpus || '');
  if (!b) return out;
  if (c) {
    const cn = /^\d+$/.test(c) ? String(Number(c)) : c;
    out.add(`${b}#${cn}`);
    return out;
  }
  out.add(b);
  const m = b.match(/^(.+?)\/([^/]+)$/);
  if (m) {
    const right = /^\d+$/.test(m[2]) ? String(Number(m[2])) : m[2];
    out.add(`${m[1]}#${right}`);
  }
  return out;
}

/**
 * Разбирает номер дома на базовую часть и корпус/литеру.
 * "14", "14 к1", "14, к. 1", "14 корп. 1" -> { base: "14", corpus: ""/"1" }
 */
export function parseHouseNumber(raw) {
  let s = String(raw || '').toUpperCase().replace(/Ё/g, 'Е').replace(/\u00a0/g, ' ').trim();
  if (!s) return { base: '', corpus: '' };
  s = s.replace(/^ДОМ\s+/g, '');
  let corpus = '';
  const m = s.match(/^(.*?)[,\s]*(?:К|КОРП|КОРПУС|СТР|СТРОЕНИЕ|ЛИТ|ЛИТЕРА)\.?\s*(\d+[А-ЯA-Z]*|[А-ЯA-Z])$/i);
  if (m && m[1].trim()) {
    s = m[1].trim();
    corpus = m[2].trim();
  }
  s = s.replace(/,/g, '').replace(/\s+/g, '');
  corpus = cyrHouseLetters(corpus.replace(/[.\s,]/g, '').toUpperCase());
  s = cyrHouseLetters(s);
  if (/^\d+$/.test(corpus)) corpus = String(Number(corpus));
  return { base: s, corpus };
}

/**
 * Разбирает адрес МинЖКХ вида "ул. 1 Мая, д. 14", "б-р. Архитекторов, д. 1, к. 1".
 */
export function parseMingkhAddress(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const streetRaw = parts[0];
  let houseRaw = '';
  let corpusRaw = '';
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    if (/^д\.?\s*/i.test(p) || /^дом\s+/i.test(p)) {
      let rest = p.replace(/^д\.?\s*/i, '').replace(/^дом\s+/i, '').trim();
      const m = rest.match(/^(.+?)\s*(?:,|\s)\s*(?:к\.?|корп\.?|корпус|стр\.?|строение|лит\.?|литера)\s*(.+)$/i);
      if (m) {
        houseRaw = m[1].trim();
        corpusRaw = m[2].trim();
      } else {
        houseRaw = rest;
      }
    } else if (/^(?:к\.?|корп\.?|корпус|стр\.?|строение|лит\.?|литера)\s*/i.test(p)) {
      corpusRaw = p.replace(/^(?:к\.?|корп\.?|корпус|стр\.?|строение|лит\.?|литера)\s*/i, '').trim();
    }
  }
  if (!houseRaw) return null;
  const house = parseHouseNumber(houseRaw);
  if (corpusRaw && !house.corpus) house.corpus = cyrHouseLetters(corpusRaw.replace(/[.\s,]/g, '').toUpperCase());
  const streetKey = normalizeStreet(streetRaw);
  if (!streetKey || !house.base) return null;
  return { streetKey, houseBase: house.base, houseCorpus: house.corpus };
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQuote = false;
      } else cur += ch;
    } else if (ch === '"') inQuote = true;
    else if (ch === ';') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseNumber(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(/\u00a0/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Площадь футпринта (без дырок) в м² по локальной равнопромежуточной проекции. */
function footprintAreaM2(geometry) {
  if (!geometry) return 0;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  let area = 0;
  for (const poly of polys) {
    const ringArea = (ring) => {
      if (!Array.isArray(ring) || ring.length < 3) return 0;
      const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const mLon = 111320 * Math.cos(lat0 * Math.PI / 180);
      const m = ring.map(([lon, lat]) => ({ x: lon * mLon, y: lat * 111320 }));
      let s = 0;
      for (let i = 0; i < m.length; i++) {
        const a = m[i], b = m[(i + 1) % m.length];
        s += a.x * b.y - b.x * a.y;
      }
      return Math.abs(s) / 2;
    };
    area += ringArea(poly[0]);
    for (let i = 1; i < poly.length; i++) area -= ringArea(poly[i]);
  }
  return Math.max(0, area);
}

function deriveMapperFields(seriesRaw, family, csvTextureSet) {
  let mapperCanonical = '';
  let textureSetId = '';
  if (seriesRaw) {
    const normalized = String(seriesRaw).replace(/^III-/i, '111-');
    const res = resolveOmskBuildingTexture({ 'design:ref': normalized });
    if (!res.isFallback) {
      mapperCanonical = res.canonicalSeries;
      textureSetId = res.textureSetId;
    }
  }
  if (!textureSetId && csvTextureSet && !/^прочее/i.test(family || '')) {
    textureSetId = csvTextureSet;
  }
  return { mapperCanonical, textureSetId };
}

/**
 * Сопоставляет дома МинЖКХ с OSM.
 * @param {Array<object>} mingkhRows строки из docs/omsk_mingkh_houses.csv
 * @param {Array<object>} osmBuildings записи-кандидаты OSM
 * @returns {{ buildings: Record<string, object>, stats: object }}
 */
export function matchMingkhToOsm(mingkhRows, osmBuildings) {
  const osmByStreetName = new Map();
  for (const b of osmBuildings) {
    if (!b.streetName) continue;
    if (!osmByStreetName.has(b.streetName)) osmByStreetName.set(b.streetName, []);
    osmByStreetName.get(b.streetName).push(b);
  }

  const buildings = {};
  const usedOsm = new Map();
  const stats = {
    mingkhRows: mingkhRows.length,
    mingkhSeriesRows: 0,
    matched: 0,
    conflicts: 0,
    ambiguous: 0,
    noAddress: 0,
    notFound: 0,
    unsupportedFamily: 0,
    coveringMkd: 0,
    mkdWithSeries: 0,
  };
  const conflictReasons = new Map();
  const addReason = (r) => conflictReasons.set(r, (conflictReasons.get(r) || 0) + 1);

  for (const row of mingkhRows) {
    if (row.series_kind !== 'series' || !row.series) continue;
    stats.mingkhSeriesRows++;
    const parsed = parseMingkhAddress(row.address);
    if (!parsed) { stats.noAddress++; continue; }
    const street = splitStreetKey(parsed.streetKey);
    const pKeys = houseKeys(parsed.houseBase, parsed.houseCorpus);
    const streetCandidates = osmByStreetName.get(street.name) || [];
    const candidates = streetCandidates.filter((c) => {
      if (street.type && c.streetType && street.type !== c.streetType) return false;
      return c.houseKeyList.some((k) => pKeys.has(k));
    });
    if (candidates.length === 0) { stats.notFound++; continue; }

    const mFloors = parseNumber(row.floors);
    const mYear = parseNumber(row.year);
    const mArea = parseNumber(row.area_m2);
    const scored = [];
    let conflict = false;
    for (const c of candidates) {
      if (mFloors && c.floors && c.floors !== mFloors) { conflict = true; addReason('floors'); continue; }
      if (mYear && c.year && Math.abs(c.year - mYear) > 2) { conflict = true; addReason('year'); continue; }
      let areaRatio = null;
      if (mArea && c.area > 0) {
        const expected = c.area * Math.max(1, mFloors || c.floors || 1);
        areaRatio = expected / mArea;
        if (areaRatio < 0.25 || areaRatio > 4.0) { conflict = true; addReason('area'); continue; }
      }
      const score = areaRatio == null ? 1 : 1 / (1 + Math.abs(Math.log(areaRatio / 1.1)));
      scored.push({ c, score });
    }
    if (!scored.length) {
      if (conflict) stats.conflicts++; else stats.conflicts++;
      continue;
    }
    scored.sort((a, b) => b.score - a.score || String(a.c.id).localeCompare(String(b.c.id)));
    if (scored.length > 1 && Math.abs(scored[0].score - scored[1].score) < 1e-9) {
      stats.ambiguous++;
      continue;
    }
    const chosen = scored[0].c;
    if (usedOsm.has(chosen.id) && usedOsm.get(chosen.id) !== row.house_id) {
      stats.conflicts++;
      addReason('duplicate-osm');
      continue;
    }
    usedOsm.set(chosen.id, row.house_id);
    const mapper = deriveMapperFields(row.series, row.family, row.mapper_texture_set);
    if (!mapper.textureSetId) stats.unsupportedFamily++;
    let confidence = 0.95;
    const ratio = mArea && chosen.area > 0
      ? (chosen.area * Math.max(1, mFloors || chosen.floors || 1)) / mArea : null;
    if (ratio != null && (ratio < 0.6 || ratio > 1.8)) confidence = 0.8;
    if (!mFloors || !chosen.floors) confidence = Math.min(confidence, 0.85);
    if (mYear && !chosen.year) confidence = Math.min(confidence, 0.9);
    buildings[chosen.id] = {
      seriesRaw: row.series_raw || row.series,
      family: row.family,
      mapperCanonical: mapper.mapperCanonical,
      textureSetId: mapper.textureSetId,
      year: mYear,
      floors: mFloors,
      match: { method: 'address+levels', confidence: +confidence.toFixed(2) },
    };
    stats.matched++;
  }

  // Сортировка ключей для детерминированного JSON.
  const sortedBuildings = {};
  for (const id of Object.keys(buildings).sort()) sortedBuildings[id] = buildings[id];
  stats.coveringMkd = osmBuildings.length;
  stats.mkdWithSeries = Object.keys(sortedBuildings).length;
  stats.coveragePct = stats.coveringMkd
    ? +(stats.mkdWithSeries / stats.coveringMkd * 100).toFixed(1) : 0;
  stats.seriesCoveragePct = stats.mingkhSeriesRows
    ? +(stats.matched / stats.mingkhSeriesRows * 100).toFixed(1) : 0;
  stats.conflictReasons = Object.fromEntries([...conflictReasons.entries()].sort());
  return { buildings: sortedBuildings, stats };
}

export function loadOsmCandidates() {
  const geo = JSON.parse(readFileSync(BUILDINGS_GEOJSON, 'utf8'));
  const out = [];
  for (const f of geo.features || []) {
    const p = f.properties || {};
    const geom = f.geometry;
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue;
    const type = String(p.building || 'yes').trim().toLowerCase();
    const levels = parseNumber(p['building:levels']) || 0;
    const area = footprintAreaM2(geom);
    const isMkd = type === 'apartments' || type === 'residential' || type === 'dormitory'
      || (type === 'yes' && (levels >= 4 || area >= 350));
    if (!isMkd) continue;
    const street = p['addr:street'];
    const houseRaw = p['addr:housenumber'];
    if (!street || !houseRaw) continue;
    const addressKey = normalizeStreet(street);
    const house = parseHouseNumber(houseRaw);
    if (!addressKey || !house.base) continue;
    const streetSplit = splitStreetKey(addressKey);
    const height = parseNumber(p.height);
    const year = parseNumber(String(p.start_date || p['building:year_built'] || '').match(/(?:18|19|20)\d{2}/)?.[0]);
    const floors = levels || (height > 0 ? Math.round(height / 3) : null);
    // buildingModel даёт джиттер ±10%, здесь площадь футпринта точнее; floors для проверки этажности.
    out.push({
      id: String(p['@id'] || p.id || f.id || ''),
      addressKey,
      streetType: streetSplit.type,
      streetName: streetSplit.name,
      houseBase: house.base,
      houseCorpus: house.corpus,
      houseKeyList: [...houseKeys(house.base, house.corpus)],
      type,
      floors,
      levels,
      year,
      area,
      height,
    });
  }
  return out;
}

export function loadMingkhRows(csvPath = MINGKH_CSV) {
  if (!existsSync(csvPath)) throw new Error(`Не найден ${csvPath}`);
  const lines = readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const header = parseCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const row = {};
    for (let j = 0; j < header.length; j++) row[header[j]] = cols[j] ?? '';
    rows.push(row);
  }
  return rows;
}

function main() {
  const mingkhRows = loadMingkhRows();
  const osmBuildings = loadOsmCandidates();
  const { buildings, stats } = matchMingkhToOsm(mingkhRows, osmBuildings);
  const sidecar = {
    version: 1,
    source: 'dom.mingkh.ru street tables (Wayback) + ГИС ЖКХ (docs/data_gisgkh_157_Омская область.xlsx), docs/omsk_mingkh_houses.csv',
    stats,
    buildings,
  };
  writeFileSync(OUT_SIDECAR, JSON.stringify(sidecar, null, 2) + '\n', 'utf8');
  console.log('OSM MKD candidates:', osmBuildings.length);
  console.log('Mingkh rows:', mingkhRows.length, '| series rows:', stats.mingkhSeriesRows);
  console.log('Matched:', stats.matched, '| conflicts:', stats.conflicts, '| ambiguous:', stats.ambiguous,
    '| not found:', stats.notFound, '| no address:', stats.noAddress);
  console.log('OSM MKD coverage:', stats.mkdWithSeries, '/', stats.coveringMkd, `(${stats.coveragePct}%)`);
  console.log('Series rows matched:', stats.seriesCoveragePct + '%');
  console.log('Conflict reasons:', stats.conflictReasons);
  console.log('Written:', OUT_SIDECAR);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
