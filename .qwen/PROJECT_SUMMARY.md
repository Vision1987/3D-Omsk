# Project Summary

## Overall Goal
Transform the "3D Omsk" Babylon.js prototype from a procedural test grid into an interactive 3D model of real Omsk built from OpenStreetMap data — with high-detail procedural landmarks and a 3D building editor (Edit Mode) that exports back to valid GeoJSON — managed through the OpenSpec spec-driven workflow.

## Key Knowledge

**Stack & commands**: Babylon.js 7.54.3 (ES6 `@babylonjs/core`), Vite 5, plain JS modules (`"type": "module"`), earcut ^2.2.4. Commands: `npm run dev` (port 5173), `npm run build`, `node scripts/verify-*.mjs` (6 scripts: data, scene, layers, loader, landmarks, edit-mode). UI/comments/artifacts in Russian. No new dependencies added by map-edit-mode (GizmoManager/PointerDragBehavior included in core).

**Environment pitfalls (Windows/cmd.exe)**:
- Complex `node -e` one-liners get silently corrupted — write temp `.mjs` under `.qwen/tmp/`, run, delete.
- Vite dev server holds directory handles → stop it before archiving OpenSpec dirs (find PID via `netstat -ano | findstr :5173`, `taskkill /PID <pid> /F`).
- Stray non-Russian glyphs slipped into artifacts several times (CJK/Cyrillic-Latin mixes) — always re-scan artifacts with grep after writing.
- Node lacks `PointerEvent` — polyfill needed for `scene.simulatePointerDown/Move/Up` in headless scripts.
- Real-browser tests: Edge at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`; puppeteer-core can be installed temporarily via `npm install --prefix .qwen/tmp/browser-test`; launch with `--enable-unsafe-swiftshader` for WebGL; `puppeteer clickCount:2` does NOT trigger Babylon's time-based double-click (use two fast clicks); temporary `window.__debug` hook can be added to main.js for probing then removed.
- NullEngine `simulatePointer*` cannot catch DOM-level UI bugs (e.g. class-selector collisions) — real-browser verification is essential for UI wiring.
- Babylon double-click detection requires an observer on `onPointerObservable` (mask -1 works); `POINTERPICK` fires only on mesh hit; `POINTERTAP` fires always (incl. empty ground where `ground.isPickable=false`).

**Core architecture (from archived real-osm-city + landmark-models changes)**:
- Projection (`src/data/projection.js`): local equirectangular from bbox centroid, 1 unit = 1 m, **north=+Z, east=+X**, `kx = 111320·cos(lat0)`, `kz = 110574`; now also `unproject(x,z) → [lon,lat]` on same constants (round-trip error ~2.75e-10 m), `kx/kz` exported.
- Heights: `height` > `building:levels`×3 m > type fallback, deterministic ±10% jitter from OSM id.
- Rendering: 25,537 buildings in ~238 merged tiles (`CityBuilder._buildTile` → `_mergeCategory`), picking via `faceId → record` (`CityBuilder.resolveFace`), freezeWorldMatrix, chunked async build. `CityBuilder.build()` result now also includes `builder: this` and `projection`.
- Z-fighting: `material.useLogarithmicDepth = true` on ALL materials (applied in main.js unfreeze→set→freeze loop); ground y=0, roads y=0.15, water y=0.3.
- Camera: ArcRotate alpha=-π/2, FOV 1.0, maxZ 20000; headless camera tests need `scene.updateTransformMatrix()`.
- Landmarks: 12 curated, `LANDMARK_MODELS` keyed by OSM id, one merged mesh each, placed at footprint center, `rotation.y = -angle`, curated heights; marker at `record.height + 14`.
- **records = source of truth** for edit mode; each record has `record.feature = f` (original GeoJSON feature) for lossless export; `recomputeGeometry(record)` in buildingModel.js recalculates area/centroid.

**Edit Mode architecture (map-edit-mode change)**:
- `src/edit/MapEditorManager.js` — orchestrator: `enterEdit/exitEdit/selectRecord/setTool`, `applyHeight/applyLevels/applyType/applyName`, `moveVertex/endVertexEdit`, `syncTransform`, `drawAddPoint/drawFinish/drawCancel`, `exportGeoJSON`, `dispose`. State: `mode` (view/edit), `tool` (select/vertex/transform/draw), `selected`, `dirty: Set<id>`, `standalone: Map<id, Mesh>`, `_nextNewId` (negative ids `way/-1`, `way/-2`…).
- Editable meshes are **centered** (`BuildingFactory.createEditableMesh`): geometry relative to centroid, `position = (centroid.x, height, centroid.z)` — so Y-rotation pivots around building center, not city center.
- Tile extraction: `CityBuilder.rebuildTileWithout(tileMesh, excludeIds)` (dispose old tile, rebuild without record, new starts/records) + `detachRecord(record)` (returns landmark mesh as-is or creates centered editable mesh with `metadata = { record, editable: true }`).
- `Picker`: `isSelectableMesh` static predicate includes `metadata?.editable`; `resolvePick(pick)` testable; `setOverlaysEnabled(bool)`; in edit mode manager owns highlight (overlay via `factory.createOverlay`).
- Gizmo: `GizmoManager` created lazily; position X/Z only (yGizmo + plane gizmos disabled), rotation Y only; camera `detachControl/attachControl(canvas,true)` on drag start/end; `syncTransform` applies Δposition to all rings + centroid and Δrotation via `Matrix.RotationY`; landmark meshes `unfreezeWorldMatrix()` on attach (they were frozen).
- Vertex markers: spheres diameter 2 at y=0.4 in every ring (holes + MultiPolygon parts), closing duplicate (first==last) skipped; `PointerDragBehavior` with `dragPlaneNormal` up, **`startAndReleaseDragOnPointerEvents = false`** — manager's own pointer observer does targeted pick (`metadata.vertexMarker`) and calls `behavior.startDrag(pid, ray, pickedPoint)` after setting `behavior._activeDragButton = event.button` (else first POINTERMOVE releases drag); uses `evt.dragPlanePoint` (not marker.position which lags), `dragDeltaRatio = 1`; validation: `signedArea ≠ 0` + `isSimpleRing` (O(n²) pairwise test in `src/edit/ringUtils.js`), rollback on invalid; closed-ring closure maintained.
- Draw: analytic raycast via `scene.createPickingRay` + `ray.intersectsPlane(Plane(0,1,0,0))`; observer listens `POINTERTAP` (not POINTERPICK) + `POINTERDOUBLETAP` finishes; min 3 vertices (dedupe consecutive points); CCW normalization; preview = LinesMesh + spheres; Esc cancels; `drawOptions = { building, height }`.
- Attributes: height exact without jitter, `floors = max(1, round(h/3))`, levels → `height = levels·3`, `applyType` re-categorizes via `categorize()` and rebuilds mesh with new material; landmarks: `isHeightEditable=false`, `setTool('vertex')` returns false; `Markers.updatePosition(record)` moves POI marker x/z (baseY unchanged).
- Export (`src/edit/geojsonExport.js`): `exportBuildings(records, projection, dirty)` → full FeatureCollection (~25,537 + new); untouched features keep original geometry+properties; edited: cloned original properties + applied `height`/`building:levels`/`building`/`name`; geometry via unproject, closure, RFC 7946 winding (outer CCW, holes CW in lon/lat), ≥4 positions, MultiPolygon when >1 part; `validateGeometry` throws with record id; `downloadGeoJSON(fc, 'omsk_buildings_edited.geojson')` Blob download.
- UI: `index.html` — `#edit-toggle` (class `filter-chip` for style only), `#edit-toolbar` (select/vertex/transform/draw/export/exit + `#edit-status`), `#edit-panel` (id/building/height+slider/levels/name), separate `#draw-panel` (draw-building, draw-height, draw-finish, draw-cancel). `src/edit/EditPanel.js` wires fields to manager; disables vertex/height controls for landmarks; `SearchFilter` now selects chips strictly within `#filter-chips` (the toggle must NOT be picked up as a category chip) and has `refresh()`.
- main.js integration: picker callbacks route clicks to `manager.selectRecord(record)` in edit mode (no flyTo), else SidePanel+flyTo; `onModeChange` toggles classes + `editPanel.setMode`, hides sidePanel; `onSelect/onDeselect` show/hide EditPanel; `onRecordsChanged` → `editPanel.updateStatus()` + `searchFilter.refresh()`.

