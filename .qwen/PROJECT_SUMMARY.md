# Project Summary

## Overall Goal
Build and maintain `D:\3D Omsk` — a 3D GIS visualization of Omsk (Babylon.js 7.54.3 + Vite, plain JS/JSDoc with some TS in `scripts/`), using real OSM building/road/water/landmark data, DEM terrain, procedural landmark models and series-based facades, with correctness and performance verified through headless NullEngine test scripts and `npm run build`.

## Key Knowledge

### Stack & conventions
- **Runtime:** Vite 5.4.21, Babylon.js 7.54.3, Vite dev server usually run with `npm run dev -- --host 127.0.0.1` → `http://127.0.0.1:5173/`.
- **Data location:** `public/data/` — `omsk_buildings.geojson`, `omsk_terrain.json` (297×250 @ 40 m, origin `{x:-5904.5, z:-4968.7}`, water level 64.31 m), `omsk_roads.geojson`, `omsk_water.geojson`, `omsk_railways.geojson`, `omsk_embankments.geojson`, `omsk_roofs.json`, `omsk_facades.json`, `omsk_series.json`.
- **Building model:** `src/data/buildingModel.js` (`buildBuildingRecords`, `resolveBuildingType`, `deriveHeight`, `untextured` flag for 10–300 m² non-residential), `src/city/BuildingFactory.js`, `src/city/CityBuilder.js`.
- **Landmark pipeline:** `src/city/landmarks/models.js` (`LANDMARK_MODELS` keyed by OSM id; canonical frame X=width, Z=depth, front at −Z, base y=0, curated height H), `LandmarkFactory.buildLandmark` merges parts, positions at footprint bbox center, rotates by main-edge angle, attaches `LandmarkNightGlow`; curated names/descriptions live in `src/data/landmarks.js`.
- **Series facades:** `seriesTemplates.js` (12 keys incl. new `stalin_stucco_shops`), `OmskBuildingMaterialPool.ts` (37 texture sets), `facadeLayout.js`, `facadeModules.js`, `SeriesDetailBuilder.js`, `LocalBuildingFeature.ts`.
- **Terrain:** `src/data/terrain/TerrainData.js`:
  - `computeFootprintTerrainProfile` → `{min,max,mean,base=max+0.02,foundation=base−min+1.5}`;
  - `resampleTerrainData(terrainData, 2)` upsamples real 40 m DEM to **20 m** (593×499);
  - `gradeTerrainForBuildings(records, terrainData, options)` — extreme range ≥12 m seeds, nearby large sloped buildings (gap ≤150 m, range ≥4.5 m, area ≥1000 m²), iterative inclusion of neighbours whose foundation would grow >0.5 m; pads at mean, inner 0.5·cell, outer 1.6·cell, mergeGap 0.75·cell; called in `CityBuilder.build` after resampling.
- **Tests:** `node scripts/verify-*.mjs` (NullEngine headless); relevant recent ones: `verify-terrain`, `verify-landmarks` (now asserts 20 curated landmarks, 20 meshes, each ≥2000 tris, 20/20 pick, 40 night meshes), `verify-scene`, `verify-edit-mode`, `verify-material-rules`, `verify-data`, `verify-loader`, `verify-series-details`, `verify-night-glow`, `verify-lighting`, `verify-layers`, `verify-vegetation`, `verify-roof-recognition`, `verify-edit-panel`, `verify-series-textures`, `verify-facade-geometry`, `verify-textures-catalog`, `verify-texture-export`.
- **Dataset counts after latest edits:** `omsk_buildings.geojson` = **25 541 features / 25 540 polygon records** (25537 original + added `way/307761938`, `way/1385336543`, `node/4162501118`); 20 curated landmarks; 42 POI markers.
- **Licence constraint:** Yandex Maps content (incl. «Омск в 3D» 3D objects) may not be copied/reprocessed/redistributed without written permission (ToS §4.6); no `.glb`/`.gltf`/`.obj` endpoints exist. Only visual reference is allowed.
- **Sketchfab search result:** only relevant CC-BY downloadable model is «The Omsk Musical Theater model psx» by `crime100` (329 faces/169 verts, PS1 low-poly; direct download API → 401 without login) — **not imported**, procedural model used instead.
- **Windows shell pitfall:** complex `node -e "…"` one-liners with Russian text/quotes get garbled — write `.mjs` files or use PowerShell/UTF-8 files.

### Current landmark coverage (20)
Original 12 + added 8 from Yandex «Омск в 3D»:
- `way/917447654` G-Drive Арена — H=30, gdriveArena
- `way/55344305` Омская областная научная библиотека им. А. С. Пушкина — H=15, pushkinLibrary
- `way/1385336543` Памятный знак «Держава» — H=5, derzhavaSign
- `way/86483392` Пожарная каланча — H=32, fireTower
- `way/52568032` Концертный зал (Омская филармония) — H=18, philharmonicHall
- `way/307761938` Омский государственный музыкальный театр — H=26, musicalTheater
- `node/4162501118` У Любочки — H=3.6, lyubochkaSculpture
- `way/25993830` Тарские ворота — H=11, tarskieGate

Yandex collection lists 12 places; overlap with original project was 4 (Воскресенский собор, Никольский собор, Успенский собор, Театр драмы). All 12 are now modelled.

