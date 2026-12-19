/**
 * Регистрация серийных фасадов Омска в MaterialCatalog.
 * Базовые текстуры лежат в public/textures/omsk/<base>/ (см. scripts/prepare_series_textures.py).
 */
import { seriesMaterialId } from './materialResolver.js';

const SERIES_SOURCE = 'rustextures.ru (Птица Дятел, CC BY 4.0) + procedural windows';

/**
 * Добавляет материалы всех наборов из OmskBuildingMaterialPool в каталог
 * как скрытые (hidden) фасады: они доступны пайплайну и picking, но не
 * раздувают список ручного выбора в Edit Mode.
 */
export function registerSeriesMaterials(catalog, pool) {
  if (!catalog || !pool) return 0;
  let count = 0;

  for (const setId of pool.getTextureSetIds()) {
    const scale = pool.getScale(setId);
    const def = {
      id: seriesMaterialId(setId),
      channel: 'facade',
      label: `Серия — ${pool.getLabel(setId)}`,
      assetId: setId,
      source: SERIES_SOURCE,
      sourceUrl: 'https://rustextures.ru/',
      license: 'CC-BY-4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      tileWidth: scale.tileWidthMeters,
      tileHeight: scale.tileHeightMeters,
      roughness: 0.85,
      metallic: 0,
      osmTag: 'panel',
      hidden: true,
      series: true,
      seriesTextureSet: setId,
      maps: {
        albedo: pool.getAlbedoRelativePath(setId),
        normal: `omsk/${pool.getLayout(setId)?.base || 'khrush_panel'}/normal.jpg`,
        roughness: pool.getRoughnessRelativePath(setId),
      },
    };
    const material = pool.getOrCreateMaterial(setId);
    if (catalog.registerExternalMaterial(def, material)) count++;
  }
  return count;
}
