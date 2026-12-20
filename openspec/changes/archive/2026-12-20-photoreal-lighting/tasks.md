# Tasks

## 1. Зависимость, каркас и солнечная геометрия

- [x] 1.1 Добавить `@babylonjs/materials` версии `^7.54.3` в `package.json` и установить зависимость; проверить `npm ls @babylonjs/materials` (версия 7.54.x) и успешную сборку `npm run build`.
- [x] 1.2 Реализовать `src/environment/solarPosition.js`: чистую функцию `computeSunPosition(date, lat, lon)` по формулам NOAA/Meeus (азимут, высота, ENU-вектор на солнце для осей проекта восток=+X, север=+Z, высота=+Y) и создать `scripts/verify-lighting.mjs` с проверками полудня, золотого часа и ночи для Omsk (латитуда 54.98, долгота 73.37): конечные значения, солнце выше днём/ниже ночью, длина вектора ≈1, корректные направления по ENU; запустить `node scripts/verify-lighting.mjs`.
- [x] 1.3 Создать каркас `src/environment/LightingManager.js` на JS + JSDoc: JSDoc-типы конфигурации/результата солнца/пресетов, значения по умолчанию (Omsk, качество `balanced`), публичные методы `init`, `dispose`, `updateSunPosition`, `setDate`, `setTimeOfDay`, `applyPreset`, `setQuality`; проверить импорт и создание на NullEngine в `scripts/verify-lighting.mjs` и `npm run build`.

## 2. Небо и динамический IBL

- [x] 2.1 Реализовать небо на `SkyMaterial` (`@babylonjs/materials`): скайбокс-сфера в пределах `maxZ`, `infiniteDistance`, `backFaceCulling=false`, `fogEnabled=false`, параметры яркости/Рэлея/солнца и плавное ночное затемнение; предусмотреть fallback на процедурный градиент `Skybox.js`, если `SkyMaterial` недоступен. Проверить создание неба и fallback в `scripts/verify-lighting.mjs` и визуально на полудне/закате/ночи.
- [x] 2.2 Реализовать динамический IBL: `ReflectionProbe` (256 px, в renderList только небо), назначение `scene.environmentTexture` до первого рендера/заморозки материалов, обновление probe при смене времени/даты без пересоздания материалов и геометрии, масштабирование `scene.environmentIntensity` по высоте солнца. Проверить в `scripts/verify-lighting.mjs`, что environmentTexture/probe созданы, renderList содержит только небо, после `updateSunPosition` счётчик мешей/материалов не растёт; проверить отражения на стекле/металле в браузере.

## 3. Физическое солнце, CSM и атмосферная перспектива

- [x] 3.1 Синхронизировать солнце в `LightingManager`: `DirectionalLight` с `intensityMode = Light.INTENSITYMODE_ILLUMINANCE`, интенсивность в люксах по высоте солнца (полдень ~80–100 тыс. лк, низкое солнце ~3–15 тыс. лк, ночь 0), цветовая температура по высоте (нейтральная в зените, тёплая у горизонта, ночной холодный ambient), направление/позиция от ENU-вектора, синхронизация солнца на небе, ночной режим и эмиссия `mat_lamp`. Проверить в `scripts/verify-lighting.mjs`: режим интенсивности, порядок яркости/тепла для полудня, золотого часа и ночи, выключение солнца/включение фонарей ночью.
- [x] 3.2 Заменить одиночный `ShadowGenerator` на `CascadedShadowGenerator`: 4 каскада по умолчанию (3 в `balanced`/`low`), `lambda ≈ 0.85`, `shadowMaxZ` 4000–6000 м, `stabilizeCascades = true`, фильтрация PCF по умолчанию (PCSS как опция качества), кастеры `city.tileMeshes` и `city.landmarkMeshes`, приёмники — земля/дороги/вода/стены/крыши/лендмарки, отключение теней при солнце ниже горизонта; адаптировать существующие `verify-scene`/`verify-landmarks`. Проверить в `scripts/verify-lighting.mjs` создание CSM и его параметров, наличие кастеров/приёмников, обновление при смене времени; прогнать `node scripts/verify-scene.mjs` и `node scripts/verify-landmarks.mjs`.
- [x] 3.3 Реализовать атмосферную перспективу: `scene.fogMode = Scene.FOGMODE_EXP2`, плотность в диапазоне ~0.00012–0.00022 1/м, цвет тумана и `clearColor` из общего расчёта цвета горизонта/неба по времени суток, отключение тумана на скайбоксе. Проверить в `scripts/verify-lighting.mjs` режим/плотность/изменение цвета тумана для дня, золотого часа и ночи; визуально проверить ближний/дальний план в браузере.

