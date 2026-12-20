# -*- coding: utf-8 -*-
"""Готовит базовые текстуры для высоток Красный Путь 101–105:
- kp_white_yellow_brick: жёлтый кирпич с белыми простенками (Bricks093 + Bricks060);
- kp_red_brick: красный кирпич для 2 нижних этажей (Bricks059).

Источники — ambientCG (CC0 1.0), 1K-JPG (Color / NormalGL / Roughness).
Текстуры собираются на один байк 3.6×3.0 м (шаг panel_highrise) с реалистичным
масштабом кирпича и бесшовной привязкой.

Запуск: python scripts/prepare_kp101_textures.py
"""
from __future__ import annotations

import io
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / 'public' / 'textures' / 'omsk'
CACHE = ROOT / '.qwen' / 'tmp' / 'ambientcg-kp101'
sys.path.insert(0, str(ROOT / 'scripts'))
from prepare_series_textures import draw_window, draw_roughness_window  # noqa: E402

ASSETS = {
    'white': ('Bricks060', 'Bricks060_1K-JPG'),
    'yellow': ('Bricks093', 'Bricks093_1K-JPG'),
    'red': ('Bricks059', 'Bricks059_1K-JPG'),
}

OUT = 1024
BAY_W_M = 3.6
FLOOR_H_M = 3.0
WHITE_BAND_M = 0.65
WHITE_BAND_PX = round(WHITE_BAND_M / BAY_W_M * OUT)

# Исходники бесшовные; число повторов подобрано под физический размер кирпича:
# Bricks060/Bricks059 — 1.05×1.05 м, Bricks093 — 2.1×1.05 м.
REPS = {
    'white': (4, 3),   # 0.9×1.0 м
    'yellow': (2, 3),  # 1.8×1.0 м
    'red': (4, 3),     # 0.9×1.0 м
}


def fetch_asset(key: str) -> dict[str, Image.Image]:
    asset_id, prefix = ASSETS[key]
    src_dir = CACHE / asset_id
    files = {
        'color': src_dir / f'{prefix}_Color.jpg',
        'normal': src_dir / f'{prefix}_NormalGL.jpg',
        'roughness': src_dir / f'{prefix}_Roughness.jpg',
    }
    if not all(p.exists() for p in files.values()):
        src_dir.mkdir(parents=True, exist_ok=True)
        url = f'https://ambientcg.com/get?file={prefix}.zip'
        print('download:', url)
        req = urllib.request.Request(url, headers={'User-Agent': '3D Omsk textures'})
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for name in z.namelist():
                for suffix in ('_Color.jpg', '_NormalGL.jpg', '_Roughness.jpg'):
                    if name.endswith(suffix):
                        (src_dir / Path(name).name).write_bytes(z.read(name))
    return {k: Image.open(v).convert('RGB' if k != 'roughness' else 'L') for k, v in files.items()}


def sample_wrap(img: Image.Image, reps_x: int, reps_y: int, out: int = OUT) -> np.ndarray:
    """Периодическая билинейная выборка исходного тайла reps_x×reps_y раз."""
    arr = np.asarray(img, dtype=np.float32)
    h, w = arr.shape[:2]
    u = ((np.arange(out, dtype=np.float32) + 0.5) / out * reps_x) % 1.0
    v = ((np.arange(out, dtype=np.float32) + 0.5) / out * reps_y) % 1.0
    x = u * w - 0.5
    y = v * h - 0.5
    x0 = np.floor(x).astype(np.int32)
    y0 = np.floor(y).astype(np.int32)
    fx = (x - x0)
    fy = (y - y0)
    x0m, x1m = x0 % w, (x0 + 1) % w
    y0m, y1m = y0 % h, (y0 + 1) % h
    a = arr[y0m][:, x0m]; b = arr[y0m][:, x1m]
    c = arr[y1m][:, x0m]; d = arr[y1m][:, x1m]
    if arr.ndim == 2:
        fx = fx[None, :]
        fy = fy[:, None]
    else:
        fx = fx[None, :, None]
        fy = fy[:, None, None]
    res = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    return np.clip(res, 0, 255).astype(np.uint8)


def to_img(arr: np.ndarray, mode: str) -> Image.Image:
    return Image.fromarray(arr, mode)


def compose_upper(white: dict[str, Image.Image], yellow: dict[str, Image.Image]):
    rep_w, rep_y = REPS['white'], REPS['yellow']
    wall = {}
    for channel in ('color', 'normal', 'roughness'):
        y_arr = sample_wrap(yellow[channel], *rep_y)
        w_arr = sample_wrap(white[channel], *rep_w)
        if y_arr.ndim == 3:
            out = y_arr.copy()
            out[:, :WHITE_BAND_PX] = w_arr[:, :WHITE_BAND_PX]
            out[:, OUT - WHITE_BAND_PX:] = w_arr[:, OUT - WHITE_BAND_PX:]
        else:
            out = y_arr.copy()
            out[:, :WHITE_BAND_PX] = w_arr[:, :WHITE_BAND_PX]
            out[:, OUT - WHITE_BAND_PX:] = w_arr[:, OUT - WHITE_BAND_PX:]
        wall[channel] = out
    return wall


def save_base(name: str, maps: dict[str, dict[str, np.ndarray]], style: str, seed: int):
    out_dir = TEX_DIR / name
    out_dir.mkdir(parents=True, exist_ok=True)
    color = to_img(maps['color'], 'RGB')
    normal = to_img(maps['normal'], 'RGB')
    rough = to_img(maps['roughness'], 'L')
    color.save(out_dir / 'wall.jpg', quality=92)
    normal.save(out_dir / 'normal.jpg', quality=92)
    rough.save(out_dir / 'wall_roughness.jpg', quality=90)
    legacy = color.copy()
    draw_window(legacy, style, seed)
    legacy.save(out_dir / 'albedo.jpg', quality=92)
    legacy_rough = rough.copy()
    draw_roughness_window(legacy_rough, style)
    legacy_rough.save(out_dir / 'roughness.jpg', quality=90)
    print('base:', name, '->', out_dir.relative_to(ROOT))


def single_maps(src: dict[str, Image.Image], reps):
    return {ch: sample_wrap(src[ch], *reps) for ch in ('color', 'normal', 'roughness')}


def main():
    white = fetch_asset('white')
    yellow = fetch_asset('yellow')
    red = fetch_asset('red')
    upper = compose_upper(white, yellow)
    save_base('kp_white_yellow_brick', upper, 'late', sum(ord(c) for c in 'kp_white_yellow_brick'))
    lower = single_maps(red, REPS['red'])
    save_base('kp_red_brick', lower, 'late', sum(ord(c) for c in 'kp_red_brick'))
    print('done')


if __name__ == '__main__':
    main()
