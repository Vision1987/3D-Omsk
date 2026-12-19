# Project Summary

## Overall Goal
The user develops **3D Omsk** (`D:\3D Omsk`), a Babylon.js 7.54.3 + Vite interactive 3D city model of Omsk built from OSM data (25 537 buildings, roads, water, DEM terrain) with procedural Soviet series facades/details, lighting presets, tree layer, night glow and realistic water; the goal is an incrementally refined, performant visual city explorer (browser app at `http://127.0.0.1:5173/`).

## Key Knowledge

### Stack & conventions
- Plain JS + JSDoc for `src/`; TypeScript modules in `scripts/` (`omskSeriesMapper.ts`, `OmskBuildingMaterialPool.ts`, `LocalBuildingFeature.ts`) are imported with explicit `.ts` by Vite/Node 26 type stripping (use `import type`).
- Commands: `npm run dev -- --host 127.0.0.1` (background dev server on 5173), `npm run build`, `node scripts/verify-*.mjs` (NullEngine headless tests), `openspec ...` CLI.
- Headless Chrome WebGL screenshot renders empty canvas → visual/FPS checks are manual; temp Chrome profiles must live outside repo (Vite watcher EBUSY pitfall). Complex `node -e` one-liners get corrupted on Windows → use temp `.mjs` files in `.qwen/tmp/` and delete after.
- OpenSpec changes live under `openspec/changes/`; `series-facade-details` and `trees-night-glow` are applied (only manual browser check tasks left; not archived).

### Rendering/architecture essentials
- `CityBuilder` builds tile-bucketed buildings (476 tile meshes), landmark models (12 curated), roads, water, street lights, vegetation, result includes `nightGlow`, `waterLayer`, `streetLights`, `vegetation`, `projection`, `builder`.
- **Materials freeze pitfall:** `main.js` step 10 freezes all materials (`freeze()`) for log depth; dynamic materials (`skyMaterial`, `mat_lamp`, `city.waterLayer.waterMat`, `city.nightGlow.materials`) must stay unfrozen; never change scene light set at runtime (sun stays enabled with intensity 0 at night).
- **Memory pitfall:** Babylon `Buffer._data`/`Geometry._indices` retain JS `number[]`; `src/city/compactGeometry.js` (`compactMeshData`, `compactSceneGeometry`) converts to Float32Array/Uint32Array in place; new meshes create typed arrays directly. Chrome heap after load went ~2.6 GB → ~966 MB.
- Active lighting quality preset is `performance` (`LightingManager.QUALITY_PRESETS`): no CSM/shadows/IBL/SkyMaterial/post-processing/fog; fallback gradient Skybox; sun + hemi + `mat_lamp`.
- Series system: `omskSeriesMapper.ts` → `OmskBuildingMaterialPool.ts` (36 texture sets, 9 base folders + tint) → `LocalBuildingFeature.ts` batched walls with earcut opening triangulation (bay UV or metric UV for `brezh_panel` physical tile 1 m) → `src/city/seriesMaterials.js` hidden `series_<set>` materials. Fallback by storeys: ≤5 khrush, 6–12 brezh, **≥13 floors or ≥39 m = `fallback_panel_highrise` (late_panel) / `fallback_brick_highrise` (brezh_brick)**. Templates in `src/city/series/seriesTemplates.js` (5 exact + 6 archetypes incl. `panel_highrise`/`brick_highrise`).
- **Wall winding rule:** `LocalBuildingFeature` quads use indices `base+0,base+3,base+2,base+0,base+2,base+1`; earcut triangles flipped if geometric normal · edge normal < 0.
- **Water (`WaterLayer.js`):** flat earcut surface (no ExtrudePolygon) at `waterLevel` (`WATER_SURFACE_OFFSET = 0`, `WATER_BASE_Y = 0.3`), Chaikin-smoothed rings (`smoothShorelineRing`, 2 iterations; 18 island holes preserved), `mat_water` dark diffuse `(0.012,0.038,0.052)`, Fresnel, `specularPower 180`, no wave-normal texture; planar city reflection via `MirrorTexture('water_city_mirror', 256, ..., refreshRate=2)` with `mirrorPlane = Plane(0,-1,0,waterY)`, proxy box mesh of buildings (`layerMask 0x40000000`, hidden from main camera) + landmark roots/children in renderList; `clearColor` synced to horizon in `advance()`.
- **Vegetation (`Vegetation.js`):** deterministic (seed 20261213) 14 000 trees, 3 species (broadleaf/poplar/conifer) as 6 thin-instance meshes (trunk+crown), 1 506 164 tris; road spatial index, street avenues along `roadPaths`, yard planting near residential records, background fill; no trees in buildings/water/roads, min spacing 4.8 m.
- **Night glow:** `src/environment/NightGlow.js` (registerMaterial/registerMesh/unregisterMesh/setNight smoothstep 0.02–0.65) called from `LightingManager.updateSunPosition()` after `_setLamps`; additive StandardMaterials use `diffuseTexture` (radial/atlas) × night-controlled `emissiveColor`, `transparencyMode = Material.MATERIAL_ALPHABLEND`, `alphaMode = Constants.ALPHA_ADD`, `disableDepthWrite` (never `emissiveTexture` with white emissiveColor — produced white square/no visible windows).
  - `StreetLights.js`: 2 thin-instance meshes (`streetlight_glow_pool`, `streetlight_glow_halo`), each merged from 2 coincident additive layers (×2 brightness); 8 691 lamps.
  - `windowGlow` detail class (`detailMaterials.js`: 8×4 atlas, palettes 55% 2700K / 25% 4000K / 12% 6000K / 8% TV ×0.35 + stair palette ×0.4, 4 brightness levels 0.5–1.4, vertical gradient); `SeriesDetailBuilder.buildWindowGlowPlan` groups windows into apartments of 2–3 bays (`aptSize = 2 + floor%2`, `aptId = floor((bay + floor%3)/aptSize)`, score `aptHash*0.75 + roomHash*0.25`), per-building lit fraction deterministic 30–50%, entrance transoms ~85% lit; `full`/`silhouette` only. Full city details: 892 batches, 8 025 653 tris.
  - Landmark architectural lighting (`src/city/landmarks/LandmarkNightGlow.js`): each of 12 landmarks gets wash planes (4 gradient facade planes) + glow (ground ellipse + 2 crossed crown halos) as child meshes; solid materials `lm_walls/stone/wood/roof/gold/glass` registered with `controlAlpha:false` night emissive.
