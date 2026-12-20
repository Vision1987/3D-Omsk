# Design

## Context

См. `proposal.md` — Why. Текущее состояние и ограничения, которые формируют решение:

- Проект — Vite + Babylon.js 7.54.3 на **JavaScript + JSDoc** (TypeScript не настроен; по решению пользователя новый модуль пишем в конвенциях проекта).
- `SceneManager` создаёт `Engine` (WebGL2, antialias), `Scene`, базовый `HemisphericLight` и `DefaultRenderingPipeline`: `toneMappingEnabled = true` без явного ACES, `fxaaEnabled`, bloom (threshold 0.8, weight 0.3), dithering.
- `DayNightCycle` создаёт `DirectionalLight` с интенсивностью `1.2`, ставит позицию `(center.x, 8000, center.z)`, использует один `ShadowGenerator(2048)` с blur ESM и `refreshRate = REFRESHRATE_RENDER_ONCE`, добавляет кастерами `city.tileMeshes` и `city.landmarkMeshes`, переключает интенсивность/цвет по условным порогам `timeOfDay` и управляет эмиссией `mat_lamp`. `timeOfDay`: 0…1, 0.5 — полдень, ночь при `<0.2`/`>0.8`.
- `Skybox.js` — неиспользуемая заготовка: сфера 5000 м с `StandardMaterial` и плоским emissive-цветом.
- Камера `ArcRotateCamera`: радиус 20…15000 м, `maxZ = 20000`; сцена в метрах, ENU: восток = +X, север = +Z, высота = +Y (см. `projection.js`). Город ~10 × 8 км, ~25.5 тыс. зданий, слитых в ~1264 тайловых меша (стены/крыши + лендмарки).
- `@babylonjs/materials` в зависимостях отсутствует; `@babylonjs/core` 7.54.3 содержит `Light.INTENSITYMODE_ILLUMINANCE`, `CascadedShadowGenerator`, `SSAO2RenderingPipeline`, `ImageProcessingConfiguration.TONEMAPPING_ACES`.
- В `main.js` после сборки города всем материалам включается `useLogarithmicDepth` и вызывается `freeze()`; при смене освещения нельзя пересоздавать материалы/геометрию.

## Goals / Non-Goals

**Goals:**

- Собрать единый управляемый контур освещения: небо + динамический IBL, астрономическое солнце, CSM, экспоненциальный туман, ACES/bloom/SSAO2/FXAA/MSAA.
- Сохранить совместимость с текущим API времени суток, фонарями, тестами и производительностью городской сцены; работать офлайн без загрузки внешних HDRI.
- Дать JS+JSDoc API с примерами для полудня и золотого часа и понятной деградацией качества на слабом GPU.

**Non-Goals:**

- Перевод проекта на TypeScript и рефакторинг всего рендера.
- Реальные погодные эффекты (облака-частицы, дождь, снег), глобальное освещение/radiosity, новые источники света фонарей.
- Изменение геометрии/текстур зданий и данных OSM.

## Decisions

### D1. Модуль `LightingManager` на JS + JSDoc и совместимость с `DayNightCycle`

- Новый `src/environment/LightingManager.js` с JSDoc-типами (`@typedef` для конфигурации, результата солнца, пресетов) — владелец всего светового контура: солнце, небо, probe, CSM, туман, post-processing, эмиссия фонарей.
- `DayNightCycle` сохраняет публичный контракт (`init()`, `setTimeOfDay(t)`, `cycle()`, поле `timeOfDay`) как тонкая обёртка над `LightingManager`: существующие `main.js` и проверки (`verify-scene`, `verify-landmarks`) не ломаются. `LightingManager` создаётся в `DayNightCycle.init()` (или передаётся из `main.js` после сборки города, когда известны `city.tileMeshes`/`landmarkMeshes`).
- `SceneManager` сохраняет `engine`/`scene`; настройка `DefaultRenderingPipeline` переносится в `LightingManager` (или `SceneManager` делегирует её), чтобы не было двух конкурирующих пайплайнов. Старый `SceneManager.pipeline` остаётся ссылкой на созданный пайплайн для совместимости.
- `timeOfDay` 0…1 маппится на 24 часа локального времени Omsk (0.5 = полдень, 0.25/0.75 = утро/вечер, `<0.2`/`>0.8` = ночь); дополнительно доступен `setDate(date)` с произвольной датой/временем UTC и `updateSunPosition(date, lat, lon)`.

