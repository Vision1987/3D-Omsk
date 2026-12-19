/**
 * Режим детализации серийных фасадов: full | silhouette | off.
 * Источник: URL (?seriesDetails=... или ?quality=...), иначе значение качества
 * (по умолчанию full — как в design.md).
 */
export const SERIES_DETAIL_MODES = ['full', 'silhouette', 'off'];

export function normalizeSeriesDetailsMode(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return SERIES_DETAIL_MODES.includes(v) ? v : null;
}

export function getSeriesDetailsMode(search = '', quality = null) {
  let params;
  try {
    params = new URLSearchParams(String(search || ''));
  } catch {
    params = new URLSearchParams('');
  }
  const explicit = normalizeSeriesDetailsMode(params.get('seriesDetails'))
    || normalizeSeriesDetailsMode(params.get('seriesDetailsMode'));
  if (explicit) return explicit;

  const q = String(params.get('quality') || quality || '').trim().toLowerCase();
  if (q === 'low') return 'off';
  if (q === 'silhouette') return 'silhouette';
  return 'full';
}
