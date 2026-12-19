#!/usr/bin/env python3
"""Готовит базовые текстуры серий Омска для /textures/omsk/<base>/.

Бесшовные основы (albedo) берутся с rustextures.ru (CC BY 4.0, автор Птица Дятел),
окна, межпанельные швы и карты шероховатости генерируются процедурно.
Нормали переиспользуют CC0-карты ambientCG из public/textures/facade_*.

Запуск: python scripts/prepare_series_textures.py [--force] [--preview path.png]
"""
from __future__ import annotations

import math
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / 'public' / 'textures'
OUT_DIR = TEX_DIR / 'omsk'
CACHE_DIR = ROOT / '.qwen' / 'tmp' / 'rustextures-sources'
FORCE = '--force' in sys.argv
ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv and sys.argv.index('--only') + 1 < len(sys.argv) else None

RUSTEXTURES_BASE = 'https://rustextures.ru/'
SOURCES = {
    'Wall04.jpg': 'Textures/Стены/Wall04.jpg',
    'Wall05.jpg': 'Textures/Стены/Wall05.jpg',
    'Concrete002.png': 'Textures/Стены/Concrete002.png',
}

BASES = [
    {
        'name': 'stalin_stucco', 'source': 'Wall04.jpg', 'style': 'stalin', 'seams': False,
        'normal': 'facade_plaster/normal.jpg', 'roughness': 225, 'brightness': 1.0, 'color': 0.9,
    },
    {
        'name': 'stalin_brick', 'source': 'Wall05.jpg', 'style': 'stalin', 'seams': False,
        'normal': 'facade_brick/normal.jpg', 'roughness': 218, 'brightness': 1.08, 'color': 0.82,
    },
    {
        'name': 'khrush_panel', 'source': 'Concrete002.png', 'style': 'panel', 'seams': True,
        'normal': 'facade_concrete/normal.jpg', 'roughness': 214, 'brightness': 1.02, 'color': 1.0,
    },
    {
        'name': 'khrush_brick', 'source': 'Wall05.jpg', 'style': 'khrush', 'seams': False,
        'normal': 'facade_brick/normal.jpg', 'roughness': 218, 'brightness': 1.04, 'color': 0.8,
    },
    {
        'name': 'khrush_block', 'source': 'Concrete002.png', 'style': 'block', 'seams': True,
        'normal': 'facade_concrete/normal.jpg', 'roughness': 218, 'brightness': 0.98, 'color': 1.0,
    },
    {
        'name': 'brezh_panel', 'local': 'soviet_tile_48mm_1m_pbr',
        'source': 'soviet_tile_48mm_1m_albedo.png', 'style': 'late', 'seams': False,
        'normal': 'soviet_tile_48mm_1m_normal.png', 'roughness': 212, 'brightness': 1.0, 'color': 1.0,
        'normal_file': 'soviet_tile_48mm_1m_normal.png',
        'roughness_file': 'soviet_tile_48mm_1m_roughness.png',
        'physical_tile_m': 1.0, 'legacy_width_m': 3.4, 'legacy_height_m': 2.8,
    },
    {
        'name': 'late_panel', 'source': 'Concrete002.png', 'style': 'late', 'seams': True,
        'normal': 'facade_concrete/normal.jpg', 'roughness': 210, 'brightness': 1.06, 'color': 1.0,
    },
    {
        'name': 'brezh_brick', 'source': 'Wall05.jpg', 'style': 'khrush', 'seams': False,
        'normal': 'facade_brick/normal.jpg', 'roughness': 218, 'brightness': 1.1, 'color': 0.78,
    },
    {
        'name': 'brezh_block', 'source': 'Concrete002.png', 'style': 'block', 'seams': True,
        'normal': 'facade_concrete/normal.jpg', 'roughness': 220, 'brightness': 0.93, 'color': 1.0,
    },
]