### D2. Небо и IBL

- Добавить зависимость `@babylonjs/materials` версии `^7.54.3` (в тон `@babylonjs/core`). `SkyMaterial` на сфере-скайбоксе (большой радиус в пределах `maxZ`, `backFaceCulling = false`, `infiniteDistance = true`, `fogEnabled = false`), параметры яркости/мю/Рэлея подобраны под городской день и плавно затемняются на закате/ночи.
- IBL: `ReflectionProbe('skyProbe', 256, scene, false)` (кубическая карта 256 px), в `renderList` только скайбокс (не город — дешевле и стабильнее), `probe.cubeTexture` назначается в `scene.environmentTexture`; генерация обновляется только при смене солнца/времени (`resetRefreshCounter`/`refresh`), не каждый кадр. При инициализации probe рендерится до первого кадра, чтобы материалы не пересоздавались после `freeze()`.
- `scene.environmentIntensity` привязан к высоте солнца (день ~1.0, сумерки ~0.35, ночь ~0.08–0.15), чтобы PBR-стекло/металл/мокрый асфальт отражали актуальное небо, но ночью не светились как днём.
- Fallback: если `@babylonjs/materials`/`SkyMaterial` недоступен при сборке, использовать существующий градиентный скайбокс (`Skybox.js`), сохраняя остальной контур; это фиксируется в проверке сборки.

### D3. Астрономическое положение солнца

- Реализовать в `LightingManager` (или `src/environment/solarPosition.js`) чистую функцию `computeSunPosition(date: Date, lat: number, lon: number) -> { azimuthDeg, elevationDeg }` по формулам NOAA/упрощённого Meeus: номер дня/дробный год, склонение, уравнение времени, часовой угол от UTC и долготы. Без `suncalc` и других тяжёлых библиотек; без атмосферной рефракции (или с малой поправкой у горизонта, если понадобится для заката).
- Система координат — ENU проекта: `east = +X`, `north = +Z`, `up = +Y`; вектор **на солнце**:
  `x = sin(az) * cos(el)`, `y = sin(el)`, `z = cos(az) * cos(el)` (азимут от севера по часовой). `DirectionalLight.direction = -sunVector`; позиция света для CSM — `city.center + sunVector * 6000` (в пределах камеры/города, не влияет на орбитальный frustum).
- `updateSunPosition(date, lat, lon)` обновляет: направление света, параметры `SkyMaterial` (солнце/небо), цвет и интенсивность света, `scene.environmentIntensity`, туман/clearColor, emissive фонарей, при необходимости тени; возвращает рассчитанные азимут/высоту/вектор для тестов и UI.
- Цветовая температура по высоте солнца: `>=30°` — нейтрально-белый (~6000–6500 K), `10–30°` — плавный переход к 4000–5000 K, `0–10°` — тёплый золотой/оранжевый (2500–3500 K), ниже горизонта — выключенный солнце/холодный ночной ambient. Перевод K→RGB — компактная формула/таблица без внешних библиотек.
- Физические единицы: `sunLight.intensityMode = Light.INTENSITYMODE_ILLUMINANCE` (подтверждено в 7.54.3), интенсивность в люксах: полдень ~80 000–100 000 lx, низкое солнце ~3 000–15 000 lx, ночь 0 (солнце выключено/низкая луна не имитируется, ночной свет — IBL + `mat_lamp`). `HemisphericLight` переводится в разумный вспомогательный режим или отключается в пользу IBL, чтобы не было двойного засвета; экспозиция ACES калибруется под эти значения.
- Omsk по умолчанию: `lat = 54.98`, `lon = 73.37`; часовой пояс учитывается через UTC-время `Date` (пользователь передаёт корректный момент времени).

### D4. Каскадные тени (CSM)

