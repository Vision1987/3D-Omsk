# Tasks

## 1. DEM-пайплайн и локальная высотная матрица

- [x] 1.1 Добавить `scripts/prepare_terrain.py` (Python + Pillow/NumPy): вычислить bbox/диапазон тайлов Omsk, скачать AWS Terrarium `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (z13, кэш в системном temp вне репозитория), декодировать `height = (R*256+G+B/256)-32768`, сшить тайлы, пересчитать в локальную сетку 40 м в константах `createProjection`, сгладить (билинейная/бикубическая выборка + гауссиан/адаптивный фильтр), построить водную маску из `omsk_water.geojson`, определить `waterLevel`, опустить ложе под водой и сгладить берег, записать `public/data/omsk_terrain.json` с метаданными (`source`, `sourceUrl`, `attribution`, `zoom`, `bounds`, `cellSize`, `width/height`, `origin`, `waterLevel`, `heights`); проверить запуск, идемпотентность и валидность JSON.
- [x] 1.2 Добавить/расширить `scripts/verify-terrain.mjs` проверками математики: формула Terrarium на синтетических RGB, корректные `tileX/tileY` для Omsk, совпадение проекции с `createProjection`, конечные высоты/диапазон, наличие `waterLevel` и границ в `public/data/omsk_terrain.json`; запустить `node scripts/verify-terrain.mjs`.
- [x] 1.3 Задокументировать выбор источника (сравнение AWS Terrarium / Copernicus GLO-30 / SRTM / ALOS / OpenTopography), URL-шаблон, формулы декодирования/тайлов/проекции, формат файла и порядок пересборки в `docs/terrain.md`; проверить, что документ соответствует фактическим полям файла и командам скрипта.

## 2. Модель высот и меш рельефа

- [x] 2.1 Реализовать `src/data/terrain/TerrainData.js`: загрузка и валидация `omsk_terrain.json`, хранение `Float32Array` высот, `getElevationAt(x,z)` (билинейная/бикубическая интерполяция, clamp вне границ, защита от NaN) и `getElevationAtLatLon(lat,lon)` через проекцию; предусмотреть flat-fallback (`getElevationAt = () => 0`) при отсутствии/ошибке файла. Проверить в `scripts/verify-terrain.mjs`: интерполяция в узлах/между узлами, вне bbox, битый файл → fallback без исключения.
- [x] 2.2 Реализовать `src/city/Terrain.js`: построение индексированного меша рельефа по сетке 40 м (конфигурируемо), вершины `(x,h,z)`, индексы двух треугольников на ячейку, нормали через `VertexData.ComputeNormals`, UV по локальным границам, юбка/борт по периметру, материал с опциональным хук-подложки (`underlayUrl`), `receiveShadows`, `freezeWorldMatrix`, `dispose`, `getElevationAt`; проверить в `scripts/verify-terrain.mjs` число вершин/индексов, направление нормалей вверх, диапазон UV без зеркалирования, наличие юбки, отсутствие NaN и допустимое время построения.
- [x] 2.3 Интегрировать загрузку рельефа в `OsmLoader.js`/`main.js` и заменить `CityBuilder._createGround` на `Terrain` с flat-fallback при отсутствии DEM; проверить `node scripts/verify-terrain.mjs`, `node scripts/verify-scene.mjs` (без рельефа и с рельефом) и `npm run build`.

## 3. Привязка зданий, лендмарков и Edit Mode

- [x] 3.1 Обновить `BuildingFactory`/`CityBuilder`: вычислять `record.baseElevation` (минимум/выборка высот по футпринту), сдвигать стены/крышу/конёк на `baseElevation`, добавлять цокольный/фундаментный пояс ниже рельефа на склонах; посадить `LandmarkFactory`/лендмарки, маркеры, оверлеи и `CameraController.flyTo`/`SidePanel` на `baseElevation`. Проверить в `scripts/verify-terrain.mjs` синтетический склон (основание здания на рельефе, нет висения/NaN, число зданий не изменилось) и прогнать `verify-scene`, `verify-landmarks`.
- [x] 3.2 Обновить `MapEditorManager`: `createEditableMesh` использует `position.y = baseElevation`, `syncTransform`/перемещение пересчитывает высоту по новому X/Z, `applyHeight`/`applyType`/`moveVertex` сохраняют базу и обновляют оверлей/маркер, picking и экспорт GeoJSON не теряют X/Z; проверить `node scripts/verify-edit-mode.mjs` и `scripts/verify-terrain.mjs` (правка здания на склоне).

## 4. Привязка дорог, воды, зелени и фонарей

- [x] 4.1 Обновить `RoadNetwork`: разбивать длинные сегменты, сэмплировать `terrain.getElevationAt` на вершину + `ROAD_Y`, над водой не проваливаться ниже `waterLevel`; обновить `WaterLayer`: горизонтальная поверхность на `waterLevel + 0.05`, использование водной маски/сглаженного ложа из DEM. Проверить в `scripts/verify-terrain.mjs`, что вершины дорог повторяют рельеф в пределах допуска, а вода горизонтальна на `waterLevel`; прогнать `verify-layers`.
- [x] 4.2 Обновить `Vegetation` (thin instances `y = getElevationAt`), `StreetLights` (высота фонарей по рельефу/дорогам) и `Markers`/POI (база на рельефе); проверить в `scripts/verify-terrain.mjs`, что основания деревьев/фонарей/маркеров совпадают с высотой рельефа, а `verify-layers`/`verify-landmarks` проходят.

## 5. UV-подложка, оптимизация и интеграционная проверка

- [x] 5.1 Реализовать/задокументировать UV-хук подложки рельефа (спутниковая мозаика или цветной fallback, без рантайм-загрузки внешних тайлов), параметры кэша/LOD/упрощения плоских ячеек и замеры производительности в `docs/terrain.md`; проверить, что пример настройки подложки соответствует API `Terrain` и `npm run build` проходит.
- [x] 5.2 Прогнать все headless-проверки (`node scripts/verify-*.mjs`) и `npm run build`; убедиться в коде возврата 0 и отсутствии NaN/ошибок в консоли.
- [ ] 5.3 Провести браузерную проверку: рельеф Omsk, сглаженный берег Иртыша/овраги, посадка зданий, дорог, воды, зелени и фонарей, Edit Mode на склоне, flat-fallback без DEM, FPS ≥ 30 у земли и на обзоре; зафиксировать результат.

## Workflow follow-up

- Архивировать change после прохождения проверок и синхронизировать основные спецификации.
