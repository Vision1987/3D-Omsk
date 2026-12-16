# Project Summary

## Overall Goal
Повысить реалистичность 3D-города Омска (Vite + Babylon.js, OSM-выгрузка): массово текстурировать здания PBR-материалами (кровли — по распознанным цветам снимков Esri World Imagery, фасады — по OSM-типу/этажности/кровле), с окнами на фасадах, скатными крышами и ручным выбором материалов в Edit Mode.

## Key Knowledge

**Стек и команды**
- Node/Vite 5, Babylon.js 7.54, earcut; статическое приложение без бэкенда, внешние API на рантайме не используются.
- Python 3.11 + Pillow + NumPy для офлайн-обработки снимков.
- Сборка: `npm run build`; dev-сервер запускался в фоне (`npm run dev`, localhost:5173).
- Headless-проверки в `scripts/verify-*.mjs` (NullEngine): `textures-catalog`, `material-rules`, `facade-geometry`, `texturing`, `edit-mode`, `edit-panel`, `texture-export`, `roof-recognition`; также `verify-scene`, `verify-landmarks`, `verify-layers`, `verify-data`, `verify-loader`.
- OpenSpec change `building-texturing` (`openspec/changes/building-texturing/`): proposal, design, specs (`building-texturing`, delta `map-editing`), tasks — 17/18 закрыты, открыта только 6.3 (визуальная браузерная проверка/FPS ≥ 30). `openspec validate building-texturing --strict` проходит. После проверки 6.3 change нужно архивировать и синхронизировать спеки.
- В этом Windows-shell сложные `node -e` ломаются — писать временные скрипты в `.qwen/tmp/` и удалять их после.