- Заменить `ShadowGenerator(2048)` на `CascadedShadowGenerator(2048, sunLight)` (качество 2048 по умолчанию, 4096 — опция для мощного GPU). `numCascades = 4` (3 — при слабом GPU/в fallback), `lambda = 0.85` (смещение в сторону ближних каскадов при радиусе камеры 20–15000 м), `stabilizeCascades = true`, `shadowMaxZ` ~4000–6000 м (дальше город скрыт туманом; камера `maxZ=20000`), `autoCalcDepthBounds` по необходимости.
- Фильтрация — `FILTER_PCF` (мягкие тени); `FILTER_PCSS` доступен как опция качества для контактных теней у земли, если не просаживает FPS. Bias/normalBias подбираются в метрах под городской масштаб, чтобы не было acne и отрыва теней.
- Кастеры: `city.tileMeshes`, `city.landmarkMeshes` (как сейчас) + при необходимости здания/объекты; приёмники — земля, дороги, вода, стены/крыши, лендмарки (`receiveShadows = true`). Тени обновляются при смене времени/даты и движении камеры; при солнце ниже горизонта тени отключаются/обнуляются.
- `shadowGenerator` доступен через `LightingManager`/`DayNightCycle` для существующих проверок; старый API `shadowGenerator` сохраняется как ссылка на CSM.

### D5. Атмосферная перспектива

- `scene.fogMode = Scene.FOGMODE_EXP2`; плотность `fogDensity ~0.00012–0.00022 1/м` (на 3–5 км заметна дымка, на 8–10 км город растворяется, ближние 500 м чистые; итог калибруется на браузерном прогоне).
- `fogColor` и `scene.clearColor` берутся из общего расчёта цвета горизонта/неба по времени суток (день — светло-голубой/тёплый у горизонта, закат — оранжево-розовый, ночь — тёмно-синий); туман не применяется к самому скайбоксу. Смена времени плавно меняет цвет и плотность; ночью плотность слегка ниже/цвет темнее, чтобы не «съедать» огни.

### D6. Пост-обработка: ACES, bloom, SSAO2, сглаживание

- Единый `DefaultRenderingPipeline` (HDR): `imageProcessing.toneMappingEnabled = true`, `toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES`, экспозиция/контраст (стартово ~0.9–1.0 / 1.1) калибруются под физические люксы и белые фасады; `ditheringEnabled = true`.
- Bloom: `bloomEnabled = true`, `bloomThreshold ~0.85`, `bloomWeight ~0.2–0.25`, `bloomScale ~0.5` — только блики стекла/металла, не белые стены.
- Виньетка: `imageProcessing.vignetteEnabled = true`, `vignetteWeight ~0.2–0.3`, `vignetteStretch ~1.2–1.5`, тёмный цвет; лёгкая, не затемняет центр города.
- Сглаживание: `pipeline.fxaaEnabled = true`; MSAA — `pipeline.samples = 4` (WebGL2; при 1 — fallback), в дополнение к `antialias` движка.
- SSAO2: `new SSAO2RenderingPipeline('ssao2', scene, { ssaoRatio: 0.5, blurRatio: 1.0 }, true)`, радиус ~1.5–2.5 м (контактные тени у цоколя/карнизов в масштабе 1 ед. = 1 м), `totalStrength ~0.7–1.0`, `base ~0.1`, `samples = 16`, `maxZ` ограничен ближней/средней зоной (~300–600 м). Подключается к камере; порядок с DefaultRenderingPipeline и отсутствие «грязных» ореолов проверяются в браузере; при конфликте/просадке FPS предусмотрен флаг отключения SSAO.
- Все параметры собраны в конфиг `LightingManager` с пресетами качества (`high`/`balanced`), чтобы не менять код при тюнинге.

### D7. Интеграция и публичный API

- `LightingManager`:
  - `constructor(scene, { camera, city, lat = 54.98, lon = 73.37, quality = 'balanced', initialDate })`;
  - `init()` — создаёт/настраивает sky, probe, sun, CSM, fog, pipelines, подключает кастеры/приёмники, вызывает первичный `updateSunPosition`;
  - `updateSunPosition(date, lat, lon)` — расчёт и применение освещения; возвращает `{ azimuthDeg, elevationDeg, direction, colorTemperature, illuminance }`;
  - `setDate(date)`; `setTimeOfDay(t)` — совместимый 0…1 (Omsk local; 0.5 — полдень); `applyPreset('noon'|'goldenHour'|'night')` или примеры через даты;
  - `setQuality('high'|'balanced'|'low')`, `dispose()`; геттеры `sunLight`, `shadowGenerator`, `skyMaterial`, `environmentProbe`, `pipeline`, `ssaoPipeline`.
