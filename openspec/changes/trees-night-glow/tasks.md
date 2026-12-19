# Tasks

## 1. Генеративный слой деревьев

- [x] 1.1 Создать `scripts/verify-vegetation.mjs` с синтетической картой (здания, вода, дороги с шириной, рельеф) и проверить базовые инварианты `Vegetation.populate`: детерминированность, лимит экземпляров, отсутствие деревьев в `FootprintIndex`, бюджет треугольников.
- [x] 1.2 Реализовать в `src/city/Vegetation.js` пространственный индекс сегментов дорог (`distanceToRoad` с учётом `width/2`) и сетку минимальных дистанций между стволами; проверить `node scripts/verify-vegetation.mjs` (деревья не на проезжей части, минимальная дистанция соблюдена).
- [x] 1.3 Реализовать три низкополигональные породы (`broadleaf`, `poplar`, `conifer`) с отдельными thin-instance мешами ствола и кроны, разбросом масштаба/поворота и посадкой на `terrainData`; проверить `node scripts/verify-vegetation.mjs` (3 породы, ствол/крона разными материалами, высота по рельефу, ≤6 thin-instance мешей).
- [x] 1.4 Реализовать три детерминированных прохода размещения: уличные аллеи вдоль `roadPaths`, дворовое озеленение вокруг массовых жилых записей, фоновый rejection sampling; проверить `node scripts/verify-vegetation.mjs` (детерминизм повторного запуска, запреты здания/вода/дорога, лимиты `streetTarget`/`yardTarget`/`maxTrees`, отсутствие наложений).
- [x] 1.5 Передать `roadNetwork?.paths` и `records` из `CityBuilder.build()` в `Vegetation.populate`; проверить `node scripts/verify-scene.mjs` (полный город: `vegetation.positions` вне футпринтов, бюджет) и `node scripts/verify-layers.mjs` (скрытие/показ слоя `vegetation` без перезагрузки).
- [x] 1.6 Замерить полный город (число деревьев, треугольники, время сборки), зафиксировать дефолтные лимиты и задокументировать параметры/бюджет в JSDoc и `docs/` вместе с `scripts/verify-vegetation.mjs` и `scripts/verify-scene.mjs`, подтверждающими бюджет.

## 2. Контроллер ночного свечения и синхронизация со светом

- [x] 2.1 Создать `src/environment/NightGlow.js` (JS + JSDoc): `registerMaterial(material, kind)`, `registerMesh(mesh)`, `setNight(night)`, `materials`/`meshes`, размораживание динамических материалов и переключение видимости мешей; проверить синтетическим тестом в `scripts/verify-lighting.mjs` (день → меши выключены/эмиссия 0; ночь → включены; повторный день→ночь→день; frozen-материал размораживается и обновляется).
- [x] 2.2 Встроить `NightGlow` в `CityBuilder` (создание, возврат `city.nightGlow`), `LightingManager.updateSunPosition()` (вызов `city.nightGlow.setNight(night)` после `_setLamps`) и `main.js` (добавить материалы `nightGlow` в `dynamicMaterials` шага заморозки); проверить `node scripts/verify-lighting.mjs` (цикл ночь→день, замороженный материал здания, отсутствие новых `PointLight` в сцене) и `node scripts/verify-scene.mjs`.

## 3. Ночные огни уличных фонарей

- [x] 3.1 В `src/city/StreetLights.js` сохранить позиции/ширину ламп и добавить два thin-instance меша свечения (световое пятно на земле/дороге и ореол лампы) с процедурными аддитивными `RawTexture`-материалами; зарегистрировать материалы/меши в `NightGlow`, парент к `layers.streetLights`, `isPickable = false`; проверить новым `scripts/verify-night-glow.mjs` (число инстансов пятен/ореолов совпадает с числом фонарей в пределах cap, 2 дополнительных меша, материалы аддитивные, нет `PointLight`).
- [x] 3.2 Убедиться, что пятна/ореолы скрываются днём и при скрытии слоя `streetLights`, а при отсутствии дорог/фонарей слой не создаётся; проверить `node scripts/verify-night-glow.mjs` и `node scripts/verify-layers.mjs`.

## 4. Светящиеся окна и входы домов

- [x] 4.1 Добавить в `src/city/series/detailMaterials.js` динамический материал `windowGlow` (unlit-аддитивный, `disableLighting`, additive blending, `disableDepthWrite`, генеративная 2×2 `RawTexture` оттенков, без `freeze()` при `dynamic: true`); проверить в `scripts/verify-series-details.mjs` свойства материала и его изменяемость в ночном режиме.
- [x] 4.2 В `src/city/series/SeriesDetailBuilder.js` (`addOpenings`) добавить детерминированный выбор lit-окон и входных фрамуг (`seriesHash01` с учётом id/ребра/байка/этажа), квады `windowGlow` перед стеклом позади рамы, для `full` и `silhouette`, без свечения в `off`; проверить `node scripts/verify-series-details.mjs` (наличие класса в full/silhouette, отсутствие в off, доля lit в заданных пределах, прирост бюджета треугольников).
- [x] 4.3 Зарегистрировать `windowGlow`-батчи в `NightGlow` при создании, пересборке тайлов (`rebuildTileWithout`) и извлечении/редактировании зданий (`detachRecord`/дочерние detail-меши); проверить `node scripts/verify-series-details.mjs` (picking/Edit Mode/пересборка с классом `windowGlow`) и `node scripts/verify-edit-mode.mjs`.
- [x] 4.4 Проверить скрытие светящихся окон вместе со слоем `buildings` и полный цикл освещения с новыми материалами; проверить `node scripts/verify-night-glow.mjs`, `node scripts/verify-lighting.mjs`, `node scripts/verify-layers.mjs`.

## 5. Документация и интеграционная проверка

- [x] 5.1 Обновить документацию проекта (README/`docs/`): параметры генеративного слоя деревьев (категории посадки, породы, лимиты), ночное свечение (фонари/окна, отсутствие `PointLight`, синхронизация с `LightingManager`, динамические материалы не замораживаются) и команды проверок.
- [x] 5.2 Прогнать полный набор проверок: `node scripts/verify-vegetation.mjs`, `node scripts/verify-night-glow.mjs`, `node scripts/verify-lighting.mjs`, `node scripts/verify-series-details.mjs`, `node scripts/verify-scene.mjs`, `node scripts/verify-layers.mjs`, `node scripts/verify-edit-mode.mjs`, `npm run build` — все должны завершиться без ошибок.
- [ ] 5.3 Ручная браузерная проверка: плотность/разнообразие деревьев и их отсутствие на дорогах/в зданиях, ночные пятна и ореолы фонарей, светящиеся окна/входы серийных МКД, переключение день↔ночь (включая возврат в день), скрытие слоёв и FPS в ночном режиме.

## Workflow follow-up

- Archive the change after implementation and browser visual/FPS check are complete.
