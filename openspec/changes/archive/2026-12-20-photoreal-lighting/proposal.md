    # Proposal

## Why

Сейчас освещение города схематичное: `SceneManager` создаёт базовый `HemisphericLight` и `DefaultRenderingPipeline` без ACES/SSAO, а `DayNightCycle` использует условный угол солнца от `timeOfDay` (0…1), ненаправленную интенсивность `1.2`, один `ShadowGenerator` 2048 и не имеет неба, IBL, тумана и привязки к географии Omsk. Из-за этого PBR-фасады, кровли, стекло и металл выглядят плоско, а город не даёт фотореалистичной картины при смене времени суток.

## What Changes

- Добавить модуль `LightingManager` на **JavaScript + JSDoc** (по конвенциям проекта; TypeScript в проекте не настроен) для фотореалистичного освещения 3D GIS-сцены в метрическом ENU-масштабе (1 единица = 1 м).
- Реализовать физически корректное небо (`SkyMaterial` из `@babylonjs/materials`) и динамический IBL через `ReflectionProbe`/кубическую карту окружения, обновляемую при смене времени суток и положения солнца.
- Реализовать астрономический расчёт положения солнца `updateSunPosition(date, lat, lon)` без тяжёлых внешних библиотек: азимут/высота, направление `DirectionalLight`, синхронизация неба, цветовая температура по высоте солнца и интенсивность в люксах (`Light.INTENSITYMODE_ILLUMINANCE`).
- Заменить одиночный `ShadowGenerator` на `CascadedShadowGenerator` с 3–4 каскадами, стабилизацией, `shadowMaxZ`, `lambda` и мягкой фильтрацией PCF/PCSS для камеры от улицы до обзора города.
- Добавить атмосферную перспективу: экспоненциальный туман `Scene.FOGMODE_EXP2`, плотность и цвет которого синхронизированы с горизонтом неба и временем суток.
- Настроить пост-обработку: `DefaultRenderingPipeline` с ACES tone mapping, лёгким bloom, виньеткой, FXAA/MSAA и `SSAO2RenderingPipeline` с параметрами под метрический масштаб зданий (контактные затемнения у цоколя и карнизов без грязных ореолов).
- Интегрировать `LightingManager` в `SceneManager`/`main.js`, сохранив совместимый API времени суток и управление эмиссией фонарей; добавить примеры инициализации и переключения на «золотой час» и полдень.

## Capabilities

### New Capabilities

- `urban-lighting`: физически корректное небо, IBL, астрономическое солнце, каскадные тени, атмосферная перспектива и пост-обработка для городской 3D-сцены.

### Modified Capabilities

<!-- Нет: существующие требования city-rendering не меняются, новая capability покрывает освещение и рендер-пайплайн. -->

## Impact

- Новый модуль `src/environment/LightingManager.js` (JS + JSDoc), обновление `src/environment/Skybox.js`, интеграция с `src/core/SceneManager.js`, `src/environment/DayNightCycle.js`, `src/main.js`.
- Новый тип/зависимость: `@babylonjs/materials` (для `SkyMaterial`, версия согласована с `@babylonjs/core` 7.54).
- Настройка сцены: `scene.environmentTexture`, `DirectionalLight`, `CascadedShadowGenerator`, `Scene.FOGMODE_EXP2`, `DefaultRenderingPipeline`, `SSAO2RenderingPipeline`; список теневых кастеров из `city.tileMeshes` и `city.landmarkMeshes`.
- Публичный API `LightingManager` (`init`, `dispose`, `updateSunPosition`, `setTimeOfDay`/`setDate`, примеры «золотой час» и «полдень»), а также headless/браузерные проверки и обновление существующих тестов, задействующих `DayNightCycle`.