## Recent Actions

1. **[DONE] Terrain grading for extreme-slope buildings** (initial fix for Ленинградская площадь, 1 hanging 4 floors):
   - Added `gradeTerrainForBuildings` in `TerrainData.js`, wired into `CityBuilder.build` before `baseElevation`/`foundation`; added synthetic 6 m slope grading test in `verify-terrain.mjs`.
   - Initial threshold 12 m graded only 1 pad (Л1: range 12.2→1.64 m, base 81.58, foundation 3.16 m) but worsened some neighbours.

2. **[DONE] Final terrain grading upgrade for Ленинградская 2, 3 and neighbours:**
   - Added `resampleTerrainData(terrainData, 2)` — 40 m DEM → 20 m grid (593×499) inside `CityBuilder.build` (only real DEM, not fallback).
   - Reworked `gradeTerrainForBuildings`: seeds (range ≥12 m), local large sloped buildings (bbox gap ≤150 m, range ≥4.5 m, area ≥1000 m²), iterative neighbour inclusion if foundation increases >0.5 m (max 10 passes, recomputed from original heights each pass); mergeGap = 0.75·cell.
   - Results: 19 pads, ~383 ms. Л1: range 12.2→1.5, base 82.4, f 3.1; Л2: 10.1→0.6, f 2.1; Л3: 5.7→0.1, f 1.6; Л6: 4.6→1.4, f 2.9; Л2А: 2.2→0.3, f 1.8; Л3к1: 1.9→0.0, f 1.5. Only 6 buildings worsen >0.1 m (max +0.48 m), none >0.5 m.
   - All verify scripts + `npm run build` passed.

3. **[DONE] Yandex Maps «Омск в 3D» analysis** (user asked to inspect collection via link to Никольский собор `oid=1023263094`):
   - Fetched `https://yandex.ru/maps/discovery/omsk-v-3d/` — 12 places listed; checked Yandex Maps ToS §4.6/§2.7 → reuse prohibited; no 3D asset links.
   - Conclusion: only visual reference allowed; offered procedural models + open-source search.

4. **[DONE] Implemented 8 procedural landmark models + OSM data additions:**
   - Inserted 3 missing features into `public/data/omsk_buildings.geojson`:
     - `way/307761938` Музыкальный театр (real OSM polygon 4 pts);
     - `way/1385336543` Держава (real OSM 20-gon);
     - `node/4162501118` У Любочки (12-gon circle r≈1.8 m around 54.9860311, 73.3746891).
   - Added helper builders in `models.js`: `partCylinder`, `partSphere`, `partTorus`, `orientedBox`, plus functions `gdriveArena`, `pushkinLibrary`, `philharmonicHall`, `musicalTheater`, `fireTower`, `tarskieGate`, `derzhavaSign`, `lyubochkaSculpture`.
   - Fixed centering failures in `verify-landmarks` by pulling protruding parts inward for Концертный зал, Библиотека, Музыкальный театр.
   - Added 8 entries to `CURATED_LANDMARKS` in `src/data/landmarks.js` (with descriptions).
   - Updated tests: `verify-landmarks` (20 curated, 20 meshes, 20/20 pick, 40 night meshes, dynamic counts), `verify-edit-mode` (25 540 records), `verify-loader` (25 540).
   - Verified: `verify-landmarks` (tri counts: Тарские 3612, G-Drive 10092, Библиотека 2364, Держава 18182, У Любочки 9022, Каланча 3606, Концертный зал 3396, Муз. театр 2464 — all ≥2000), `verify-scene` (618 tiles, 42 POI markers), `verify-edit-mode`, `verify-material-rules`, `verify-data`, `verify-loader`, `verify-series-details`, `verify-night-glow`, `npm run build` (5 638 kB bundle) — all OK.
   - Cleaned temp files in `.qwen/tmp`; dev server responds HTTP 200.

5. **[DONE] Memory updates:** `building-terrain-collision-profile.md` extended with final grading details; `yandex-maps-omsk-v-3d-collection.md` extended with implemented 8 models and Sketchfab search outcome.

## Current Plan

1. [DONE] Terrain terrain-profile fix + local grading (resampling 20 m, iterative neighbour inclusion).
2. [DONE] Yandex «Омск в 3D» collection analysis + licence conclusion.
3. [DONE] Procedural models for 8 missing landmarks + OSM features + curated entries + tests.
4. [DONE] All verification scripts and `npm run build` pass; dev server on `http://127.0.0.1:5173/`.
5. [TODO — user side] Refresh browser with **Ctrl+F5** and visually confirm the new 8 landmarks (G-Drive Арена, Библиотека Пушкина, Держава, Пожарная каланча, Концертный зал, Музыкальный театр, У Любочки, Тарские ворота) and the terrain around Ленинградская площадь.
6. [TODO — optional] OpenSpec changes `trees-night-glow` and `series-facade-details` still not archived (only browser visual/FPS check 5.3 remains per prior notes); possibly create/update an OpenSpec change for landmark expansion if desired.
7. [TODO — optional] If user wants the Sketchfab CC-BY model: download manually via logged-in account, import, and add attribution to `crime100`; currently not imported.

---

## Summary Metadata
**Update time**: 2026-12-19T18:40:45.471Z
