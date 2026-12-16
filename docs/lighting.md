# Фотореалистичное освещение (`LightingManager`)

Модуль: `src/environment/LightingManager.js` (JavaScript + JSDoc, Babylon.js 7+).
Обёртка для совместимости: `src/environment/DayNightCycle.js`.
Сцена метрическая: 1 единица = 1 метр, оси ENU: `+X` — восток, `+Z` — север, `+Y` — высота.

## Что настраивается

- Небо `SkyMaterial` (`@babylonjs/materials`) + fallback на процедурный градиент `Skybox.js`.
- Динамический IBL: `ReflectionProbe` (кубическая карта неба) → `scene.environmentTexture`, обновляется при смене времени/даты.
- Астрономическое солнце: `computeSunPosition(date, lat, lon)` по NOAA/Meeus без внешних библиотек; Omsk по умолчанию `54.98, 73.37`.
- `DirectionalLight` в физических единицах (люксы, `Light.INTENSITYMODE_ILLUMINANCE`), цветовая температура зависит от высоты солнца.
- `CascadedShadowGenerator` (в браузере WebGL2): 3–4 каскада, `lambda ≈ 0.85`, `shadowMaxZ = 5000`, `stabilizeCascades = true`, PCF; в headless/без CSM — fallback `ShadowGenerator`.
- Туман `Scene.FOGMODE_EXP2`, цвет синхронизирован с горизонтом/временем суток.
- Пост-обработка: `DefaultRenderingPipeline` с ACES tone mapping, bloom, виньеткой, FXAA/MSAA; `SSAO2RenderingPipeline` (radius ≈ 2 м, 16 samples, maxZ = 450).
- Ночью выключается прямой солнечный свет и включается эмиссия фонарей (`mat_lamp`).

## Пример инициализации

```js
import { DayNightCycle } from './environment/DayNightCycle.js';

//После CityBuilder.build и создания камеры, до freeze() материалов:
const dayNight = new DayNightCycle(scene, city, {
  camera: cameraController.camera,
  quality: 'balanced', // 'high' | 'balanced' | 'low'
});
dayNight.init();

// Доступ к менеджеру и пайплайну
const lighting = dayNight.lighting; // LightingManager
sceneManager.pipeline = lighting.pipeline;
```

Прямое использование `LightingManager`:

```js
import { LightingManager } from './environment/LightingManager.js';

const lighting = new LightingManager(scene, {
  city,
  camera,
  quality: 'balanced',
  lat: 54.98,
  lon: 73.37,
});
lighting.init();
```

## Пресеты времени суток

```js
// Яркий солнечный день без тумана (стартовый пресет приложения)
lighting.applyPreset('brightSunnyDay');

// Полдень Omsk
lighting.applyPreset('noon');

// Золотой час (низкое тёплое солнце)
lighting.applyPreset('goldenHour');

// Ночь (солнце выключено, фонари включены)
lighting.applyPreset('night');
```

## Точная дата/время и совместимое время суток

```js
// Абсолютный момент времени (JS Date, UTC)
lighting.updateSunPosition(new Date(Date.UTC(2026, 5, 21, 7, 10, 0)), 54.98, 73.37);
// или
lighting.setDate(new Date('2026-06-21T14:30:00Z'));

// Совместимый параметр 0..1 (0.5 — полдень Omsk local; 0.1 — ночь; 0.65 — день)
lighting.setTimeOfDay(0.65);

// Смена качества без пересоздания геометрии
lighting.setQuality('low');
```

Через `DayNightCycle` доступны те же операции и старые методы:

```js
dayNight.setTimeOfDay(0.65);
dayNight.applyPreset('goldenHour');
dayNight.cycle();
```

## Примечания

- В `main.js` `DayNightCycle` создаётся после камеры и до шага заморозки материалов; стартовый пресет — `brightSunnyDay` (высокое солнце, ясное небо, без тумана). Остальные пресеты (`noon`, `goldenHour`, `night`) включают экспоненциальный туман.
- В headless-тестах (`NullEngine`) CSM/SSAO render targets недоступны: проверяется конфигурация и fallback; фактическая визуальная проверка CSM/SSAO — в браузере.
- Проверка: `node scripts/verify-lighting.mjs`.