**Каталог материалов (`public/textures/`)**
- 28 материалов: **16 фасадов** (лимит пользователя «не более 20») и **12 кровель**. Источник ambientCG, CC0, 1K-карты (albedo, normal, roughness, ao, скалярный metallic) + опциональный `tint` (#RRGGBB, умножает albedo).
- Генерация: `node scripts/fetch-textures.mjs` (материалы ambientCG, повторный запуск пропускает существующие, формирует `manifest.json`); 8 новых фасадов — tint-варианты с `reuse` базовых карт.
- **Окна:** `python scripts/add_windows.py` создаёт `albedo_windows.jpg` / `roughness_windows.jpg` для 8 базовых фасадов (стили classic/panel/brick/wood/glass/metal), сетка фасадов 3×3 м; после генерации перезапустить `fetch-textures.mjs` — манифест переключится на оконные карты. `MaterialCatalog` кэширует текстуры.
- Кровельная палитра под Esri-снимки Omsk: `roof_tiles` (серая), `roof_tiles_dark`, `roof_tiles_red`, `roof_tiles_terracotta`, `roof_tiles_brown`, `roof_flat`, `roof_flat_light`, `roof_flat_dark`, `roof_metal` (серебро), `roof_metal_blue` (tint), `roof_metal_green`, `roof_metal_dark_green`.
- Фасады: `facade_plaster` (+ `_white/_beige/_yellow`), `facade_brick` / `facade_brick_dark`, `facade_panel` (+ `_light/_blue`), `facade_concrete` (+ `_light`), `facade_metal` (+ `_blue`), `facade_wood`, `facade_glass` (+ `_blue`).
- `MaterialCatalog` (fallback при отсутствии манифеста/карт, валидация манифеста, правил-массивов и tint), `manifest.json` с `rules.facade`/`rules.roof` (значение — id или взвешенный массив, выбор детерминирован FNV-хешем `id:channel`).

**Распознавание по снимкам Esri World Imagery**
- Кровли: `python scripts/recognize_roofs.py` — ArcGIS REST `export` (World_Imagery, Web Mercator, z17, чанки 2048px, параллельно, кэш `.qwen/tmp/roof-recognition/`), маска футпринта с исключением дворов + эрозия, до 24 точек, медианный RGB→HSV→один из 12 материалов с учётом группы (private/flat/industrial); порог зелёного повышен до насыщенности 0.34. Результат — sidecar `public/data/omsk_roofs.json`: 25 315 / 25 537 зданий, 222 низкой уверенности, ~2.1 МБ.
- Фасады: `node scripts/recognize_facades.mjs` → `public/data/omsk_facades.json` (25 537 зданий, все 16 фасадов). Эвристика по распознанной кровле, OSM-тегу `building:material`, типу, этажности (`building:levels` или `height/3`) и площади футпринта: массовая застройка = `apartments/residential/dormitory` или `yes` с этажностью ≥4 / площадью ≥350 м²; 9+ эт. — панельная палитра, 5–8 эт. — кирпич/штукатурка при тёплой черепичной кровле иначе панель/бетон, 2–4 эт. — кирпич/штукатурка, `yes` без этажности, но крупный — панель. `basis` сохраняется.
- Приоритет резолвера (`src/city/materialResolver.js`): ручной выбор в Edit Mode (`*Override`) → распознанный материал (`recognizedFacadeMaterial` / `recognizedRoofMaterial`) → `building:material`/`roof:material` → правило типа → категория → default. Лендмарки (`LANDMARK_MODELS`) не получают массовые материалы и распознавание.
- `src/data/OsmLoader.js`: `loadRoofRecognition`, `loadFacadeRecognition` (при 404/ошибке → null, приложение работает по правилам); `src/main.js` грузит оба sidecar параллельно с GeoJSON до построения города; `buildingModel.js` — `applyRoofRecognition`, `applyFacadeRecognition` и поля `recognized*`; `MapEditorManager` создаёт новые здания с пустыми recognized-полями.

**Геометрия и рендер**
- `BuildingFactory`: раздельные стены с метрическими UV (u по периметру / tileWidth, v по высоте / tileHeight; нормали наружу, дворы внутрь) и крыша (планарные UV в метрах, earcut, дырки). Editable-меш = центрированный меш стен с дочерним мешем крыши.
- Скатные крыши: вальмовая/пирамидальная для выпуклых 4-угольных футпринтов без дырок (`_appendHipRoof`): высота 0.32×ширина (1–4.5 м), при L ≤ 1.08×W — пирамида. Условия: распознанный `roof_tiles*` при floors ≤6 и height ≤18 м; распознанный металл (`roof_metal*`) только для малоэтажных типов ≤3 этажей и площади ≤500 м². Плоские материалы и сложные футпринты — плоские крыши.
- `CityBuilder`: материальные бакеты «тайл × материал» (стены/крыши отдельно), picking через `resolveFace` и `metadata.starts/records`; `detachRecord` удаляет запись из обоих бакетов; ~1264 тайловых меша на 25 525 обычных зданий (рост draw call — потенциальная просадка FPS).
- Edit Mode: в `index.html`/`EditPanel` селекторы «Материал фасада»/«Материал кровли» с «Авто — <текущий материал>», для лендмарков отключены; `MapEditorManager.applyFacadeMaterial/applyRoofMaterial` меняют материал без перестройки геометрии, сохраняют override при смене типа.
- Экспорт GeoJSON: при ручном override пишется `building:material`/`roof:material` (osmTag) и `omsk3d:facade_material`/`omsk3d:roof_material`; при «Авто» `omsk3d:*` удаляются, исходные OSM-теги сохраняются.

**Пользовательские предпочтения**
- Отвечает по-русски; интересуется типовой советской/позднесоветской застройкой Омска (серии 1-335, 1-464, 97, 121, Омск-90 и др.), уже получал полную таблицу серий и паки PBR-запросов.
- Ожидает, что текстуры/крыши соответствуют снимкам Esri World Imagery; готов давать ссылки на конкретные участки карты.

## Recent Actions
- [DONE] Change `building-texturing` спланирован (proposal/design/specs/tasks) и реализован; все headless-проверки и сборка проходят.
- [DONE] Каталог PBR-текстур ambientCG с манифестом, правилами и fallback; кровли перекрашены под Google Maps и затем Esri-снимки (12 материалов, включая зелёные/тёмно-зелёные/синие металлические).
- [DONE] Распознавание кровель по Esri World Imagery (25 315/25 537) → `omsk_roofs.json`; интегрировано в резолвер и загрузку, с тестом `verify-roof-recognition.mjs`.
- [DONE] Фасады: каталог расширен до 16 (tint-варианты с кэшем текстур), окна вшиты в текстуры (3×3 м сетка), `recognize_facades.mjs` → `omsk_facades.json`, приоритет в резолвере.
- [DONE] Скатные (вальмовые) крыши для подходящих 4-угольных футпринтов с распознанной черепичной/малоэтажной металлической кровлей.
- [DONE] Переклассифицирована массовая застройка: `building=yes` с этажностью ≥4 или площадью ≥350 м² теперь получает панель/бетон/стекло по этажности и кровле, а не частную кирпично-штукатурную палитру (sidecar перегенерирован, `npm run build` проходит).
- [DONE] Проверен участок карты 54.980041, 73.374211 (z15) по Esri и перебалансированы веса кровель для многоквартирных/коммерческих зданий.
- [NOTE] Dev-сервер запускался в фоне ранее; длительные операции (скачивание чанков, распознавание) лучше запускать с таймаутом/в фоне и удалять `.qwen/tmp/*` после.

## Current Plan
1. [DONE] Каталог текстур, окна, распознавание кровель и фасадов по Esri, скатные крыши, переклассификация массовой застройки.
2. [TODO] Задача 6.3: визуальная браузерная проверка на реальном GPU (близкий вид текстур/окон/скатных крыш, переключение слоёв, выбор/сброс материалов, смена типа, экспорт, FPS ≥ 30; при просадке — атлас/текстурный массив для уменьшения числа материалов на тайл).
3. [TODO] После проверки — архивировать `building-texturing` и синхронизировать основные спецификации (`openspec archive`/sync specs).
4. [TODO] Опционально: улучшить эвристику фасадов (например, использовать больше данных OSM/цветов снимков) и задокументировать `omsk_facades.json`/`recognize_facades.mjs` в README/design.md.

---

## Summary Metadata
**Update time**: 2026-12-16T21:21:24.281Z
