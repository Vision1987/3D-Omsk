# Текстуры зданий

Локальная библиотека PBR-материалов фасадов и кровли. Рантайм не обращается к внешним API: приложение читает `/textures/manifest.json` и файлы из этой папки.

## Базовый набор

Базовый набор (6–8 фасадов и 12 кровель) подготовлен из [ambientCG](https://ambientcg.com/) под лицензией **CC0 1.0**. Кровельная палитра подобрана под снимки Esri World Imagery (Omsk): серая, тёмно-серая, красно-коричневая, терракотовая и коричневая скатная кровля, средне-, светло- и тёмно-серая плоская кровля, серебристый, синий, зелёный и тёмно-зелёный металл. Пересобрать набор:

```bash
node scripts/fetch-textures.mjs          # скачает отсутствующие материалы и обновит manifest.json
node scripts/fetch-textures.mjs --force  # перекачает все материалы заново
```

Скрипт скачивает 1K-JPG архивы, извлекает `Color`, `NormalGL`, `Roughness` и (если есть) `AmbientOcclusion`, сохраняет их как `albedo.jpg`, `normal.jpg`, `roughness.jpg`, `ao.jpg` в `public/textures/<id>/` и формирует `manifest.json`. Для распаковки используется системный `tar` (есть в Windows 10+, macOS и Linux).

## Формат `manifest.json`

```json
{
  "version": 1,
  "materials": [
    {
      "id": "facade_brick",
      "channel": "facade",
      "label": "Кирпич красный",
      "assetId": "Bricks105",
      "source": "ambientCG",
      "sourceUrl": "https://ambientcg.com/view?id=Bricks105",
      "license": "CC0-1.0",
      "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/",
      "tileWidth": 3,
      "tileHeight": 3,
      "roughness": 0.82,
      "metallic": 0,
      "osmTag": "brick",
      "maps": {
        "albedo": "facade_brick/albedo.jpg",
        "normal": "facade_brick/normal.jpg",
        "roughness": "facade_brick/roughness.jpg",
        "ao": "facade_brick/ao.jpg"
      }
    }
  ],
  "rules": {
    "facade": {
      "default": "facade_concrete",
      "categories": { "residential": "facade_plaster" },
      "types": { "apartments": "facade_panel" },
      "osmMaterials": { "brick": "facade_brick" }
    },
    "roof": {
      "default": "roof_flat",
      "categories": {},
      "types": {},
      "osmMaterials": {}
    }
  }
}
```

Поля материала:

- `id` — уникальный идентификатор (используется в записях зданий и экспорте `omsk3d:facade_material` / `omsk3d:roof_material`);
- `channel` — `facade` или `roof`;
- `label` — подпись в панели редактирования;
- `assetId` — идентификатор исходного ассета (для трассировки);
- `source`, `sourceUrl`, `license`, `licenseUrl` — происхождение и лицензия;
- `tileWidth`, `tileHeight` — физический размер одной плитки в метрах (используется для UV стен и крыши);
- `roughness`, `metallic` — скалярные параметры PBR (roughness используется, если нет `maps.roughness`; metallic — всегда скаляр);
- `osmTag` — значение для стандартных тегов `building:material` / `roof:material` при экспорте ручного выбора;
- `tint` — опциональный цвет `#RRGGBB`, умножается на albedo-текстуру (используется, например, для синей металлической кровли);
- `maps.albedo`, `maps.normal` — обязательные карты; `maps.roughness` (grayscale) и `maps.ao` (grayscale) — опциональные. Пути указываются относительно `public/textures/`.

Правила (`rules.facade`, `rules.roof`) задают автоматическое назначение по приоритету: распознанный OSM-тег (`building:material` / `roof:material`) → тип здания (`types`) → категория (`categories`) → `default`. Значение правила может быть одним id или массивом id: повторы задают вес, а выбор из массива детерминирован по id здания (одинаковый дом всегда получает один и тот же материал). Все id в правилах должны существовать в `materials` и относиться к тому же каналу.

## Добавление текстур вручную (например, Textures.com)

1. Убедитесь, что лицензия ассета допускает использование в приложении и не запрещает локальное хранение/распространение файлов.
2. Создайте папку `public/textures/<id>/` и положите туда `albedo.jpg`, `normal.jpg`, при наличии `roughness.jpg` и `ao.jpg`.
3. Добавьте запись в `materials` в `manifest.json` с корректными `channel`, `label`, `tileWidth`/`tileHeight`, `source`, `sourceUrl`, `license`, `osmTag` и `maps`.
4. При необходимости добавьте `id` в `rules` (или используйте ручной выбор в Edit Mode).
5. Проверьте, что приложение запускается и материал доступен в селекторе; при отсутствии карты материал автоматически станет цветным fallback.

Приложение не скачивает текстуры с внешних сайтов на лету: любые новые ассеты должны быть заранее положены в `public/textures/`.

## Распознавание кровель по снимкам

Скрипт `scripts/recognize_roofs.py` (Python 3 + Pillow + NumPy) определяет фактический цвет крыш по снимкам **Esri World Imagery** и сохраняет результат в `public/data/omsk_roofs.json`:

```bash
python scripts/recognize_roofs.py
python scripts/recognize_roofs.py --zoom 17 --chunk 2048 --limit 400  # отладка на выборке
```

Что делает скрипт:

1. Переводит футпринты OSM в Web Mercator и скачивает чанки World_Imagery (по умолчанию z17, 2048×2048 px) через ArcGIS REST `export`; чанки кэшируются в `.qwen/tmp/roof-recognition/`.
2. Для каждого здания строит маску футпринта (с исключением внутренних дворов), слегка эродирует границу и берёт до 24 точек внутри крыши.
3. Считает устойчивый медианный RGB (отбрасывая выбросы), переводит в HSV и классифицирует цвет в один из 12 кровельных материалов с учётом типа здания.
4. Пишет sidecar: `version`, `source`, `attribution`, `zoom`, `stats` и `buildings: { "<osm id>": { material, confidence, color } }`. Записи с низкой уверенностью не попадают в sidecar и получают материал по обычным правилам.

Приоритет в приложении: ручной выбор в Edit Mode → распознанная кровля из `omsk_roofs.json` → OSM-тег `roof:material` → правило типа/категории → `default`. Лендмарки не используют массовые материалы; при отсутствии sidecar приложение работает по правилам из `manifest.json`.