**Critical bugs found & fixed during implementation** (all documented in design.md):
1. Default scene pick at vertex markers hits building walls (markers occluded) → targeted pick + manual startDrag.
2. Manual `startDrag` needs `_activeDragButton` set; marker.position lags → use `dragPlanePoint`.
3. Draw listened `POINTERPICK` which never fires over empty ground → `POINTERTAP`.
4. **Root cause of "ничего не работает"**: `#edit-toggle` had `filter-chip` class → SearchFilter treated it as a category chip → `activeCategory=undefined` → all buildings filtered out → `picker.selectableIds` empty → no selection/vertices/gizmo. Fixed by scoping selector to `#filter-chips .filter-chip`.
5. Draw options/finish buttons were inside hidden `#edit-panel` (no selection during draw) → moved to `#draw-panel`.
6. Test bug: triple-indexing GeoJSON coordinates (`coordinates[0][0][0]`) yields a number, not a vertex — indexing again gives NaN.

**OpenSpec workflow**: root `D:\3D Omsk\openspec`, schema spec-driven, no store. `openspec validate "<name>"` (positional arg, not `--change`). Archive target naming `YYYY-MM-DD-<name>`; sync via `openspec-sync-specs` skill inline (agent-driven merge: ADDED → new main spec incl. Purpose; MODIFIED → full requirement block replaces existing; run `openspec validate --specs` after). Artifacts in Russian with SHALL/WHEN/THEN, scenarios with exactly `####`.

