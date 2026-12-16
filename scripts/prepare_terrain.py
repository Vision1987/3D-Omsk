#!/usr/bin/env python3
"""Подготовка локального DEM-рельефа Omsk из AWS Terrain Tiles (Terrarium).

Скачивает тайлы z13, декодирует height = (R*256 + G + B/256) - 32768,
пересчитывает в локальную проекцию createProjection (1 ед. = 1 м),
сглаживает, учитывает водную маску omsk_water.geojson и пишет
public/data/omsk_terrain.json.

Запуск: python scripts/prepare_terrain.py [--cell 40] [--zoom 13]
Кэш тайлов: системный temp (вне репозитория).
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import math
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BUILDINGS = ROOT / 'public' / 'data' / 'omsk_buildings.geojson'
WATER = ROOT / 'public' / 'data' / 'omsk_water.geojson'
OUT = ROOT / 'public' / 'data' / 'omsk_terrain.json'
TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
MARGIN_M = 1000.0


def load_buildings_bbox():
    geo = json.loads(BUILDINGS.read_text(encoding='utf8'))
    min_lon = min_lat = float('inf')
    max_lon = max_lat = float('-inf')
    count = 0
    for f in geo.get('features', []):
        g = f.get('geometry') or {}
        t = g.get('type')
        polys = [g['coordinates']] if t == 'Polygon' else g['coordinates'] if t == 'MultiPolygon' else []
        for rings in polys:
            count += 1
            for ring in rings:
                for lon, lat in ring:
                    if lon < min_lon: min_lon = lon
                    if lon > max_lon: max_lon = lon
                    if lat < min_lat: min_lat = lat
                    if lat > max_lat: max_lat = lat
    if count == 0:
        raise SystemExit('В выгрузке нет полигонов зданий')
    return min_lon, max_lon, min_lat, max_lat


def make_projection(min_lon, max_lon, min_lat, max_lat):
    lon0 = (min_lon + max_lon) / 2
    lat0 = (min_lat + max_lat) / 2
    kx = 111320.0 * math.cos(math.radians(lat0))
    kz = 110574.0

    def project(lon, lat):
        return (lon - lon0) * kx, (lat - lat0) * kz

    def unproject(x, z):
        return lon0 + x / kx, lat0 + z / kz

    sw = project(min_lon, min_lat)
    ne = project(max_lon, max_lat)
    bounds = {
        'minX': min(sw[0], ne[0]), 'maxX': max(sw[0], ne[0]),
        'minZ': min(sw[1], ne[1]), 'maxZ': max(sw[1], ne[1]),
    }
    return {
        'lon0': lon0, 'lat0': lat0, 'kx': kx, 'kz': kz,
        'project': project, 'unproject': unproject, 'bounds': bounds,
    }


def lonlat_to_tile(lon, lat, z):
    n = 2 ** z
    x = int(math.floor((lon + 180.0) / 360.0 * n))
    lat_rad = math.radians(lat)
    y = int(math.floor((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n))
    x = max(0, min(n - 1, x))
    y = max(0, min(n - 1, y))
    return x, y


def lonlat_to_global_pixel(lon, lat, z):
    n = 2 ** z
    lat_rad = math.radians(lat)
    px = (lon + 180.0) / 360.0 * n * 256.0
    py = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n * 256.0
    return px, py


def download_tile(z, x, y, cache_dir: Path, retries=3):
    path = cache_dir / f'{z}_{x}_{y}.png'
    if path.exists() and path.stat().st_size > 100:
        return path
    url = TILE_URL.format(z=z, x=x, y=y)
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Omsk3D-terrain/1.0'})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            path.write_bytes(data)
            return path
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(1.0 + attempt)
    raise RuntimeError(f'тайл {z}/{x}/{y} не скачан: {last}')


def decode_tile(path: Path) -> np.ndarray:
    img = Image.open(path).convert('RGB')
    arr = np.asarray(img, dtype=np.float64)
    return arr[:, :, 0] * 256.0 + arr[:, :, 1] + arr[:, :, 2] / 256.0 - 32768.0


def sample_mosaic(mosaic: np.ndarray, px: float, py: float, off_x: float, off_y: float) -> float:
    u = px - off_x
    v = py - off_y
    h, w = mosaic.shape
    if u < 0 or v < 0 or u > w - 1 or v > h - 1:
        # заполняем крайними значениями (край bbox редко выходит за тайлы)
        u = min(max(u, 0.0), w - 1.0)
        v = min(max(v, 0.0), h - 1.0)
    x0 = int(math.floor(u)); y0 = int(math.floor(v))
    x1 = min(x0 + 1, w - 1); y1 = min(y0 + 1, h - 1)
    dx = u - x0; dy = v - y0
    a = mosaic[y0, x0] * (1 - dx) + mosaic[y0, x1] * dx
    b = mosaic[y1, x0] * (1 - dx) + mosaic[y1, x1] * dx
    return float(a * (1 - dy) + b * dy)


def gaussian_blur(arr: np.ndarray, sigma=0.9):
    radius = max(1, int(math.ceil(sigma * 2.5)))
    xs = np.arange(-radius, radius + 1)
    kernel = np.exp(-(xs * xs) / (2 * sigma * sigma))
    kernel /= kernel.sum()
    out = arr.copy()
    for axis in (0, 1):
        pad = [(0, 0), (0, 0)]
        pad[axis] = (radius, radius)
        padded = np.pad(out, pad, mode='edge')
        acc = np.zeros_like(out)
        for k, weight in zip(range(-radius, radius + 1), kernel):
            if axis == 0:
                acc += weight * padded[radius + k:radius + k + out.shape[0], :]
            else:
                acc += weight * padded[:, radius + k:radius + k + out.shape[1]]
        out = acc
    return out


def point_in_ring(x, z, ring):
    inside = False
    n = len(ring)
    for i in range(n):
        x1, z1 = ring[i]
        x2, z2 = ring[(i + 1) % n]
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
            inside = not inside
    return inside


def load_water_polygons(projection):
    if not WATER.exists():
        return []
    geo = json.loads(WATER.read_text(encoding='utf8'))
    polys = []
    for f in geo.get('features', []):
        g = f.get('geometry') or {}
        t = g.get('type')
        parts = [g['coordinates']] if t == 'Polygon' else g['coordinates'] if t == 'MultiPolygon' else []
        props = f.get('properties') or {}
        for rings in parts:
            outer = [projection['project'](lon, lat) for lon, lat in rings[0]]
            if len(outer) < 3:
                continue
            holes = [[projection['project'](lon, lat) for lon, lat in h] for h in rings[1:]]
            polys.append({'outer': outer, 'holes': holes, 'props': props})
    return polys


def is_river_feature(props):
    name = str(props.get('name') or '')
    return ('Иртыш' in name or 'Омь' in name
            or props.get('water') == 'river'
            or props.get('waterway') == 'river')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--zoom', type=int, default=13)
    parser.add_argument('--cell', type=float, default=40.0)
    parser.add_argument('--sigma', type=float, default=0.9)
    parser.add_argument('--out', default=str(OUT))
    args = parser.parse_args()

    min_lon, max_lon, min_lat, max_lat = load_buildings_bbox()
    proj = make_projection(min_lon, max_lon, min_lat, max_lat)
    b = proj['bounds']
    min_x = b['minX'] - MARGIN_M
    max_x = b['maxX'] + MARGIN_M
    min_z = b['minZ'] - MARGIN_M
    max_z = b['maxZ'] + MARGIN_M
    cell = args.cell
    width = int(math.ceil((max_x - min_x) / cell)) + 1
    height = int(math.ceil((max_z - min_z) / cell)) + 1
    origin_x = min_x
    origin_z = min_z

    # Запас lon/lat на тайл-мозаику
    pad_lon = 0.01
    pad_lat = 0.01
    tile_tr = lonlat_to_tile(min_lon - pad_lon, max_lat + pad_lat, args.zoom)
    tile_bl = lonlat_to_tile(max_lon + pad_lon, min_lat - pad_lat, args.zoom)
    tx0, tx1 = tile_tr[0], tile_bl[0]
    ty0, ty1 = tile_tr[1], tile_bl[1]
    print(f'bbox lon {min_lon:.5f}..{max_lon:.5f}, lat {min_lat:.5f}..{max_lat:.5f}')
    print(f'сетка {width}x{height} @ {cell} м; тайлы z={args.zoom} x {tx0}..{tx1}, y {ty0}..{ty1}')

    cache_dir = Path(tempfile.gettempdir()) / 'omsk3d-terrain-cache'
    cache_dir.mkdir(parents=True, exist_ok=True)
    tiles = [(x, y) for x in range(tx0, tx1 + 1) for y in range(ty0, ty1 + 1)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futures = {ex.submit(download_tile, args.zoom, x, y, cache_dir): (x, y) for x, y in tiles}
        paths = {}
        for fut in concurrent.futures.as_completed(futures):
            x, y = futures[fut]
            paths[(x, y)] = fut.result()
    mosaic_w = (tx1 - tx0 + 1) * 256
    mosaic_h = (ty1 - ty0 + 1) * 256
    mosaic = np.zeros((mosaic_h, mosaic_w), dtype=np.float64)
    for x, y in tiles:
        arr = decode_tile(paths[(x, y)])
        ox = (x - tx0) * 256
        oy = (y - ty0) * 256
        mosaic[oy:oy + 256, ox:ox + 256] = arr
    off_x, off_y = tx0 * 256.0, ty0 * 256.0

    # Высоты в узлах локальной сетки
    heights = np.zeros((height, width), dtype=np.float64)
    lons = np.zeros(width, dtype=np.float64)
    lats = np.zeros(height, dtype=np.float64)
    for ix in range(width):
        lons[ix] = proj['unproject'](origin_x + ix * cell, origin_z)[0]
    for iz in range(height):
        lats[iz] = proj['unproject'](origin_x, origin_z + iz * cell)[1]
    for iz in range(height):
        lat = lats[iz]
        for ix in range(width):
            lon = lons[ix]
            px, py = lonlat_to_global_pixel(lon, lat, args.zoom)
            heights[iz, ix] = sample_mosaic(mosaic, px, py, off_x, off_y)

    # Водная маска: только главное русло (Иртыш/Омь/крупные river), без прудов
    # и ручьёв на высоком берегу — иначе единый waterLevel вырезает глубокие ямы.
    from PIL import ImageDraw
    water_features = load_water_polygons(proj)
    features = []
    for feat in water_features:
        mask_img = Image.new('L', (width, height), 0)
        draw = ImageDraw.Draw(mask_img)
        draw.polygon([((x - origin_x) / cell, (z - origin_z) / cell) for x, z in feat['outer']], fill=255)
        for hole in feat['holes']:
            draw.polygon([((x - origin_x) / cell, (z - origin_z) / cell) for x, z in hole], fill=0)
        m = np.asarray(mask_img) > 0
        nodes = int(m.sum())
        if nodes == 0:
            continue
        feat['mask'] = m
        feat['nodes'] = nodes
        feat['median'] = float(np.median(heights[m]))
        features.append(feat)

    water_mask = np.zeros((height, width), dtype=bool)
    water_level = float(np.percentile(heights, 5))
    if features:
        rivers = [f for f in features if is_river_feature(f['props'])]
        if not rivers:
            rivers = features
        max_nodes = max(f['nodes'] for f in rivers)
        selected = []
        for f in rivers:
            name = str(f['props'].get('name') or '')
            if 'Иртыш' in name or 'Омь' in name or f['nodes'] >= max(20, int(max_nodes * 0.02)):
                selected.append(f)
        if not selected:
            selected = rivers
        pool = np.concatenate([heights[f['mask']] for f in selected]) if selected else np.array([])
        if pool.size:
            water_level = float(np.percentile(pool, 45))
        accepted = [f for f in selected if f['median'] <= water_level + 8.0]
        if not accepted:
            accepted = [max(selected, key=lambda f: f['nodes'])]
        for f in accepted:
            water_mask |= f['mask']
        if water_mask.any():
            water_level = float(np.percentile(heights[water_mask], 45))
    print(f'водная маска (главное русло): {int(water_mask.sum())} узлов, waterLevel={water_level:.2f} м')

    # Сглаживание с сохранением крутых склонов
    smooth = gaussian_blur(heights, args.sigma)
    gz, gx = np.gradient(heights, cell)
    slope = np.hypot(gx, gz)
    weight = np.clip(1.0 - slope / 30.0, 0.25, 1.0)
    heights = heights + weight * (smooth - heights)

    # Плавное ложе и берег: русло растрируется в 4× и размывается до выборки в узлы,
    # чтобы кромка не наследовала ступеньки сетки 40 м. Суша у берега не опускается
    # ниже waterLevel (иначе у кромки воды появляются сухие «щели» и зазубрины).
    if water_mask.any():
        os = 4
        hi_w = (width - 1) * os + 1
        hi_h = (height - 1) * os + 1
        hi_img = Image.new('L', (hi_w, hi_h), 0)
        hi_draw = ImageDraw.Draw(hi_img)
        for feat in accepted:
            outer = [(((x - origin_x) / cell) * os, ((z - origin_z) / cell) * os) for x, z in feat['outer']]
            hi_draw.polygon(outer, fill=255)
            for hole in feat['holes']:
                pts = [(((x - origin_x) / cell) * os, ((z - origin_z) / cell) * os) for x, z in hole]
                hi_draw.polygon(pts, fill=0)
        hi_mask = np.asarray(hi_img) > 0
        hi_blur = gaussian_blur(hi_mask.astype(np.float64), 2.6 * os)
        w = hi_blur[::os, ::os]

        shore = water_level + 0.25
        outside = ~water_mask
        # У кромки вес воды максимален (w≈0.5), к суше плавно убывает.
        t = np.clip(w / 0.35, 0.0, 1.0)
        s = 1.0 - t * t * (3.0 - 2.0 * t)
        land = np.maximum(heights, shore)
        # Внутри русла у самой кромки дно поднимается почти до уреза воды,
        # чтобы линия пересечения с водой не давала щелей на сетке 40 м.
        inside_t = np.clip((w - 0.5) / 0.35, 0.0, 1.0)
        inside_h = water_level - 0.05 - 1.45 * inside_t
        heights = np.where(water_mask, inside_h, shore + (land - shore) * s)

        # Дополнительно сглаживаем полосу берега, сохраняя сушу выше уреза воды.
        bank = outside & (t > 0.02)
        bank_smooth = gaussian_blur(heights, 1.2)
        heights[bank] = 0.35 * heights[bank] + 0.65 * bank_smooth[bank]
        heights[outside] = np.maximum(heights[outside], water_level + 0.05)
        heights[water_mask] = np.minimum(heights[water_mask], water_level - 0.03)

    heights = np.round(heights, 2)
    payload = {
        'version': 1,
        'source': 'AWS Terrain Tiles (Terrarium / Mapzen)',
        'sourceUrl': TILE_URL,
        'attribution': 'AWS Terrain Tiles / Mapzen (SRTM, ETOPO); локальная обработка Omsk 3D',
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'zoom': args.zoom,
        'cellSize': cell,
        'width': width,
        'height': height,
        'origin': {'x': origin_x, 'z': origin_z},
        'bounds': {'minX': origin_x, 'maxX': origin_x + (width - 1) * cell,
                   'minZ': origin_z, 'maxZ': origin_z + (height - 1) * cell},
        'lon0': proj['lon0'], 'lat0': proj['lat0'], 'kx': proj['kx'], 'kz': proj['kz'],
        'waterLevel': round(water_level, 2),
        'minElevation': float(heights.min()),
        'maxElevation': float(heights.max()),
        'heights': [float(v) for v in heights.reshape(-1)],
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print(f'высоты: {payload["minElevation"]:.1f}..{payload["maxElevation"]:.1f} м; записано {out} ({out.stat().st_size} байт)')


if __name__ == '__main__':
    main()
