import fs from 'node:fs';
import { createProjection } from '../../src/data/projection.js';
import { buildBuildingRecords } from '../../src/data/buildingModel.js';
import { curatedNameSet } from '../../src/data/landmarks.js';
import { TerrainData, computeFootprintTerrainProfile } from '../../src/data/terrain/TerrainData.js';
import { resolveSeriesForRecord, resolveBuildingMaterials } from '../../src/city/materialResolver.js';
import { resolveSeriesTemplate } from '../../src/city/series/seriesTemplates.js';
import { OmskBuildingMaterialPool } from '../../scripts/OmskBuildingMaterialPool.ts';
import { NullEngine, Scene, Texture } from '@babylonjs/core';
import { MaterialCatalog } from '../../src/city/MaterialCatalog.js';

const gj = JSON.parse(fs.readFileSync('public/data/omsk_buildings.geojson', 'utf8'));
const seriesJson = JSON.parse(fs.readFileSync('public/data/omsk_series.json', 'utf8'));
const projection = createProjection(gj.features);
const records = buildBuildingRecords(gj, projection, curatedNameSet());
const terrain = TerrainData.fromJSON(JSON.parse(fs.readFileSync('public/data/omsk_terrain.json', 'utf8')));
const r = records.find((x) => x.id === 'way/31634306');
r.seriesSidecar = seriesJson.buildings[r.id] || null;
const f = r.feature;
console.log('props:', JSON.stringify(f.properties, null, 2));
console.log('record:', { type: r.type, category: r.category, floors: r.floors, height: +r.height.toFixed(2), area: +r.area.toFixed(1), parts: r.polygons.length, outerPts: r.polygons[0].outer.length, sidecar: r.seriesSidecar });
console.log('profile:', computeFootprintTerrainProfile(r, terrain));
const series = resolveSeriesForRecord(r);
console.log('series:', series);
const tpl = resolveSeriesTemplate(r, series);
console.log('template:', tpl && { exact: tpl.exact, key: tpl.template?.key, label: tpl.template?.label, roof: tpl.template?.roof, balconies: tpl.template?.balconies, entrances: tpl.template?.entrances, windows: tpl.template?.windows, bayWidthMeters: tpl.template?.bayWidthMeters, floorHeight: tpl.template?.floorHeightMeters });

const engine = new NullEngine();
const scene = new Scene(engine);
const manifest = JSON.parse(fs.readFileSync('public/textures/manifest.json', 'utf8'));
const catalog = await MaterialCatalog.load(scene, { manifest, createTexture: async () => new Texture(null, scene, false, true) });
const pool = new OmskBuildingMaterialPool(scene, '/textures/omsk', { textureFactory: async () => new Texture(null, scene, false, true) });
// series pool names? check OmskBuildingMaterialPool source for material ids if needed
resolveBuildingMaterials(r, catalog);
console.log('materials:', { facade: r.facadeMaterial, roof: r.roofMaterial });
// footprint bbox/size
const xs = r.polygons[0].outer.map(v => v.x), zs = r.polygons[0].outer.map(v => v.z);
console.log('footprint bbox', Math.min(...xs).toFixed(1), Math.max(...xs).toFixed(1), Math.min(...zs).toFixed(1), Math.max(...zs).toFixed(1), 'size', (Math.max(...xs)-Math.min(...xs)).toFixed(1), 'x', (Math.max(...zs)-Math.min(...zs)).toFixed(1));
console.log('outer', r.polygons[0].outer.map(v => [+v.x.toFixed(1), +v.z.toFixed(1)]));
engine.dispose();
