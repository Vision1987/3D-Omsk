#!/usr/bin/env python3
"""Распознавание цвета крыш OSM-зданий по снимкам Esri World Imagery.

Скачивает чанки World_Imagery в Web Mercator, для каждого футпринта
берёт пиксели внутри полигона (с эрозией границ и исключением дворов),
считает устойчивый медианный цвет и сопоставляет его с кровельными
материалами каталога. Результат — sidecar public/data/omsk_roofs.json.

Запуск:
    python scripts/recognize_roofs.py
    python scripts/recognize_roofs.py --zoom 17 --chunk 2048 --limit 200
"""
from __future__ import annotations

import argparse
import colorsys
import concurrent.futures
import io
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GEOJSON = ROOT / 'public' / 'data' / 'omsk_buildings.geojson'
DEFAULT_OUT = ROOT / 'public' / 'data' / 'omsk_roofs.json'
DEFAULT_CACHE = ROOT / '.qwen' / 'tmp' / 'roof-recognition'
ESRI_EXPORT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export'
R_EARTH = 6378137.0
WORLD_CIRC = 2.0 * math.pi * R_EARTH

PRIVATE_TYPES = {
    'detached', 'house', 'yes', 'semidetached_house', 'terrace',
    'bungalow', 'cabin', 'farm', 'hut',
}
INDUSTRIAL_TYPES = {
    'garages', 'garage', 'shed', 'barn', 'roof', 'greenhouse',
    'industrial', 'warehouse', 'manufacture', 'factory', 'plant',
    'transportation', 'train_station', 'parking', 'construction', 'ruins',
}


def lonlat_to_merc(lon: float, lat: float) -> tuple[float, float]:
    x = R_EARTH * math.radians(lon)
    lat_rad = math.radians(lat)
    y = R_EARTH * math.log(math.tan(math.pi / 4.0 + lat_rad / 2.0))
    return x, y


def lonlat_to_world_px(lon: float, lat: float, zoom: int) -> tuple[float, float]:
    mx, my = lonlat_to_merc(lon, lat)
    size = 256.0 * (2 ** zoom)
    px = (mx + math.pi * R_EARTH) / WORLD_CIRC * size
    py = (math.pi * R_EARTH - my) / WORLD_CIRC * size
    return px, py


def world_px_rect_to_merc_bbox(x0: int, y0: int, x1: int, y1: int, zoom: int) -> list[float]:
    size = 256.0 * (2 ** zoom)
    mx0 = x0 / size * WORLD_CIRC - math.pi * R_EARTH
    mx1 = x1 / size * WORLD_CIRC - math.pi * R_EARTH
    my_top = math.pi * R_EARTH - y0 / size * WORLD_CIRC
    my_bottom = math.pi * R_EARTH - y1 / size * WORLD_CIRC
    return [mx0, my_bottom, mx1, my_top]


def feature_polygons(feature: dict) -> list[list[list[list[float]]]]:
    geom = feature.get('geometry') or {}
    t = geom.get('type')
    if t == 'Polygon':
        return [geom['coordinates']]
    if t == 'MultiPolygon':
        return geom['coordinates']
    return []


def feature_id(feature: dict, index: int) -> str:
    props = feature.get('properties') or {}
    return str(props.get('@id') or feature.get('id') or f'feature_{index}')


def type_group(building_type: str) -> str:
    t = (building_type or 'yes').strip().lower()
    if t in PRIVATE_TYPES:
        return 'private'
    if t in INDUSTRIAL_TYPES:
        return 'industrial'
    return 'flat'