- **Camera:** startup pose `computeInitialCameraPose` — arbitrary point near a random building, exactly 50 m above terrain, looking toward center (`radius ~149 m`), presets overview/birdseye/street stay 12 km/90 m.
- **Trees-night-glow OpenSpec:** 16/17 tasks done; only manual browser check 5.3 remains.

### Data facts
- OSM has no series/design tags; `public/data/omsk_series.json` sidecar has 326 exact matches (11.3% of MKD); МинЖКХ data in `docs/omsk_mingkh_houses.csv`.
- `brezh_panel` texture replaced by user's `dist/textures/soviet_tile_48mm_1m_pbr` (copied to `public/textures/soviet_tile_48mm_1m_pbr/`); metric UV in metres (tile 1 m); no tint.
- Красный Путь 101 к4 / 103 к4 / 101 к3 / 103 к3: 13–17 floors, individual projects → now `series_fallback_panel_highrise`/`panel_highrise`.

## Recent Actions
- Implemented `trees-night-glow` change: new `Vegetation.js`, `verify-vegetation.mjs`, night glow system, street light pools/halos, `windowGlow` windows, `verify-night-glow.mjs`, landmark night lighting + tests, `docs/vegetation-night-glow.md`; all verify scripts + build pass; dev server started for browser review.
- Fixed window lighting defects: lit fraction raised to random 30–50% per house with apartment grouping; palette/atlas; additive StandardMaterial fixes.
- Fixed landmark/street additive materials (white square → radial/atlas multiplied by emissiveColor; ALPHABLEND).
- Fixed random tab crashes: profiling found ~2.6 GB JS heap; added `compactGeometry.js`, typed arrays, earcut facade walls (series wall verts 15.6M → 4.0M; total 33.1M → 21.4M); Chrome heap ~966 MB.
- Checked Волочаевская 19Ж (`way/55608500`) normals: all vertices outward, 8 foundation triangles inward-wound → fixed `addWallQuad`/`buildLegacyWallData` winding; added winding checks in `verify-series-textures.mjs`.
- Implemented high-rise fallback (≥13 floors / ≥39 m → `fallback_panel_highrise` on `late_panel`, `fallback_brick_highrise` on `brezh_brick`, templates `panel_highrise`/`brick_highrise`); tests updated; all verify + build pass.
- Water: fixed z-fighting (flat earcut mesh, no ExtrudePolygon), Chaikin shoreline smoothing (2 iterations), realistic darker water with Fresnel sky reflection, then removed procedural tiled wave-normal map at user request, then added planar city reflection via `MirrorTexture` + proxy + landmarks and made water darker; finally restored water level from −0.12 m to `waterLevel` because shallow channels/islands disappeared (18 island holes kept); `verify-layers`, `verify-scene`, `verify-landmarks`, `verify-lighting`, `verify-night-glow`, `verify-terrain`, `npm run build` all pass.

## Current Plan
1. [DONE] Trees layer rewrite + tests (`verify-vegetation.mjs`, `verify-scene.mjs`, `verify-layers.mjs`)
2. [DONE] Night glow core (`NightGlow.js`, `LightingManager`, `main.js` freeze exclusions, `verify-lighting.mjs`)
3. [DONE] Street light pools/halos ×2 brightness (`StreetLights.js`, `verify-night-glow.mjs`)
4. [DONE] `windowGlow` windows: apartment grouping, 30–50% lit, palette, additive materials, `verify-series-details.mjs`
5. [DONE] Landmark architectural night lighting (`LandmarkNightGlow.js`, `verify-landmarks.mjs`)
6. [DONE] Memory OOM fix (`compactGeometry.js`, earcut walls)
7. [DONE] High-rise fallback (≥13 floors/≥39 m)
8. [DONE] Water z-fighting fix, Chaikin shore smoothing, dark water + city reflection, level restored to `waterLevel`
9. [TODO] Manual browser visual/FPS checks: `trees-night-glow` task 5.3 (trees density/species, night pools/windows/landmarks, day↔night, layers, FPS); `series-facade-details` task 5.3; archive OpenSpec changes after confirmation
10. [TODO] Watch for remaining visual feedback on water reflection brightness/shoreline after level restore (dev server at `http://127.0.0.1:5173/`, reload with Ctrl+F5)

---

## Summary Metadata
**Update time**: 2026-12-19T15:58:12.665Z