- `main.js`: создаёт `DayNightCycle`/`LightingManager` после `CityBuilder.build`, передаёт `city`, `camera`, конфиг; после инициализации городских материалов выставляет `useLogarithmicDepth`/freeze (сохранить порядок: IBL создаётся до заморозки материалов, либо материалы не пересоздаются при смене текстуры окружения).
- Примеры в JSDoc/README модуля: инициализация и вызовы для полудня и золотого часа (с датой/временем Omsk, UTC+6), переключение `setTimeOfDay`/`updateSunPosition`.
- Существующие `DayNightCycle._setLamps`/материал `mat_lamp` сохраняются: эмиссия фонарей управляется по высоте солнца/времени; `cycle()` работает как раньше.

### D8. Проверки и измеримость

- Headless-скрипт `scripts/verify-lighting.mjs` (NullEngine/Scene, без рендера): расчёт солнца для Omsk (полдень/золотой час/ночь — азимут/высота в разумных пределах, солнце выше днём, ниже ночью), режим интенсивности `ILLUMINANCE`, создание CSM с требуемыми параметрами, `FOGMODE_EXP2`, ACES-настройки, наличие `SkyMaterial`/probe или fallback, отсутствие NaN/ошибок, совместимость `DayNightCycle.setTimeOfDay` и фонарей.
- Браузерная проверка: визуально небо/IBL/тени/туман/ACES/bloom/SSAO2 на полудне, золотом часе и ночи; замер FPS у земли и на обзоре; отсутствие пересветов/ореолов/мерцания CSM; проверить, что переключение времени не пересоздаёт геометрию (счётчик мешей/материалов не растёт).

## Risks / Trade-offs

- **Новая зависимость `@babylonjs/materials` и несовпадение версий** → фиксировать `^7.54.3`, проверить импорт `SkyMaterial` при сборке; fallback на процедурный градиент из `Skybox.js`.
- **SSAO2 + DefaultRenderingPipeline конфликтуют/дают ореолы на 25k зданий** → параметры под метрический масштаб, ограничение `maxZ`, тест порядка подключения; флаг отключения SSAO/пресет `balanced`/`low`.
- **CSM на 10-километровом городе: мерцание/просадка FPS** → `stabilizeCascades`, 3–4 каскада, `shadowMaxZ` 4–6 км, 2048/4096 карта, PCF по умолчанию, PCSS опционально; замер FPS и снижение качества при необходимости.
- **Физические люксы + PBR-материалы и ACES могут дать пересвет/темноту** → калибровка экспозиции и интенсивности на полудне/золотом часе/ночи; проверка белых фасадов и стекла.
- **Замороженные материалы и смена environmentTexture** → создать probe/небо и назначить `scene.environmentTexture` до первого рендера/заморозки; при обновлении менять содержимое probe, не пересоздавая материалы; при необходимости иметь явный `material.markDirty`-путь.
- **ReflectionProbe без PMREM даёт резкие отражения на шероховатых PBR** → 256–512 cube, mipmaps/параметры шероховатости; при необходимости заменить на предфильтрованную карту/EnvironmentHelper.
- **Алгоритм солнца и часовой пояс** → явно документировать UTC/локальное время Omsk (UTC+6), покрыть тестами полдень/закат/ночь и координаты Omsk; визуальная сверка с реальным азимутом.
- **Совместимость существующих тестов и `DayNightCycle`** → сохранить поля/методы-обёртки, обновить тесты, где ожидается старый `sunLight`/`shadowGenerator`, и прогнать регресс.

## Migration Plan

1. Добавить `@babylonjs/materials`, модуль `LightingManager` и обёртку в `DayNightCycle`; старый рендер-пайплайн `SceneManager` перевести на настройку через `LightingManager` с сохранением `sceneManager.pipeline`.
2. Встроить в `main.js` после сборки города; порядок: создать LightingManager/IBL до заморозки материалов, затем включить `useLogarithmicDepth`/`freeze`.
3. Проверить headless-тесты и сборку, затем браузерно полдень/золотой час/ночь и FPS.
4. Откат: вернуть прежние `SceneManager`/`DayNightCycle` (git revert), убрать зависимость; данные и спеки города не затрагиваются.

## Open Questions

- Нет блокирующих: точные значения экспозиции, плотности тумана и параметров SSAO/CSM калибруются в браузерном прогоне без изменения спецификации; допускается пресет качества `balanced` по умолчанию.