def sample_points_for_feature(
    feature: dict,
    zoom: int,
    idx: int,
    max_samples: int,
) -> list[tuple[int, float, float]]:
    """Возвращает (индекс здания, глобальный x, глобальный y) внутри крыши."""
    parts = feature_polygons(feature)
    points: list[tuple[int, float, float]] = []
    for rings in parts:
        if not rings:
            continue
        outer_ll = rings[0]
        if len(outer_ll) < 3:
            continue
        outer = np.array([lonlat_to_world_px(p[0], p[1], zoom) for p in outer_ll], dtype=np.float64)
        holes = [
            np.array([lonlat_to_world_px(p[0], p[1], zoom) for p in h], dtype=np.float64)
            for h in rings[1:]
            if len(h) >= 3
        ]
        minx = int(math.floor(outer[:, 0].min()))
        maxx = int(math.ceil(outer[:, 0].max()))
        miny = int(math.floor(outer[:, 1].min()))
        maxy = int(math.ceil(outer[:, 1].max()))
        w = maxx - minx + 1
        h = maxy - miny + 1
        if w <= 0 or h <= 0 or w > 12000 or h > 12000:
            continue

        mask = Image.new('L', (w, h), 0)
        draw = ImageDraw.Draw(mask)
        draw.polygon([(float(x - minx), float(y - miny)) for x, y in outer], fill=255)
        for hole in holes:
            draw.polygon([(float(x - minx), float(y - miny)) for x, y in hole], fill=0)

        arr = np.asarray(mask)
        count = int((arr > 0).sum())
        if count == 0:
            continue

        # Эрозия убирает пиксели на границе крыши (черепица/кромка/тени).
        eroded_img = mask.filter(ImageFilter.MinFilter(3))
        eroded = np.asarray(eroded_img)
        eroded_count = int((eroded > 0).sum())
        used = eroded if eroded_count >= max(2, int(count * 0.2)) else arr

        ys, xs = np.nonzero(used > 0)
        if len(xs) == 0:
            continue
        if len(xs) > max_samples:
            take = np.linspace(0, len(xs) - 1, max_samples).astype(int)
            xs = xs[take]
            ys = ys[take]
        for x, y in zip(xs, ys):
            points.append((idx, minx + float(x) + 0.5, miny + float(y) + 0.5))
    return points


def chunk_cache_path(cache_dir: Path, zoom: int, x0: int, y0: int, w: int, h: int) -> Path:
    return cache_dir / f'z{zoom}_{x0}_{y0}_{w}x{h}.img'


def fetch_chunk(
    cache_dir: Path,
    zoom: int,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    retries: int = 3,
) -> Path:
    w, h = x1 - x0, y1 - y0
    path = chunk_cache_path(cache_dir, zoom, x0, y0, w, h)
    if path.exists() and path.stat().st_size > 1000:
        return path

    bbox = world_px_rect_to_merc_bbox(x0, y0, x1, y1, zoom)
    params = urllib.parse.urlencode({
        'bbox': ','.join(f'{v:.4f}' for v in bbox),
        'bboxSR': '3857',
        'imageSR': '3857',
        'size': f'{w},{h}',
        'format': 'jpg',
        'f': 'image',
    })
    url = f'{ESRI_EXPORT}?{params}'
    last_err = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': 'Omsk3D-roof-recognition/1.0',
                'Accept': 'image/jpeg,image/*;q=0.9,*/*;q=0.5',
            })
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = resp.read()
                content_type = resp.headers.get('Content-Type', '')
            if not data or not content_type.startswith('image'):
                preview = data[:200].decode('utf8', errors='replace') if data else ''
                raise RuntimeError(f'не изображение ({content_type}): {preview}')
            with Image.open(io.BytesIO(data)) as img:
                if img.size != (w, h):
                    raise RuntimeError(f'размер {img.size} вместо {(w, h)}')
            path.write_bytes(data)
            return path
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            if attempt < retries:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f'чанк {x0},{y0} {w}x{h} не скачан: {last_err}')


