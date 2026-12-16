#!/usr/bin/env python3
"""Встраивает окна в albedo/roughness фасадных текстур (сетка 3×3 м).

Запуск: python scripts/add_windows.py
После генерации перезапустите node scripts/fetch-textures.mjs — манифест
подхватит albedo_windows.jpg / roughness_windows.jpg.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / 'public' / 'textures'
MANIFEST = TEX_DIR / 'manifest.json'


def window_rect(style: str):
    if style == 'glass':
        return 0.06, 0.06, 0.94, 0.94, 3, 2, (62, 76, 88)
    if style == 'panel':
        return 0.14, 0.18, 0.86, 0.82, 2, 1, (214, 215, 212)
    if style == 'metal':
        return 0.12, 0.30, 0.88, 0.72, 3, 1, (96, 102, 108)
    if style == 'brick':
        return 0.24, 0.20, 0.76, 0.74, 2, 1, (226, 220, 208)
    if style == 'wood':
        return 0.25, 0.22, 0.75, 0.75, 2, 1, (210, 198, 178)
    return 0.24, 0.20, 0.76, 0.75, 2, 1, (235, 234, 228)


def make_glass(w: int, h: int) -> Image.Image:
    arr = np.zeros((h, w, 3), dtype=np.float32)
    top = np.array([112, 142, 168], dtype=np.float32)
    bottom = np.array([28, 44, 58], dtype=np.float32)
    for y in range(h):
        t = y / max(1, h - 1)
        arr[y, :, :] = top * (1 - t) + bottom * t
    # диагональный блик
    yy, xx = np.mgrid[0:h, 0:w]
    streak = np.clip(1 - np.abs((xx / max(1, w - 1)) - (yy / max(1, h - 1)) + 0.22) * 12, 0, 1)
    arr += streak[:, :, None] * 32
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')


def draw_window(img: Image.Image, style: str):
    W, H = img.size
    fx0, fy0, fx1, fy1, cols, rows, frame = window_rect(style)
    x0, y0, x1, y1 = int(W * fx0), int(H * fy0), int(W * fx1), int(H * fy1)
    w, h = x1 - x0, y1 - y0
    if w <= 4 or h <= 4:
        return

    # тень под/слева от окна
    overlay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.rectangle([x0 - 3, y0 - 3, x1 + 5, y1 + 6], fill=(0, 0, 0, 90))
    img.paste(Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB'), (0, 0))

    glass = make_glass(w, h)
    img.paste(glass, (x0, y0))

    d = ImageDraw.Draw(img)
    t = max(3, int(min(w, h) * 0.055))
    d.rectangle([x0, y0, x1, y1], outline=frame, width=t)
    # переплёт
    for c in range(1, cols):
        xx = x0 + int(w * c / cols)
        d.rectangle([xx - max(1, t // 3), y0, xx + max(1, t // 3), y1], fill=frame)
    for r in range(1, rows):
        yy = y0 + int(h * r / rows)
        d.rectangle([x0, yy - max(1, t // 3), x1, yy + max(1, t // 3)], fill=frame)
    # подоконник
    d.rectangle([x0 - 4, y1, x1 + 4, y1 + max(3, t // 2)], fill=tuple(max(0, c - 28) for c in frame))
    # откос сверху
    d.rectangle([x0 - 2, y0 - max(2, t // 2), x1 + 2, y0], fill=tuple(min(255, c + 14) for c in frame))


def draw_windows_in_roughness(img: Image.Image, style: str):
    W, H = img.size
    fx0, fy0, fx1, fy1, *_ = window_rect(style)
    x0, y0, x1, y1 = int(W * fx0), int(H * fy0), int(W * fx1), int(H * fy1)
    d = ImageDraw.Draw(img)
    d.rectangle([x0, y0, x1, y1], fill=42)


def main():
    manifest = json.loads(MANIFEST.read_text(encoding='utf8'))
    dirs = {}
    for m in manifest.get('materials', []):
        if m.get('channel') != 'facade':
            continue
        albedo = m.get('maps', {}).get('albedo', '')
        d = albedo.split('/')[0]
        if d and d not in dirs:
            dirs[d] = m
    for d, m in sorted(dirs.items()):
        folder = TEX_DIR / d
        base_albedo = folder / 'albedo.jpg'
        if not base_albedo.exists():
            print('skip (нет albedo):', d)
            continue
        style = 'glass' if 'glass' in d else 'panel' if 'panel' in d else 'metal' if 'metal' in d else 'brick' if 'brick' in d else 'wood' if 'wood' in d else 'classic'
        img = Image.open(base_albedo).convert('RGB')
        draw_window(img, style)
        img.save(folder / 'albedo_windows.jpg', quality=92)
        rough_path = folder / 'roughness.jpg'
        if rough_path.exists():
            rimg = Image.open(rough_path).convert('L')
            draw_windows_in_roughness(rimg, style)
            rimg.save(folder / 'roughness_windows.jpg', quality=90)
        print('windows:', d, style)
    print('done')


if __name__ == '__main__':
    main()
