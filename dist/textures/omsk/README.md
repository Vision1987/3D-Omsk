# Текстуры серий Омска

Базовые наборы для `scripts/OmskBuildingMaterialPool.ts` (`/textures/omsk/<base>/`).
Серии из `scripts/omskSeriesMapper.ts` ссылаются на эти базы через `SERIES_TEXTURE_LAYOUT`
и различаются оттенком (`tint` в материале).

В каждой базе: `wall.jpg` + `wall_roughness.jpg` (стена без окон для генеративных
стеклянных окон), `albedo.jpg` + `roughness.jpg` (legacy-вариант с нарисованными
окнами для режима `off`), `normal.jpg` (общая карта).

## Лицензии и атрибуция

- Бесшовные основы albedo (кроме `brezh_panel`): [rustextures.ru](https://rustextures.ru/) —
  «Русские текстуры», автор **Птица Дятел**, лицензия **CC BY 4.0**
  (https://creativecommons.org/licenses/by/4.0/).
- `brezh_panel` использует локальный PBR-набор `public/textures/soviet_tile_48mm_1m_pbr/`
  (плитка 48 мм, бесшовный тайл 1 м): albedo, normal и roughness взяты из набора;
  legacy `albedo.jpg`/`roughness.jpg` собираются на один байк 3.4×2.8 м с окнами.
- Окна, межпанельные швы и карты шероховатости остальных баз сгенерированы процедурно
  скриптом `scripts/prepare_series_textures.py`.
- Карты normal остальных баз: [ambientCG](https://ambientcg.com/) (CC0 1.0),
  переиспользованы из `public/textures/facade_*`.

## Использованные исходники rustextures.ru

| Файл | Раздел | URL |
|---|---|---|
| Wall04.jpg | Стены | https://rustextures.ru/Textures/%D0%A1%D1%82%D0%B5%D0%BD%D1%8B/Wall04.jpg |
| Wall05.jpg | Стены | https://rustextures.ru/Textures/%D0%A1%D1%82%D0%B5%D0%BD%D1%8B/Wall05.jpg |
| Concrete002.png | Стены | https://rustextures.ru/Textures/%D0%A1%D1%82%D0%B5%D0%BD%D1%8B/Concrete002.png |

## Состав баз

| База | Исходник | Окно | Швы | Нормаль |
|---|---|---|---|---|
| stalin_stucco | Wall04.jpg | stalin | нет | facade_plaster/normal.jpg |
| stalin_brick | Wall05.jpg | stalin | нет | facade_brick/normal.jpg |
| khrush_panel | Concrete002.png | panel | да | facade_concrete/normal.jpg |
| khrush_brick | Wall05.jpg | khrush | нет | facade_brick/normal.jpg |
| khrush_block | Concrete002.png | block | да | facade_concrete/normal.jpg |
| brezh_panel | soviet_tile_48mm_1m_albedo.png | late | нет | soviet_tile_48mm_1m_normal.png |
| late_panel | Concrete002.png | late | да | facade_concrete/normal.jpg |
| brezh_brick | Wall05.jpg | khrush | нет | facade_brick/normal.jpg |
| brezh_block | Concrete002.png | block | да | facade_concrete/normal.jpg |
| kp_white_yellow_brick | ambientCG Bricks093 (жёлтый) + Bricks060 (белый) | late | нет | ambientCG Bricks093/Bricks060 NormalGL |
| kp_red_brick | ambientCG Bricks059 | late | нет | ambientCG Bricks059 NormalGL |

### Группа высоток Красный Путь 101–105

`kp_white_yellow_brick` и `kp_red_brick` собраны скриптом `scripts/prepare_kp101_textures.py`
из бесшовных PBR-наборов [ambientCG](https://ambientcg.com/) (CC0 1.0):
`Bricks060` — белый кирпич, `Bricks093` — жёлтый кирпич, `Bricks059` — красный кирпич.
Текстура фасада собирается на один байк 3.6×3.0 м: жёлтая кладка в центре и белые
кирпичные простенки по краям (0.65 м), красный кирпич — отдельная нижняя полоса 2 этажей.

Пересобрать: `python scripts/prepare_series_textures.py --force` и
`python scripts/prepare_kp101_textures.py`.
Одну базу: `python scripts/prepare_series_textures.py --only brezh_panel`.
