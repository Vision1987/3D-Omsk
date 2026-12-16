/**
 * Подбор фасадного материала (≤20 фасадов) по данным Esri World Imagery:
 * используются распознанная кровля (omsk_roofs.json), тип здания и OSM-теги.
 * Результат: public/data/omsk_facades.json
 */
import { readFileSync, writeFileSync } from 'node:fs';

const geojson = JSON.parse(readFileSync('public/data/omsk_buildings.geojson', 'utf8'));
const roofs = JSON.parse(readFileSync('public/data/omsk_roofs.json', 'utf8'));
const manifest = JSON.parse(readFileSync('public/textures/manifest.json', 'utf8'));
const facadeIds = new Set(manifest.materials.filter((m) => m.channel === 'facade').map((m) => m.id));

const WARM_ROOFS = new Set([
  'roof_tiles_red', 'roof_tiles_terracotta', 'roof_tiles_brown',
]);
const TILE_ROOFS = new Set([
  'roof_tiles', 'roof_tiles_dark', 'roof_tiles_red', 'roof_tiles_terracotta', 'roof_tiles_brown',
]);
const PRIVATE = new Set(['detached', 'house', 'yes', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut']);
const MASS_TYPES = new Set(['apartments', 'residential', 'dormitory']);
const INDUSTRIAL = new Set([
  'garages', 'garage', 'shed', 'barn', 'roof', 'greenhouse', 'industrial', 'warehouse',
  'manufacture', 'factory', 'plant', 'transportation', 'train_station', 'parking', 'construction', 'ruins',
]);

function levelsOf(props) {
  const lv = parseFloat(props['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return lv;
  const h = parseFloat(props.height);
  if (Number.isFinite(h) && h > 0) return Math.max(1, Math.round(h / 3));
  return null;
}

function footprintArea(f) {
  const geom = f.geometry;
  const polys = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' ? geom.coordinates : [];
  const lat0 = 54.98;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kz = 110574;
  let total = 0;
  for (const rings of polys) {
    const ring = rings[0];
    if (!ring || ring.length < 3) continue;
    let sum = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      sum += (a[0] * kx) * (b[1] * kz) - (b[0] * kx) * (a[1] * kz);
    }
    total += Math.abs(sum) / 2;
  }
  return total;
}

const PALETTES = {
  privateWarm: ['facade_brick', 'facade_brick_dark', 'facade_plaster_beige', 'facade_plaster_yellow', 'facade_wood', 'facade_plaster_white'],
  privateNeutral: ['facade_plaster', 'facade_plaster_white', 'facade_plaster_beige', 'facade_wood', 'facade_brick', 'facade_brick_dark'],
  flatsWarm: ['facade_brick', 'facade_brick_dark', 'facade_plaster_beige', 'facade_plaster_yellow', 'facade_plaster_white'],
  flatsNeutral: ['facade_panel', 'facade_panel_light', 'facade_panel_blue', 'facade_concrete', 'facade_concrete_light'],
  commercialWarm: ['facade_brick', 'facade_brick_dark', 'facade_plaster_yellow', 'facade_plaster_beige', 'facade_concrete'],
  commercialNeutral: ['facade_glass', 'facade_glass_blue', 'facade_panel', 'facade_concrete_light', 'facade_concrete'],
  industrial: ['facade_metal', 'facade_metal_blue', 'facade_concrete', 'facade_concrete_light', 'facade_brick'],
  massPanelHigh: [
    'facade_panel', 'facade_panel', 'facade_panel_light', 'facade_panel_light',
    'facade_panel_blue', 'facade_concrete', 'facade_concrete', 'facade_concrete_light', 'facade_glass_blue',
  ],
  massPanelMid: ['facade_panel', 'facade_panel_light', 'facade_panel_blue', 'facade_concrete', 'facade_concrete_light'],
  massBrickMid: ['facade_brick', 'facade_brick', 'facade_brick_dark', 'facade_plaster_yellow', 'facade_plaster_beige', 'facade_plaster_white'],
  massBrickLow: ['facade_brick', 'facade_brick_dark', 'facade_plaster_beige', 'facade_plaster_yellow', 'facade_plaster_white', 'facade_plaster'],
  massMixedMid: ['facade_panel', 'facade_panel_light', 'facade_concrete', 'facade_concrete_light', 'facade_brick', 'facade_brick_dark'],
};

const OSM_MAP = {
  brick: ['facade_brick', 'facade_brick_dark'],
  plaster: ['facade_plaster', 'facade_plaster_white', 'facade_plaster_beige', 'facade_plaster_yellow'],
  concrete: ['facade_concrete', 'facade_concrete_light'],
  cement_block: ['facade_concrete', 'facade_concrete_light'],
  stone: ['facade_concrete', 'facade_concrete_light'],
  panel: ['facade_panel', 'facade_panel_light', 'facade_panel_blue'],
  metal: ['facade_metal', 'facade_metal_blue'],
  glass: ['facade_glass', 'facade_glass_blue'],
  wood: ['facade_wood'],
};

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function pick(list, id) {
  const valid = list.filter((m) => facadeIds.has(m));
  return valid[hash(`${id}:facade`) % valid.length] || 'facade_concrete';
}

const buildings = {};
const counts = {};
for (const f of geojson.features || []) {
  const props = f.properties || {};
  if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) continue;
  const id = String(props['@id'] || f.id || '');
  if (!id) continue;
  const roof = roofs.buildings?.[id]?.material || null;
  const type = String(props.building || 'yes').toLowerCase();
  const tag = String(props['building:material'] || '').trim().toLowerCase();
  const floors = levelsOf(props);
  const area = footprintArea(f);
  const isMass = MASS_TYPES.has(type)
    || ((type === 'yes' || type === 'building') && ((floors != null && floors >= 4) || (floors == null && area >= 350)));
  let list;
  let basis = 'roof+type';
  if (OSM_MAP[tag]) {
    list = OSM_MAP[tag];
    basis = `osm:${tag}`;
  } else if (INDUSTRIAL.has(type)) {
    list = roof === 'roof_metal_blue' || roof === 'roof_metal_green' ? ['facade_metal_blue', 'facade_metal', 'facade_concrete']
      : PALETTES.industrial;
    basis = 'industrial';
  } else if (isMass) {
    const warm = WARM_ROOFS.has(roof);
    if (floors != null && floors >= 9) {
      list = warm ? ['facade_brick', 'facade_panel', 'facade_panel_light', 'facade_concrete'] : PALETTES.massPanelHigh;
      basis = 'mass:panel-high';
    } else if (floors != null && floors >= 5) {
      if (warm) { list = PALETTES.massBrickMid; basis = 'mass:brick-mid'; }
      else if (TILE_ROOFS.has(roof)) { list = PALETTES.massMixedMid; basis = 'mass:mixed-mid'; }
      else { list = PALETTES.massPanelMid; basis = 'mass:panel-mid'; }
    } else if (floors != null && floors >= 2) {
      list = (warm || TILE_ROOFS.has(roof)) ? PALETTES.massBrickLow : [...PALETTES.massBrickLow, 'facade_concrete'];
      basis = 'mass:brick-low';
    } else if (area >= 350) {
      list = PALETTES.massPanelMid;
      basis = 'mass:panel-area';
    } else {
      list = warm ? PALETTES.massBrickLow : PALETTES.privateNeutral;
      basis = 'mass:small';
    }
  } else if (PRIVATE.has(type)) {
    list = WARM_ROOFS.has(roof) ? PALETTES.privateWarm : PALETTES.privateNeutral;
    basis = 'private';
  } else if (type === 'apartments' || type === 'residential' || type === 'dormitory') {
    list = (WARM_ROOFS.has(roof) || TILE_ROOFS.has(roof)) ? PALETTES.flatsWarm : PALETTES.flatsNeutral;
    basis = 'flats';
  } else {
    list = WARM_ROOFS.has(roof) ? PALETTES.commercialWarm : PALETTES.commercialNeutral;
    basis = 'commercial';
  }
  const material = pick(list, id);
  buildings[id] = { material, confidence: tag ? 0.75 : 0.55, basis, roof: roof || null };
  counts[material] = (counts[material] || 0) + 1;
}
const payload = {
  version: 1,
  source: 'Esri World Imagery (roof-derived heuristics) + OSM',
  generatedAt: new Date().toISOString(),
  count: Object.keys(buildings).length,
  stats: { materials: counts },
  buildings,
};
writeFileSync('public/data/omsk_facades.json', `${JSON.stringify(payload)}\n`, 'utf8');
console.log('facades:', payload.count, 'materials', Object.keys(counts).length, counts);
