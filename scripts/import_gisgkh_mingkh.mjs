/**
 * Дополняет справочник МинЖКХ (docs/omsk_mingkh_houses.csv) домами и сериями
 * из выгрузки ГИС ЖКХ (docs/data_gisgkh_157_Омская область.xlsx → JSON).
 * Берёт только г. Омск (как и прежняя выгрузка dom.mingkh.ru по улицам Омска):
 * существующим домам без серии подставляет серию из ГИС ЖКХ, новые дома добавляет.
 *
 * Запуск:
 *   python scripts/convert_gisgkh_xlsx.py "docs/data_gisgkh_157_Омская область.xlsx" .qwen/tmp/gisgkh_omsk.json
 *   node scripts/import_gisgkh_mingkh.mjs
 *   node scripts/match_mingkh_series.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { resolveOmskBuildingTexture } from './omskSeriesMapper.ts';
import { parseMingkhAddress } from './match_mingkh_series.mjs';
import { normalizeMingkhSeries } from './mingkhSeriesNormalize.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const GIS_JSON = resolve(ROOT, '.qwen/tmp/gisgkh_omsk.json');
const MINGKH_CSV = resolve(ROOT, 'docs/omsk_mingkh_houses.csv');
const SERIES_CSV = resolve(ROOT, 'docs/omsk_mingkh_series.csv');
const VARIANTS_CSV = resolve(ROOT, 'docs/omsk_mingkh_series_variants.csv');

const HEADER = [
  'house_id', 'street', 'address', 'area_m2', 'year', 'floors', 'series_raw',
  'series_kind', 'series', 'family', 'mapper_texture_set', 'walls', 'ceilings',
];

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let quote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quote = false;
      } else cur += ch;
    } else if (ch === '"') quote = true;
    else if (ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

function csvEscape(value) {
  const s = String(value ?? '');
  return /["\n;,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function readHousesCsv(path) {
  const raw = readFileSync(path, 'utf8');
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const header = parseCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const row = {};
    for (let j = 0; j < header.length; j++) row[header[j]] = cols[j] ?? '';
    rows.push(row);
  }
  return { bom, rows };
}

function writeHousesCsv(path, bom, rows) {
  const lines = [HEADER.join(';')];
  for (const r of rows) lines.push(HEADER.map((h) => csvEscape(r[h] ?? '')).join(';'));
  writeFileSync(path, bom + lines.join('\n') + '\n', 'utf8');
}

const STREET_PREFIX_RE = /^(ул|улица|пр-кт|пр-т|пр\.?|проспект|б-р|бул|бульвар|пер|переулок|пр-д|проезд|пл|площадь|ш|шоссе|наб|набережная|тракт|туп|тупик|линия|\d+-я|\d+-й)/i;

function formatGisStreet(raw) {
  let street = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  street = street.replace(/^(ул|пр-кт|пр-т|б-р|пер|пл|наб|туп|пр-д|проезд|ш)\.?\s+/i,
    (m, type) => `${type === 'пр-д' ? 'пр-д' : type}. `);
  return street;
}

function parseGisAddress(fullAddress) {
  const parts = String(fullAddress || '').split(',').map((s) => s.trim()).filter(Boolean);
  const idx = parts.findIndex((p) => STREET_PREFIX_RE.test(p));
  if (idx < 0) return null;
  const street = formatGisStreet(parts[idx]);
  const rest = parts.slice(idx + 1);
  if (!rest.length) return null;
  const address = [street, ...rest].join(', ');
  const parsed = parseMingkhAddress(address);
  if (!parsed) return null;
  return {
    street,
    address,
    key: `${parsed.streetKey}|${parsed.houseBase}|${parsed.houseCorpus}`,
  };
}

function mapWalls(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s.trim()) return '';
  if (/кирпич|каменн/.test(s)) return 'Каменные, кирпичные';
  if (/панел/.test(s) || /железобетон|ж\/б/.test(s)) return 'Панельные';
  if (/блок/.test(s)) return 'Блочные';
  if (/монолит/.test(s)) return 'Монолитные';
  if (/деревян|каркасн|брус/.test(s)) return 'Деревянные';
  if (/смешан|гипсолит|шлакоблок|газобетон|пенобетон/.test(s)) return 'Смешанные';
  return 'Иные';
}

function normalizeGisRow(raw, index) {
  const addr = parseGisAddress(raw.full_address);
  if (!addr) return null;
  const ser = normalizeMingkhSeries(raw.plan_series || '');
  const yearRaw = String(raw.building_year || '').trim() || String(raw.comissioning_year || '').trim();
  const year = /^(18|19|20)\d{2}$/.test(yearRaw) ? yearRaw : '';
  const areaNum = Number(String(raw.total_area || '').replace(',', '.'));
  const area = Number.isFinite(areaNum) && areaNum > 0 ? String(areaNum) : '';
  const houseId = String(raw.fias_id || raw.gisgkh_guid || `gisgkh-${index}`).trim();
  return {
    key: addr.key,
    row: {
      house_id: houseId,
      street: addr.street,
      address: addr.address,
      area_m2: area,
      year,
      floors: '',
      series_raw: ser.seriesRaw,
      series_kind: ser.kind,
      series: ser.series,
      family: ser.family,
      mapper_texture_set: ser.mapperTextureSet,
      walls: mapWalls(raw.internal_walls_type),
      ceilings: '',
    },
  };
}

function formatHouse(address, year, floors) {
  const bits = [];
  if (year) bits.push(year);
  if (floors) bits.push(`${floors} эт.`);
  return bits.length ? `${address} (${bits.join(', ')})` : address;
}

function topCounts(values, limit = 4) {
  const map = new Map();
  for (const v of values) {
    if (!v) continue;
    map.set(v, (map.get(v) || 0) + 1);
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'ru'))
    .slice(0, limit)
    .map(([v, n]) => `${v} (${n})`)
    .join(', ');
}

function modeValue(values) {
  const map = new Map();
  for (const v of values) {
    if (!v) continue;
    map.set(v, (map.get(v) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'ru'))[0]?.[0] || '';
}

function median(values) {
  const nums = values.map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!nums.length) return '';
  const mid = Math.floor(nums.length / 2);
  return String(nums.length % 2 ? nums[mid] : Math.round((nums[mid - 1] + nums[mid]) / 2));
}

function canonicalFor(groupRows, family) {
  if (family) {
    const byFamily = resolveOmskBuildingTexture({ 'design:ref': family });
    if (!byFamily.isFallback) return byFamily.canonicalSeries;
  }
  let best = '';
  let bestCount = 0;
  const counts = new Map();
  for (const r of groupRows) {
    if (!r.series) continue;
    const res = resolveOmskBuildingTexture({ 'design:ref': r.series });
    if (res.isFallback) continue;
    counts.set(res.canonicalSeries, (counts.get(res.canonicalSeries) || 0) + 1);
  }
  for (const [c, n] of counts) {
    if (n > bestCount) { best = c; bestCount = n; }
  }
  return best;
}

function buildSummaryRows(rows, groupKey) {
  const seriesRows = rows.filter((r) => r.series_kind === 'series');
  const total = seriesRows.length;
  const groups = new Map();
  for (const r of seriesRows) {
    const key = groupKey(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0]), 'ru'))
    .map(([key, list]) => {
      const family = modeValue(list.map((r) => r.family));
      return {
        series: key,
        family,
        mapper_canonical: canonicalFor(list, family),
        mapper_texture_set: modeValue(list.map((r) => r.mapper_texture_set)),
        houses: String(list.length),
        share_pct: total ? ((list.length / total) * 100).toFixed(1) : '0.0',
        year_min: (() => {
          const ys = list.map((r) => Number(r.year)).filter((n) => Number.isFinite(n) && n > 1800);
          return ys.length ? String(Math.min(...ys)) : '';
        })(),
        year_max: (() => {
          const ys = list.map((r) => Number(r.year)).filter((n) => Number.isFinite(n) && n > 1800);
          return ys.length ? String(Math.max(...ys)) : '';
        })(),
        year_median: median(list.map((r) => r.year)),
        floors_common: topCounts(list.map((r) => r.floors), 4),
        walls_top: topCounts(list.map((r) => r.walls), 3),
        ceilings_top: topCounts(list.map((r) => r.ceilings), 3),
        variants_top: topCounts(list.map((r) => r.series_raw), 4),
        examples: list.filter((r) => r.year || r.floors).slice(0, 3)
          .map((r) => formatHouse(r.address, r.year, r.floors)).join('; '),
      };
    });
}

function writeSummaryCsv(path, rows, groupKey, withVariantsTop) {
  const summary = buildSummaryRows(rows, groupKey);
  const columns = [
    'series', 'family', 'mapper_canonical', 'mapper_texture_set', 'houses', 'share_pct',
    'year_min', 'year_max', 'year_median', 'floors_common', 'walls_top', 'ceilings_top',
    ...(withVariantsTop ? ['variants_top'] : []), 'examples',
  ];
  const lines = [columns.join(';')];
  for (const s of summary) {
    lines.push(columns.map((c) => csvEscape(s[c] ?? '')).join(';'));
  }
  writeFileSync(path, lines.join('\n') + '\n', 'utf8');
  return summary;
}

function main() {
  const gis = JSON.parse(readFileSync(GIS_JSON, 'utf8'));
  const { bom, rows } = readHousesCsv(MINGKH_CSV);

  const existingByKey = new Map();
  for (let i = 0; i < rows.length; i++) {
    const p = parseMingkhAddress(rows[i].address);
    if (!p) continue;
    const key = `${p.streetKey}|${p.houseBase}|${p.houseCorpus}`;
    if (!existingByKey.has(key)) existingByKey.set(key, []);
    existingByKey.get(key).push(i);
  }

  const omsk = gis.filter((r) => /(^|,\s*)г\.?\s+Омск(\s*,|$)/i.test(r.full_address || ''));
  const newByKey = new Map();
  let unparsed = 0;
  let duplicateGis = 0;
  for (let i = 0; i < omsk.length; i++) {
    const norm = normalizeGisRow(omsk[i], i);
    if (!norm) { unparsed++; continue; }
    if (newByKey.has(norm.key)) {
      duplicateGis++;
      const prev = newByKey.get(norm.key);
      if (prev.row.series_kind !== 'series' && norm.row.series_kind === 'series') {
        newByKey.set(norm.key, norm);
      }
      continue;
    }
    newByKey.set(norm.key, norm);
  }

  let filledGroups = 0;
  let filledRows = 0;
  let appended = 0;
  for (const [key, entry] of newByKey) {
    const idxs = existingByKey.get(key);
    if (idxs && idxs.length) {
      if (entry.row.series_kind === 'series') {
        let changed = 0;
        for (const idx of idxs) {
          const target = rows[idx];
          if (target.series_kind === 'series') continue;
          target.series_raw = entry.row.series_raw;
          target.series_kind = 'series';
          target.series = entry.row.series;
          target.family = entry.row.family;
          target.mapper_texture_set = entry.row.mapper_texture_set;
          changed++;
        }
        if (changed > 0) filledGroups++;
        filledRows += changed;
      }
      continue;
    }
    rows.push({ ...entry.row });
    appended++;
  }

  writeHousesCsv(MINGKH_CSV, bom, rows);
  const seriesSummary = writeSummaryCsv(SERIES_CSV, rows, (r) => r.family, true);
  const variantsSummary = writeSummaryCsv(VARIANTS_CSV, rows, (r) => r.series_raw, false);

  const seriesCount = rows.filter((r) => r.series_kind === 'series').length;
  console.log('GISGKH Omsk rows:', omsk.length, '| parsed:', newByKey.size, '| unparsed:', unparsed, '| dup:', duplicateGis);
  console.log('Existing houses with GISGKH series filled:', filledRows, '(groups:', filledGroups + ')');
  console.log('New houses appended:', appended);
  console.log('Total houses:', rows.length, '| series rows:', seriesCount);
  console.log('Series summary rows:', seriesSummary.length, '| variant summary rows:', variantsSummary.length);
}

main();