## Recent Actions
- **map-edit-mode change: ARCHIVED 2026-12-15** at `openspec/changes/archive/2026-12-15-map-edit-mode/` (16/16 tasks, user confirmed «всё работает, архивируй»).
  - Proposal/specs (new `map-editing` capability + MODIFIED deltas for `city-rendering`, `city-data`, `search-poi`)/design D1–D10/tasks created and validated.
  - All 16 tasks implemented; headless verify-edit-mode.mjs covers sections 1.1–10 (unproject round-trip, record.feature, tile extraction, picker editable, manager lifecycle, gizmo X/Z+Y + syncTransform 20 m/30°, landmarks guard + marker follows, vertex markers + rebuild + closure, ring validation rollback, height/levels/type/name, draw + negative ids + CCW, export 25,539 features + untouched identical + validation gate, full pointer-flow regression with PointerEvent polyfill).
  - User reported twice that nothing works in browser; diagnosed via Node simulatePointer* then real Edge headless (puppeteer-core) probes; fixed 3 pointer-flow bugs + radio button/chip collision + draw panel placement (see above); verified full flow in real browser (selection, vertex drag, gizmo drag, draw via button AND real double-click, height).
  - All 6 verify scripts + `npm run build` pass after fixes.
  - User confirmed: «всё работает, архивируй».
  - Archive completed: task 9.2 marked `[x]` (16/16); dev server stopped (PID 3892 `taskkill /F`); inline sync via `openspec-sync-specs` — created `openspec/specs/map-editing/spec.md` (Purpose + 11 ADDED requirements), replaced MODIFIED requirement blocks in `city-rendering` (added scenario «Здание, извлечённое для редактирования»), `city-data` (added «Round-trip координат» + «Обратное преобразование в пределах выгрузки»), `search-poi` (added «Маркер после перемещения лендмарка»); no delta headers left; `openspec validate --specs` → 5/5 passed; `move openspec\changes\map-edit-mode openspec\changes\archive\2026-12-15-map-edit-mode` done; only `landmark-models` remains active.
- Project memory `edit-mode-scope.md` updated → ARCHIVED 2026-12-15 (16/16, specs synced).

## Current Plan
1. [DONE] real-osm-city: archived 2026-12-13 (`openspec/changes/archive/2026-12-13-real-osm-city/`), 4 main specs synced.
2. [DONE] landmark-models: implemented 8/9 tasks (task 5.1 browser confirmation still pending — user has not yet confirmed landmark silhouettes).
3. [DONE] map-edit-mode implementation + browser fixes + user confirmation.
4. [DONE] map-edit-mode archived 2026-12-15 at `openspec/changes/archive/2026-12-15-map-edit-mode/`; main specs synced (new `map-editing` + MODIFIED in `city-rendering`, `city-data`, `search-poi`); `openspec validate --specs` 5/5 passed.
5. [DONE] Project memory `edit-mode-scope.md` updated → ARCHIVED 2026-12-15 (16/16, specs synced).
6. [TODO] landmark-models remains in-progress (8/9): user browser walkthrough of landmark models still awaited; archive separately as `YYYY-MM-DD-landmark-models` after confirmation (stop dev server first; sync `landmark-models` capability spec).
7. [TODO] Deferred future work (out of scope for both changes, needs new OpenSpec changes): edit roads/water polygons; landmark vertex/height editing; vertex insert/delete on existing rings; undo/redo; object deletion; autosave/localStorage; minor/residential roads from OSM; full OSM vegetation; per-building night windows; glTF landmark assets.

---

## Summary Metadata
**Update time**: 2026-12-15T20:09:31.911Z