## 4. Пост-обработка, интеграция и документация

- [x] 4.1 Перенести/настроить `DefaultRenderingPipeline` в `LightingManager` (без дублирования пайплайна в `SceneManager`, сохранив `SceneManager.pipeline`): ACES tone mapping (`TONEMAPPING_ACES`), экспозиция/контраст, лёгкий bloom (threshold ~0.85, weight ~0.2–0.25, scale ~0.5), виньетка, FXAA и MSAA `samples=4` при поддержке WebGL2. Проверить в `scripts/verify-lighting.mjs` наличие одного пайплайна с ACES/bloom/vignette/FXAA и настройками качества; визуально проверить белые фасады и небо на отсутствие пересветов.
- [x] 4.2 Подключить `SSAO2RenderingPipeline` с параметрами под метрический масштаб (`radius` ~1.5–2.5 м, `totalStrength` ~0.7–1.0, `base` ~0.1, `samples=16`, ограниченный `maxZ`), привязать к камере, предусмотреть флаг/пресет отключения при конфликте или просадке FPS. Проверить создание/настройки/отключение в `scripts/verify-lighting.mjs`; визуально убедиться в отсутствии грязных ореолов и шума у цоколя/карнизов.
- [x] 4.3 Интегрировать `LightingManager` в `SceneManager`/`DayNightCycle`/`main.js`: создание после `CityBuilder.build` и до включения `useLogarithmicDepth`/заморозки материалов, сохранение публичного контракта `DayNightCycle` (`init`, `setTimeOfDay`, `cycle`, `timeOfDay`, эмиссия `mat_lamp`), создание/обновление неба, IBL, CSM, тумана и пресетов `noon`/`goldenHour`/`night`, `dispose`. Проверить `node scripts/verify-lighting.mjs`, `node scripts/verify-scene.mjs`, `node scripts/verify-landmarks.mjs`, `node scripts/verify-edit-mode.mjs` и `npm run build`.
- [x] 4.4 Задокументировать публичный API `LightingManager` (JSDoc и краткий раздел в README/модуле) с примерами инициализации и вызовов для полудня, золотого часа и ночи, включая `updateSunPosition(date, lat, lon)` и `setTimeOfDay`; проверить, что примеры соответствуют реальным методам и `npm run build` проходит.

## 5. Интеграционная проверка

- [x] 5.1 Прогнать все headless-проверки (`node scripts/verify-*.mjs`) и `npm run build`; убедиться в коде возврата 0 и отсутствии ошибок в консоли.
- [ ] 5.2 Провести браузерную проверку на полудне, золотом часе и ночи: небо/IBL, астрономическое положение солнца, каскадные тени от улицы до обзора, туман на дальних планах, ACES/bloom/виньетка/SSAO2/FXAA, отсутствие пересветов, грязных ореолов и мерцания каскадов, переключение времени без перестройки геометрии/материалов, целевой FPS ≥ 30 у земли и на обзоре; зафиксировать результат.

## Workflow follow-up

- Архивировать change после прохождения проверок и синхронизировать основные спецификации.
