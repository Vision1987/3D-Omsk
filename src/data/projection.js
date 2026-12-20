/**
 * Локальная равнопромежуточная проекция lon/lat -> метры (design D1).
 * 1 юнит = 1 м, север = +Z, восток = +X. Начало координат — центр bbox.
 * Знаки важны: инверсия оси зеркалит карту и инвертирует обход колец
 * (стены ExtrudePolygon начинают смотреть внутрь).
 */
export function createProjection(features, reference = null) {
  let minLon = Infinity, maxLon = -Infinity;
  let minLat = Infinity, maxLat = -Infinity;

  for (const f of features) {
    const t = f.geometry?.type;
    const polys =
      t === 'Polygon' ? [f.geometry.coordinates] :
      t === 'MultiPolygon' ? f.geometry.coordinates : null;
    if (!polys) continue;
    for (const rings of polys) {
      for (const ring of rings) {
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }
  }

  const fixed = reference
    && Number.isFinite(Number(reference.lon0)) && Number.isFinite(Number(reference.lat0))
    && Number.isFinite(Number(reference.kx)) && Number.isFinite(Number(reference.kz));
  const lon0 = fixed ? Number(reference.lon0) : (minLon + maxLon) / 2;
  const lat0 = fixed ? Number(reference.lat0) : (minLat + maxLat) / 2;
  const kx = fixed ? Number(reference.kx) : 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kz = fixed ? Number(reference.kz) : 110574;

  const project = (lon, lat) => ({
    x: (lon - lon0) * kx,
    z: (lat - lat0) * kz,
  });

  // Обратное преобразование на тех же константах: round-trip точен до машинного эпсилон.
  const unproject = (x, z) => [lon0 + x / kx, lat0 + z / kz];

  const refBounds = reference && reference.bounds;
  const fixedBounds = fixed && refBounds
    && Number.isFinite(Number(refBounds.minX)) && Number.isFinite(Number(refBounds.maxX))
    && Number.isFinite(Number(refBounds.minZ)) && Number.isFinite(Number(refBounds.maxZ));
  let bounds;
  if (fixedBounds) {
    bounds = {
      minX: Number(refBounds.minX), maxX: Number(refBounds.maxX),
      minZ: Number(refBounds.minZ), maxZ: Number(refBounds.maxZ),
    };
  } else {
    const sw = project(minLon, minLat);
    const ne = project(maxLon, maxLat);
    bounds = {
      minX: Math.min(sw.x, ne.x),
      maxX: Math.max(sw.x, ne.x),
      minZ: Math.min(sw.z, ne.z),
      maxZ: Math.max(sw.z, ne.z),
    };
  }

  return {
    project,
    unproject,
    lon0,
    lat0,
    kx,
    kz,
    bounds,
    center: { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 },
    extent: { width: bounds.maxX - bounds.minX, depth: bounds.maxZ - bounds.minZ },
    // true — bounds уже заданы рамкой карты (не bbox зданий, маржу +1000 не добавлять).
    boundsFromFrame: fixedBounds,
  };
}
