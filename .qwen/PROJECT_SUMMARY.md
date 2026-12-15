# Project Summary

## Overall Goal
Transform the "3D Omsk" Babylon.js prototype from a procedural test grid into an interactive 3D model of real Omsk built from OpenStreetMap data, with high-detail procedural landmark models — managed through the OpenSpec spec-driven workflow.

## Key Knowledge

**Stack & commands**: Babylon.js 7.54.3 (ES6 `@babylonjs/core`), Vite 5, plain JS modules (`"type": "module"`), earcut ^2.2.4. Commands: `npm run dev` (port 5173), `npm run build`, `node scripts/verify-*.mjs`. No test framework — verification is headless NullEngine scripts + build + user browser walkthroughs. UI/comments/artifacts in Russian.

**Environment pitfalls (Windows/cmd.exe)**:
- Complex `node -e` one-liners get corrupted (silently wrong results!) — write temp `.cjs`/`.mjs` scripts under `.qwen/tmp/`, run, delete; re-verify surprising numbers.
- Vite dev server holds directory handles → `move` of watched dirs fails with "Отказано в доступе"; stop the dev server before archiving/moving OpenSpec dirs.
- Avoid stray non-Russian glyphs slipping into artifact text (happened twice; fixed).

**Data facts** (`public/data/`): `omsk_buildings.geojson` = 25,537 buildings (25,534 Polygon + 3 MultiPolygon as single multi-part records; 1 LineString `building=no` excluded), 39 with holes, extent ~9.8×7.9 km, 5,301 with `building:levels`, 13,124 with addresses, 510 named. `omsk_roads.geojson` = 58,003 features (ALL highway classes — code filters to arterial only per spec). `omsk_water.geojson` = 633 features (503 water polygons). Overpass returns whole ways/relations (Irtysh spans ~62×84 km) → clipping to city bounds required (`src/city/clip.js`; road clip window inset 6 m for ribbon half-width).

**Architecture decisions (design D1–D10 of archived change)**:
- Projection: local equirectangular from bbox centroid, 1 unit = 1 m, **north=+Z, east=+X** (`z = +(lat-lat0)*110574`). Sign matters: any axis inversion mirrors the map AND flips ExtrudePolygon wall normals inward (Babylon `_addSide` derives normals from ring winding sign; OSM outer rings are CCW in lon/lat).
- Heights: `height` tag > `building:levels`×3 m > type fallback (detached/house/yes→2, apartments→5, garages/shed/roof→1, retail/office/service/commercial→3 floors), deterministic ±10% jitter hashed from OSM id.
- Rendering: buildings merged into ~1 km tiles per material category (238 tile meshes), picking via `faceId → record` binary search over triangle ranges (`CityBuilder.resolveFace`); freezeWorldMatrix; chunked async build with loader progress.
- Z-fighting fix: `material.useLogarithmicDepth = true` on ALL materials (per-material in Babylon 7, NOT scene-level; applied in main.js via unfreeze→set→freeze loop); ground y=0, roads y=0.15, water y=0.3; water opaque (alpha=1) because export polygons overlap.
- Camera: ArcRotate alpha=-π/2, FOV 1.0, overview radius 12000/beta 0.6, maxZ 20000, upperRadiusLimit 15000 — all 238 tiles fit frustum. Headless camera tests MUST call `scene.updateTransformMatrix()` (stale matrix makes frustum checks vacuous).
- Vegetation: 6000 thin-instance trees, rejection sampling via `FootprintIndex` (uniform grid + ray-casting PIP), excludes building footprints AND water polygons; seeded mulberry32 RNG.
- Landmarks: 12 curated (matched by name in `src/data/landmarks.js`), procedural parametric models in `src/city/landmarks/{parts,models,LandmarkFactory}.js`, keyed by OSM id in `LANDMARK_MODELS`; excluded from tiles; one merged mesh each (multiMultiMaterials), 2004–5528 triangles; placed at **footprint center** (bbox in main-axis frame — vertex-average record centroid is offset up to ~8 m for irregular polygons; spec/design updated accordingly); orientation = longest footprint edge angle, `rotation.y = -angle`; curated heights override `record.height` (Uspensky 62 m, Drama Theatre 28 m, etc.); Picker resolves `metadata.landmark` directly; markers at `record.height + 14`.
- MergeMeshes requires identical vertex attribute sets — custom VertexData needs UVs added.

**OpenSpec workflow**: root `D:\3D Omsk\openspec`, schema spec-driven, no store. Skills used: explore → propose → apply → archive (+sync-specs inline). Artifacts in Russian with SHALL/WHEN/THEN keywords; scenarios need exactly `####`. Archive target naming `YYYY-MM-DD-<name>`; sync creates main specs from ADDED-only deltas; `openspec validate --specs` after sync.

## Recent Actions
- **real-osm-city change: ARCHIVED** at `openspec/changes/archive/2026-12-13-real-osm-city/` (23/23 tasks). 4 main specs synced to `openspec/specs/` (city-data 5 reqs, city-rendering 5, roads-water 3, search-poi 5; validate passed). Included fixes found during browser review: map mirroring + inward walls (projection Z-inversion removed), water flicker (log depth + opaque water + layer offsets), overview preset not framing whole city (FOV/radius retuned), trees in river (water added to collision index).
- **landmark-models change: IMPLEMENTED, 8/9 tasks** (`openspec/changes/landmark-models/`, valid). All 12 detailed procedural models built and verified: `scripts/verify-landmarks.mjs` passes (coverage 12/12, ≥2000 tris each, balance 25,525 tiles + 12 = 25,537, placement at footprint centers, picking 12/12, markers above models, layers/day-night). Regression: verify-data/verify-scene/verify-layers/verify-loader all pass; `npm run build` passes.
- Iterative fixes during landmark apply: UV attribute merge error; triangle-count shortfalls (Arlekin 1516→2056, Holy Cross 1676→2180, Dostoevsky 1240→2004 via window frames/fence/trim details); placement switched from record centroid to footprint center (spec scenario + design D3 updated); theatre steps protrusion reduced.
- Dev server running in background (**bg_3c9e368d**, http://localhost:5173/) for the user's visual confirmation.
- Project memories updated: `osm-migration-scope.md` (archived), `landmark-models-scope.md` (implemented 8/9).

## Current Plan
1. [DONE] Explore + decide OSM migration scope (buildings + arterial roads + Irtysh; procedural grid removed; vegetation procedural with collision checks)
2. [DONE] real-osm-city: planning, phase 1 (buildings pipeline), phase 2 (roads/water/streetlights), visual-bug fixes, user confirmation, spec sync, archive
3. [DONE] landmark-models: propose (procedural models, all 12 curated, OpenSpec change) + apply tasks 1.1–4.2 (parts library, 12 models, factory, CityBuilder/Picker/DayNightCycle integration, verify-landmarks + full regression + build)
4. [IN PROGRESS] landmark-models task 5.1: user browser walkthrough at http://localhost:5173/ — confirm recognizable silhouettes (cathedral domes, Drama Theatre portico), click→card+flyTo, search, markers above models; user may request per-model parameter tweaks in `models.js` (stylized approximations, no photo references)
5. [TODO] After user confirmation: mark 5.1 done, then archive landmark-models (stop dev server first; sync new `landmark-models` capability spec to main specs; target `2026-12-13-landmark-models`)
6. [TODO] Deferred future work (explicitly out of scope, needs new changes): minor/residential roads from OSM (already present in roads export, filtered out), full OSM vegetation, per-building night windows, glTF landmark assets/textures/interiors

---

## Summary Metadata
**Update time**: 2026-12-13T19:38:00.345Z