def classify_color(rgb: np.ndarray, group: str) -> str:
    """Классифицирует медианный цвет крыши в id кровельного материала."""
    r, g, b = (float(v) / 255.0 for v in rgb)
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    hue = h * 360.0

    # Синие металлические кровли
    if s >= 0.32 and 185 <= hue <= 255 and v >= 0.14:
        return 'roof_metal_blue'

    # Зелёные / бирюзовые / тёмно-зелёные кровли.
    # Порог насыщенности выше, чтобы серо-зелёные крыши и кроны не уходили в зелёные.
    if s >= 0.34 and 80 <= hue <= 185 and v >= 0.08:
        if v < 0.30:
            return 'roof_metal_dark_green'
        return 'roof_metal_green'

    # Красные / терракотовые / коричневые скаты
    if s >= 0.22 and (hue <= 50 or hue >= 340):
        if hue <= 34 or hue >= 340:
            if v >= 0.47 and s >= 0.38:
                return 'roof_tiles_terracotta'
            if v <= 0.43 or s >= 0.55:
                return 'roof_tiles_red'
            if 14 <= hue <= 50 and s < 0.40 and v >= 0.34:
                return 'roof_tiles_brown'
            return 'roof_tiles_red' if hue < 15 or hue > 340 else 'roof_tiles_terracotta'

    # Светлые / белые / серебристые
    if v >= 0.58:
        if group == 'private':
            return 'roof_metal' if v >= 0.66 else 'roof_tiles'
        if group == 'industrial':
            return 'roof_flat_light' if v >= 0.72 else 'roof_metal'
        return 'roof_flat_light'

    # Тёмные
    if v <= 0.26:
        if group == 'private':
            return 'roof_tiles_dark'
        return 'roof_flat_dark'

    # Средние серые
    if group == 'private':
        return 'roof_tiles_dark' if v < 0.34 else 'roof_tiles'
    if group == 'industrial':
        return 'roof_flat' if v < 0.45 else 'roof_metal'
    return 'roof_flat' if v < 0.52 else 'roof_flat_light'