STYLES = {
    'stalin': {'box': (0.30, 0.13, 0.72, 0.77), 'cols': 2, 'rows': 3, 'frame': (236, 232, 219)},
    'khrush': {'box': (0.25, 0.22, 0.75, 0.73), 'cols': 2, 'rows': 2, 'frame': (226, 223, 214)},
    'panel': {'box': (0.17, 0.24, 0.83, 0.72), 'cols': 3, 'rows': 1, 'frame': (234, 234, 229)},
    'late': {'box': (0.15, 0.22, 0.85, 0.73), 'cols': 3, 'rows': 2, 'frame': (230, 228, 220)},
    'block': {'box': (0.27, 0.24, 0.73, 0.73), 'cols': 2, 'rows': 2, 'frame': (222, 220, 212)},
}


def fetch_source(name: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / name
    if dest.exists() and not FORCE:
        return dest
    rel = SOURCES[name]
    url = RUSTEXTURES_BASE + urllib.parse.quote(rel)
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (3D Omsk textures)'})
    with urllib.request.urlopen(req, timeout=60) as resp:
        dest.write_bytes(resp.read())
    print('downloaded:', name, '->', dest)
    return dest


def load_square(path: Path, size: int = 1024) -> Image.Image:
    img = Image.open(path).convert('RGB')
    w, h = img.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    img = img.crop((left, top, left + side, top + side))
    return img.resize((size, size), Image.LANCZOS)


def tile_to_metric(img: Image.Image, width_m: float, height_m: float, tile_m: float, size: int = 1024) -> Image.Image:
    """Раскладывает бесшовный тайл tile_m×tile_m метров на площадь width_m×height_m."""
    reps_x = max(1, int(math.ceil(width_m / tile_m)))
    reps_y = max(1, int(math.ceil(height_m / tile_m)))
    w, h = img.size
    tiled = Image.new(img.mode, (w * reps_x, h * reps_y))
    for iy in range(reps_y):
        for ix in range(reps_x):
            tiled.paste(img, (ix * w, iy * h))
    crop_w = max(1, min(tiled.width, int(round(w * width_m / tile_m))))
    crop_h = max(1, min(tiled.height, int(round(h * height_m / tile_m))))
    return tiled.crop((0, 0, crop_w, crop_h)).resize((size, size), Image.LANCZOS)


def make_glass(w: int, h: int, seed: int) -> Image.Image:
    arr = np.zeros((h, w, 3), dtype=np.float32)
    top = np.array([108, 136, 160], dtype=np.float32)
    bottom = np.array([24, 38, 52], dtype=np.float32)
    for y in range(h):
        t = y / max(1, h - 1)
        arr[y, :, :] = top * (1 - t) + bottom * t
    yy, xx = np.mgrid[0:h, 0:w]
    shift = 0.16 + 0.05 * (seed % 3)
    streak = np.clip(1 - np.abs((xx / max(1, w - 1)) - (yy / max(1, h - 1)) + shift) * 11, 0, 1)
    arr += streak[:, :, None] * 30
    # лёгкая вариация тона по горизонтали (случайные шторы/отражения)
    curtain = 20 * np.sin((xx / max(1, w - 1)) * np.pi * (1 + seed % 2)) * np.clip(1 - yy / max(1, h - 1), 0, 1)
    arr += curtain[:, :, None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')


def draw_window(img: Image.Image, style_name: str, seed: int):
    W, H = img.size
    cfg = STYLES[style_name]
    fx0, fy0, fx1, fy1 = cfg['box']
    cols, rows = cfg['cols'], cfg['rows']
    frame = cfg['frame']

    x0, y0, x1, y1 = int(W * fx0), int(H * fy0), int(W * fx1), int(H * fy1)
    w, h = x1 - x0, y1 - y0
    if w <= 8 or h <= 8:
        return

    # мягкая тень под окном / откосом
    overlay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.rectangle([x0 - 4, y0 - 4, x1 + 6, y1 + 8], fill=(0, 0, 0, 85))
    img.paste(Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB'), (0, 0))

    img.paste(make_glass(w, h, seed), (x0, y0))

    d = ImageDraw.Draw(img)
    t = max(3, int(min(w, h) * 0.05))
    d.rectangle([x0, y0, x1, y1], outline=frame, width=t)
    for c in range(1, cols):
        xx = x0 + int(w * c / cols)
        d.rectangle([xx - max(1, t // 3), y0, xx + max(1, t // 3), y1], fill=frame)
    for r in range(1, rows):
        yy = y0 + int(h * r / rows)
        d.rectangle([x0, yy - max(1, t // 3), x1, yy + max(1, t // 3)], fill=frame)
    # подоконник и верхний откос
    d.rectangle([x0 - 5, y1, x1 + 6, y1 + max(3, t // 2)], fill=tuple(max(0, c - 30) for c in frame))
    d.rectangle([x0 - 2, y0 - max(2, t // 2), x1 + 2, y0], fill=tuple(min(255, c + 12) for c in frame))


def draw_roughness_window(img_l: Image.Image, style_name: str):
    W, H = img_l.size
    fx0, fy0, fx1, fy1 = STYLES[style_name]['box']
    x0, y0, x1, y1 = int(W * fx0), int(H * fy0), int(W * fx1), int(H * fy1)
    d = ImageDraw.Draw(img_l)
    d.rectangle([x0, y0, x1, y1], fill=40)


def add_panel_seams(img: Image.Image):
    """Тонкие тёмные швы по границам плитки (визуально — стыки панелей)."""
    W, H = img.size
    overlay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    # вертикальный шов на стыке тайлов (половина у левого края, половина у правого)
    for sx in (0, W - 3):
        d.rectangle([sx, 0, sx + 3, H], fill=(20, 20, 20, 70))
    for sy in (0, H - 3):
        d.rectangle([0, sy, W, sy + 3], fill=(20, 20, 20, 55))
    out = Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB')
    img.paste(out, (0, 0))


def make_flat_normal(size: int = 1024) -> Image.Image:
    arr = np.zeros((size, size, 3), dtype=np.uint8)
    arr[:, :, 0] = 128
    arr[:, :, 1] = 128
    arr[:, :, 2] = 255
    return Image.fromarray(arr, 'RGB')


def prepare_base(cfg: dict, previews: list):
    local_dir = TEX_DIR / cfg['local'] if cfg.get('local') else None
    if local_dir:
        img = Image.open(local_dir / cfg['source']).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    else:
        src = fetch_source(cfg['source'])
        img = load_square(src, 1024)
    if cfg.get('brightness', 1.0) != 1.0:
        img = ImageEnhance.Brightness(img).enhance(cfg['brightness'])
    if cfg.get('color', 1.0) != 1.0:
        img = ImageEnhance.Color(img).enhance(cfg['color'])

    if cfg.get('seams'):
        add_panel_seams(img)

    out_dir = OUT_DIR / cfg['name']
    out_dir.mkdir(parents=True, exist_ok=True)
    # Стена без окна: используется для генеративных стеклянных окон (full/silhouette).
    img.save(out_dir / 'wall.jpg', quality=90)
    if local_dir and cfg.get('roughness_file'):
        wall_rough = Image.open(local_dir / cfg['roughness_file']).convert('L').resize((1024, 1024), Image.LANCZOS)
    else:
        wall_rough = Image.new('L', (1024, 1024), int(cfg.get('roughness', 220)))
    wall_rough.save(out_dir / 'wall_roughness.jpg', quality=88)

    # Legacy-вариант с нарисованными окнами (режим off / совместимость).
    seed = sum(ord(c) for c in cfg['name'])
    legacy_img = img
    legacy_rough = wall_rough.copy()
    if cfg.get('physical_tile_m'):
        legacy_img = tile_to_metric(
            img, cfg['legacy_width_m'], cfg['legacy_height_m'], cfg['physical_tile_m']
        )
        legacy_rough = tile_to_metric(
            wall_rough, cfg['legacy_width_m'], cfg['legacy_height_m'], cfg['physical_tile_m']
        )
    draw_window(legacy_img, cfg['style'], seed)
    legacy_img.save(out_dir / 'albedo.jpg', quality=90)

    if not (cfg.get('physical_tile_m') and local_dir and cfg.get('roughness_file')):
        legacy_rough = Image.new('L', (1024, 1024), int(cfg.get('roughness', 220)))
    draw_roughness_window(legacy_rough, cfg['style'])
    legacy_rough.save(out_dir / 'roughness.jpg', quality=88)

    normal_src = (local_dir / cfg['normal_file']) if local_dir and cfg.get('normal_file') else TEX_DIR / cfg['normal']
    if normal_src.exists():
        Image.open(normal_src).convert('RGB').resize((1024, 1024), Image.LANCZOS).save(
            out_dir / 'normal.jpg', quality=90
        )
    else:
        make_flat_normal(1024).save(out_dir / 'normal.jpg', quality=90)

    previews.append((cfg['name'], legacy_img.copy()))
    print('base:', cfg['name'], '->', out_dir.relative_to(ROOT))


def write_readme():
    lines = [
        '# Текстуры серий Омска',
        '',
        'Базовые наборы для `scripts/OmskBuildingMaterialPool.ts` (`/textures/omsk/<base>/`).',
        'Серии из `scripts/omskSeriesMapper.ts` ссылаются на эти базы через `SERIES_TEXTURE_LAYOUT`',
        'и различаются оттенком (`tint` в материале).',
        '',
        'В каждой базе: `wall.jpg` + `wall_roughness.jpg` (стена без окон для генеративных',
        'стеклянных окон), `albedo.jpg` + `roughness.jpg` (legacy-вариант с нарисованными',
        'окнами для режима `off`), `normal.jpg` (общая карта).',
        '',
        '## Лицензии и атрибуция',
        '',
        '- Бесшовные основы albedo (кроме `brezh_panel`): [rustextures.ru](https://rustextures.ru/) —',
        '  «Русские текстуры», автор **Птица Дятел**, лицензия **CC BY 4.0**',
        '  (https://creativecommons.org/licenses/by/4.0/).',
        '- `brezh_panel` использует локальный PBR-набор `public/textures/soviet_tile_48mm_1m_pbr/`',
        '  (плитка 48 мм, бесшовный тайл 1 м): albedo, normal и roughness взяты из набора;',
        '  legacy `albedo.jpg`/`roughness.jpg` собираются на один байк 3.4×2.8 м с окнами.',
        '- Окна, межпанельные швы и карты шероховатости остальных баз сгенерированы процедурно',
        '  скриптом `scripts/prepare_series_textures.py`.',
        '- Карты normal остальных баз: [ambientCG](https://ambientcg.com/) (CC0 1.0),',
        '  переиспользованы из `public/textures/facade_*`.',
        '',
        '## Использованные исходники rustextures.ru',
        '',
        '| Файл | Раздел | URL |',
        '|---|---|---|',
    ]
    for name, rel in SOURCES.items():
        url = RUSTEXTURES_BASE + urllib.parse.quote(rel)
        section = rel.split('/')[1] if len(rel.split('/')) > 1 else ''
        lines.append(f'| {name} | {section} | {url} |')
    lines += [
        '',
        '## Состав баз',
        '',
        '| База | Исходник | Окно | Швы | Нормаль |',
        '|---|---|---|---|---|',
    ]
    for b in BASES:
        lines.append(
            f"| {b['name']} | {b['source']} | {b['style']} | "
            f"{'да' if b['seams'] else 'нет'} | {b['normal']} |"
        )
    lines += [
        '',
        'Пересобрать: `python scripts/prepare_series_textures.py --force`.',
        'Одну базу: `python scripts/prepare_series_textures.py --only brezh_panel`.',
        '',
    ]
    (OUT_DIR / 'README.md').write_text('\n'.join(lines), encoding='utf8')


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    previews = []
    for cfg in BASES:
        if ONLY and cfg['name'] != ONLY:
            continue
        prepare_base(cfg, previews)
    write_readme()
    if '--preview' in sys.argv:
        path = Path(sys.argv[sys.argv.index('--preview') + 1])
        cols = 3
        cell = 340
        rows = (len(previews) + cols - 1) // cols
        sheet = Image.new('RGB', (cols * cell, rows * (cell + 22)), (36, 36, 36))
        dr = ImageDraw.Draw(sheet)
        for i, (name, im) in enumerate(previews):
            thumb = im.copy()
            thumb.thumbnail((cell, cell))
            x = (i % cols) * cell
            y = (i // cols) * (cell + 22)
            sheet.paste(thumb, (x + (cell - thumb.width) // 2, y + (cell - thumb.height) // 2))
            dr.text((x + 6, y + cell + 4), name, fill=(230, 230, 230))
        sheet.save(path)
        print('preview:', path)
    print('done')


if __name__ == '__main__':
    main()