def rgb_to_hex(rgb: np.ndarray) -> str:
    vals = [max(0, min(255, int(round(float(v))))) for v in rgb]
    return '#{:02x}{:02x}{:02x}'.format(*vals)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zoom', type=int, default=17)
    parser.add_argument('--chunk', type=int, default=2048)
    parser.add_argument('--max-samples', type=int, default=24)
    parser.add_argument('--min-confidence', type=float, default=0.28)
    parser.add_argument('--limit', type=int, default=0, help='обработать только первые N зданий (отладка)')
    parser.add_argument('--geojson', default=str(DEFAULT_GEOJSON))
    parser.add_argument('--out', default=str(DEFAULT_OUT))
    parser.add_argument('--cache', default=str(DEFAULT_CACHE))
    args = parser.parse_args()

    cache_dir = Path(args.cache)
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path = Path(args.out)

    with open(args.geojson, encoding='utf8') as f:
        geojson = json.load(f)
    features = geojson.get('features') or []
    features = [ft for ft in features if feature_polygons(ft)]
    if args.limit > 0:
        features = features[:args.limit]
    print(f'зданий к обработке: {len(features)}', flush=True)

    # Генерируем точки выборки и раскладываем их по чанкам.
    all_points: list[tuple[int, float, float]] = []
    for idx, ft in enumerate(features):
        all_points.extend(sample_points_for_feature(ft, args.zoom, idx, args.max_samples))
        if idx and idx % 5000 == 0:
            print(f'  маски: {idx}/{len(features)}', flush=True)
    print(f'точек выборки: {len(all_points)}', flush=True)

    if not all_points:
        raise SystemExit('нет точек выборки — проверьте геометрию/зум')

    gx = np.array([p[1] for p in all_points], dtype=np.float64)
    gy = np.array([p[2] for p in all_points], dtype=np.float64)
    full_x0 = int(math.floor(float(gx.min()))) - 2
    full_y0 = int(math.floor(float(gy.min()))) - 2
    full_x1 = int(math.ceil(float(gx.max()))) + 2
    full_y1 = int(math.ceil(float(gy.max()))) + 2
    chunk = args.chunk
    nx = math.ceil((full_x1 - full_x0) / chunk)
    ny = math.ceil((full_y1 - full_y0) / chunk)
    print(f'сетка снимков: {nx} x {ny} = {nx * ny} чанков {chunk}px, z={args.zoom}', flush=True)

    # Группируем выборку по чанкам: (ci, cj) -> массивы (bldg_idx, lx, ly)
    chunk_buckets: dict[tuple[int, int], list[tuple[int, int, int]]] = {}
    for bidx, px, py in all_points:
        ci = int((px - full_x0) // chunk)
        cj = int((py - full_y0) // chunk)
        cx0 = full_x0 + ci * chunk
        cy0 = full_y0 + cj * chunk
        cx1 = min(full_x1, cx0 + chunk)
        cy1 = min(full_y1, cy0 + chunk)
        lx = int(math.floor(px - cx0))
        ly = int(math.floor(py - cy0))
        if lx < 0 or ly < 0 or lx >= cx1 - cx0 or ly >= cy1 - cy0:
            continue
        chunk_buckets.setdefault((ci, cj), []).append((bidx, lx, ly))

    # Скачиваем недостающие чанки параллельно (кэш переиспользуется).
    chunk_specs = []
    for (ci, cj) in sorted(chunk_buckets):
        cx0 = full_x0 + ci * chunk
        cy0 = full_y0 + cj * chunk
        cx1 = min(full_x1, cx0 + chunk)
        cy1 = min(full_y1, cy0 + chunk)
        chunk_specs.append((ci, cj, cx0, cy0, cx1, cy1))
    failed_chunks: set[tuple[int, int]] = set()
    if chunk_specs:
        print(f'загрузка чанков: {len(chunk_specs)} (до 6 параллельно)', flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futures = {
                ex.submit(fetch_chunk, cache_dir, args.zoom, cx0, cy0, cx1, cy1): (ci, cj)
                for ci, cj, cx0, cy0, cx1, cy1 in chunk_specs
            }
            finished = 0
            for fut in concurrent.futures.as_completed(futures):
                ci, cj = futures[fut]
                try:
                    fut.result()
                except Exception as exc:  # noqa: BLE001
                    failed_chunks.add((ci, cj))
                    print(f'  ! чанк {ci},{cj}: {exc}', file=sys.stderr, flush=True)
                finished += 1
                if finished == 1 or finished % 5 == 0 or finished == len(chunk_specs):
                    print(f'  чанки: {finished}/{len(chunk_specs)}', flush=True)

    samples: list[list[tuple[int, int, int]]] = [[] for _ in features]
    done = 0
    total_chunks = len(chunk_specs)
    for ci, cj, cx0, cy0, cx1, cy1 in chunk_specs:
        if (ci, cj) in failed_chunks:
            continue
        pts = chunk_buckets[(ci, cj)]
        img_path = chunk_cache_path(cache_dir, args.zoom, cx0, cy0, cx1 - cx0, cy1 - cy0)
        with Image.open(img_path) as img:
            arr = np.asarray(img.convert('RGB'), dtype=np.uint8)
        for bidx, lx, ly in pts:
            r, g, b = arr[ly, lx]
            samples[bidx].append((int(r), int(g), int(b)))
        done += 1
        if done == 1 or done % 5 == 0 or done == total_chunks:
            print(f'  снимки: {done}/{total_chunks}', flush=True)

    # Классификация по зданиям.
    buildings: dict[str, dict] = {}
    stats_materials: dict[str, int] = {}
    low_conf = 0
    no_samples = 0
    for idx, ft in enumerate(features):
        pts_colors = samples[idx]
        if not pts_colors:
            no_samples += 1
            continue
        colors = np.array(pts_colors, dtype=np.float32)
        med = np.median(colors, axis=0)
        dist = np.linalg.norm(colors - med, axis=1)
        inliers = colors[dist <= 72.0]
        if len(inliers) == 0:
            inliers = colors
        refined = np.median(inliers, axis=0)
        inlier_ratio = len(inliers) / len(colors)
        confidence = inlier_ratio * min(1.0, len(colors) / 8.0)
        if confidence < args.min_confidence:
            low_conf += 1
            continue

        props = ft.get('properties') or {}
        bid = feature_id(ft, idx)
        group = type_group(props.get('building') or 'yes')
        material = classify_color(refined, group)
        buildings[bid] = {
            'material': material,
            'confidence': round(float(confidence), 3),
            'color': rgb_to_hex(refined),
        }
        stats_materials[material] = stats_materials.get(material, 0) + 1

    payload = {
        'version': 1,
        'source': 'Esri World Imagery',
        'sourceUrl': 'https://server.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer',
        'attribution': 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
        'zoom': args.zoom,
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'count': len(buildings),
        'stats': {
            'features': len(features),
            'recognized': len(buildings),
            'lowConfidence': low_conf,
            'noSamples': no_samples,
            'materials': dict(sorted(stats_materials.items(), key=lambda kv: -kv[1])),
        },
        'buildings': buildings,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print(f'распознано: {len(buildings)} / {len(features)}; низкая уверенность: {low_conf}; без точек: {no_samples}', flush=True)
    print('материалы:', ', '.join(f'{k}={v}' for k, v in payload['stats']['materials'].items()), flush=True)
    print(f'записано: {out_path}', flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
