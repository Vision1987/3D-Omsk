import {
  Scene,
  PBRMaterial,
  Texture,
  Color3,
} from '@babylonjs/core';
import type { BuildingTags } from './omskSeriesMapper.ts';

export interface TextureScaleConfig {
  /** Ширина 1 тайла текстуры в метрах (например, 1 панель или 1 секция) */
  tileWidthMeters: number;
  /** Высота 1 тайла текстуры в метрах (например, 1 этаж) */
  tileHeightMeters: number;
}

export interface SeriesTextureLayout {
  /** Базовая папка в /textures/omsk/<base>/ с картами albedo/normal/roughness */
  base: string;
  /** Человекочитаемое название серии для UI/отладки */
  label: string;
  /** Множитель цвета albedo поверх общей текстуры (опционально) */
  tint?: string;
}

export interface PoolOptions {
  /** Фабрика текстур (подменяется в headless-проверках) */
  textureFactory?: (url: string, scene: Scene) => Texture;
  /** plain — wall.jpg (без окон, для стеклянных окон); windowed — legacy albedo.jpg */
  wallVariant?: 'plain' | 'windowed';
}

/**
 * Физический шаг тайлинга для серий Омска (ширина секции × высота этажа).
 */
export const SERIES_UV_SCALES: Record<string, TextureScaleConfig> = {
  // Сталинки: высокие потолки и широкий шаг окон
  stalin_brick_stucco_204: { tileWidthMeters: 3.6, tileHeightMeters: 3.1 },
  stalin_stucco_shops: { tileWidthMeters: 3.6, tileHeightMeters: 3.1 },
  stalin_brick_stucco_207: { tileWidthMeters: 3.6, tileHeightMeters: 3.1 },
  stalin_brick_211: { tileWidthMeters: 3.5, tileHeightMeters: 3.1 },
  stalin_brick_228: { tileWidthMeters: 3.5, tileHeightMeters: 3.1 },
  stalin_brick_405: { tileWidthMeters: 3.5, tileHeightMeters: 3.1 },
  stalin_brick_410: { tileWidthMeters: 3.5, tileHeightMeters: 3.1 },
  stalin_brick_418: { tileWidthMeters: 3.5, tileHeightMeters: 3.1 },

  // Хрущёвки кирпичные и блочные
  khrush_brick_439: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_brick_447s: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_brick_447: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_brick_511: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_block_434: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_block_510: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  khrush_brick_ii29: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },

  // Хрущёвки панельные
  khrush_stucco_beige: { tileWidthMeters: 3.6, tileHeightMeters: 3.1 },
  khrush_panel_335_om: { tileWidthMeters: 2.8, tileHeightMeters: 2.7 },
  khrush_panel_335_pk: { tileWidthMeters: 2.8, tileHeightMeters: 2.7 },
  khrush_panel_335: { tileWidthMeters: 2.8, tileHeightMeters: 2.7 },
  khrush_panel_464a: { tileWidthMeters: 3.2, tileHeightMeters: 2.7 },
  khrush_panel_464: { tileWidthMeters: 3.2, tileHeightMeters: 2.7 },
  khrush_panel_467: { tileWidthMeters: 3.0, tileHeightMeters: 2.7 },
  khrush_panel_468: { tileWidthMeters: 3.0, tileHeightMeters: 2.7 },
  khrush_panel_515: { tileWidthMeters: 3.0, tileHeightMeters: 2.7 },

  // Брежневки и позднесоветские серии омского ДСК
  brezh_panel_464d: { tileWidthMeters: 3.2, tileHeightMeters: 2.8 },
  late_panel_90_omsk: { tileWidthMeters: 3.4, tileHeightMeters: 2.8 },
  late_panel_97_omsk: { tileWidthMeters: 3.4, tileHeightMeters: 2.8 },
  late_panel_121: { tileWidthMeters: 3.2, tileHeightMeters: 2.8 },
  late_panel_83: { tileWidthMeters: 3.2, tileHeightMeters: 2.8 },
  brezh_brick_85: { tileWidthMeters: 3.0, tileHeightMeters: 2.8 },
  brezh_brick_86: { tileWidthMeters: 3.0, tileHeightMeters: 2.8 },
  brezh_block_ii18: { tileWidthMeters: 2.8, tileHeightMeters: 2.75 },

  // Фолбэки (нет точной серии)
  fallback_brick_khrush: { tileWidthMeters: 3.0, tileHeightMeters: 2.75 },
  fallback_brick_brezh: { tileWidthMeters: 3.0, tileHeightMeters: 2.8 },
  fallback_panel_khrush: { tileWidthMeters: 3.0, tileHeightMeters: 2.7 },
  fallback_panel_brezh: { tileWidthMeters: 3.4, tileHeightMeters: 2.8 },
  fallback_brick_highrise: { tileWidthMeters: 3.4, tileHeightMeters: 3.0 },
  fallback_panel_highrise: { tileWidthMeters: 3.6, tileHeightMeters: 3.0 },

  // Высотки Красный Путь 101–105 (белый/жёлтый кирпич + красный кирпич 2 нижних этажа)
  kp_white_yellow_brick: { tileWidthMeters: 3.6, tileHeightMeters: 3.0 },
  kp_red_brick: { tileWidthMeters: 3.6, tileHeightMeters: 3.0 },

  default: { tileWidthMeters: 3.0, tileHeightMeters: 2.8 },
};

/**
 * Соответствие textureSetId -> общей папке базовой текстуры.
 * Разные серии одной эпохи/материала переиспользуют одну бесшовную основу
 * и различаются оттенком, поэтому в public/textures/omsk/ лежат только базы.
 */
/**
 * Базы с физически метрической текстурой: один тайл = width×height метров.
 * Для них plain-стены получают UV в метрах, а не по байкам/этажам.
 */
export const SERIES_TEXTURE_PHYSICAL_TILE_METERS: Record<
  string,
  { width: number; height: number }
> = {
  brezh_panel: { width: 1, height: 1 },
};

export const SERIES_TEXTURE_LAYOUT: Record<string, SeriesTextureLayout> = {
  stalin_brick_stucco_204: { base: 'stalin_stucco', label: 'Сталинка 1-204 (штукатурка)', tint: '#e8dfcf' },
  stalin_stucco_shops: { base: 'stalin_stucco', label: 'Сталинка 5 эт. с магазинами (штукатурка)', tint: '#ffc287' },
  stalin_brick_stucco_207: { base: 'stalin_stucco', label: 'Сталинка 1-207 (штукатурка)', tint: '#d9cfbf' },
  stalin_brick_211: { base: 'stalin_brick', label: 'Сталинка 1-211 (кирпич)', tint: '#d9b590' },
  stalin_brick_228: { base: 'stalin_brick', label: 'Сталинка 1-228 (кирпич)', tint: '#cba182' },
  stalin_brick_405: { base: 'stalin_stucco', label: 'Сталинка 1-405 (штукатурка)', tint: '#d8c6a8' },
  stalin_brick_410: { base: 'stalin_brick', label: 'Сталинка 1-410 (кирпич)', tint: '#be917a' },
  stalin_brick_418: { base: 'stalin_brick', label: 'Сталинка 1-418 (кирпич)', tint: '#d0b69c' },

  khrush_brick_439: { base: 'khrush_brick', label: 'Хрущёвка 1-439 (кирпич)', tint: '#dcc9ac' },
  khrush_brick_447s: { base: 'khrush_brick', label: 'Хрущёвка 1-447С (кирпич)', tint: '#d2b198' },
  khrush_brick_447: { base: 'khrush_brick', label: 'Хрущёвка 1-447 (кирпич)', tint: '#c9a78e' },
  khrush_brick_511: { base: 'khrush_brick', label: 'Хрущёвка 1-511 (кирпич)', tint: '#ccb8a0' },
  khrush_block_434: { base: 'khrush_block', label: 'Хрущёвка 1-434 (блок)', tint: '#cbc6bc' },
  khrush_block_510: { base: 'khrush_block', label: 'Хрущёвка 1-510 (блок)', tint: '#d5d1c6' },
  khrush_brick_ii29: { base: 'khrush_brick', label: 'Хрущёвка II-29 (кирпич)', tint: '#bb9d85' },

  khrush_stucco_beige: { base: 'stalin_stucco', label: 'Хрущёвка — бежевая штукатурка (правый берег)', tint: '#ffc287' },
  khrush_panel_335_om: { base: 'khrush_panel', label: 'Хрущёвка 1-335-ОМ (панель)', tint: '#d0d2ce' },
  khrush_panel_335_pk: { base: 'khrush_panel', label: 'Хрущёвка 1-335ПК (панель)', tint: '#c5cacc' },
  khrush_panel_335: { base: 'khrush_panel', label: 'Хрущёвка 1-335 (панель)', tint: '#d6d7d1' },
  khrush_panel_464a: { base: 'khrush_panel', label: 'Хрущёвка 1-464А (панель)', tint: '#d0d7dc' },
  khrush_panel_464: { base: 'khrush_panel', label: 'Хрущёвка 1-464 (панель)', tint: '#d9dad3' },
  khrush_panel_467: { base: 'khrush_panel', label: 'Хрущёвка 1-467 (панель)', tint: '#caced0' },
  khrush_panel_468: { base: 'khrush_panel', label: 'Хрущёвка 1-468 (панель)', tint: '#d3d1c9' },
  khrush_panel_515: { base: 'khrush_panel', label: 'Хрущёвка 1-515 (панель)', tint: '#c7c9c5' },

  brezh_panel_464d: { base: 'brezh_panel', label: 'Брежневка 1-464Д (панель)' },
  late_panel_90_omsk: { base: 'late_panel', label: 'ОКПС-90 / Омск-90 (панель)', tint: '#dacfb6' },
  late_panel_97_omsk: { base: 'late_panel', label: 'ОКПС-97 / 97 серия (панель)', tint: '#d0cab9' },
  late_panel_121: { base: 'late_panel', label: '111-121 (панель)', tint: '#d3c7b2' },
  late_panel_83: { base: 'late_panel', label: '111-83 (панель)', tint: '#cec9bf' },
  brezh_brick_85: { base: 'brezh_brick', label: '114-85 (кирпич)', tint: '#caa98d' },
  brezh_brick_86: { base: 'brezh_brick', label: '114-86 (кирпич)', tint: '#c0a48d' },
  brezh_block_ii18: { base: 'brezh_block', label: 'II-18/9, II-18/12 (блок)', tint: '#d0cec7' },

  fallback_brick_khrush: { base: 'khrush_brick', label: 'Хрущёвка, кирпич (fallback)', tint: '#c8a78f' },
  fallback_brick_brezh: { base: 'brezh_brick', label: 'Брежневка, кирпич (fallback)', tint: '#c1a189' },
  fallback_panel_khrush: { base: 'khrush_panel', label: 'Хрущёвка, панель (fallback)', tint: '#d0d2cf' },
  fallback_panel_brezh: { base: 'brezh_panel', label: 'Брежневка, панель (fallback)' },
  // Высотные дома (13+ этажей / 39+ м) без точной серии: современные/поздние
  // индивидуальные проекты — без «брежневской» плитки brezh_panel.
  fallback_panel_highrise: { base: 'late_panel', label: 'Высотный дом, панель (fallback)', tint: '#d7dde2' },
  fallback_brick_highrise: { base: 'brezh_brick', label: 'Высотный дом, кирпич/монолит (fallback)', tint: '#d6c8b7' },

  // Группа высоток Красный Путь 101–105 (референс: белый/жёлтый кирпич, 2 нижних этажа красный)
  kp_white_yellow_brick: { base: 'kp_white_yellow_brick', label: 'Красный Путь 101–105: белый/жёлтый кирпич' },
  kp_red_brick: { base: 'kp_red_brick', label: 'Красный Путь 101–105: красный кирпич (2 нижних этажа)' },
};

export class OmskBuildingMaterialPool {
  private scene: Scene;
  private baseTextureUrl: string;
  private textureFactory: (url: string, scene: Scene) => Texture;
  private wallVariant: 'plain' | 'windowed';
  private materials = new Map<string, PBRMaterial>();
  private textures = new Map<string, Texture>();
  private roofMaterial: PBRMaterial;

  constructor(scene: Scene, baseTextureUrl = '/textures/omsk', options: PoolOptions = {}) {
    this.scene = scene;
    this.baseTextureUrl = baseTextureUrl.replace(/\/+$/, '');
    this.wallVariant = options.wallVariant === 'windowed' ? 'windowed' : 'plain';
    this.textureFactory = options.textureFactory
      || ((url, sc) => new Texture(url, sc, false, true));

    // Общий материал для плоских/рубероидных крыш (используется автономными вызовами)
    this.roofMaterial = new PBRMaterial('omsk_roof_mat', this.scene);
    this.roofMaterial.albedoColor = new Color3(0.22, 0.23, 0.25);
    this.roofMaterial.roughness = 0.92;
    this.roofMaterial.metallic = 0.0;
    this.roofMaterial.useLogarithmicDepth = true;
  }

  public hasTextureSet(textureSetId: string): boolean {
    return Boolean(SERIES_TEXTURE_LAYOUT[textureSetId]);
  }

  public getTextureSetIds(): string[] {
    return Object.keys(SERIES_TEXTURE_LAYOUT);
  }

  public getLayout(textureSetId: string): SeriesTextureLayout | null {
    return SERIES_TEXTURE_LAYOUT[textureSetId] || null;
  }

  public getLabel(textureSetId: string): string {
    return SERIES_TEXTURE_LAYOUT[textureSetId]?.label || textureSetId;
  }

  public getWallVariant(): 'plain' | 'windowed' {
    return this.wallVariant;
  }

  public getAlbedoRelativePath(textureSetId: string): string {
    const base = SERIES_TEXTURE_LAYOUT[textureSetId]?.base || 'khrush_panel';
    return `omsk/${base}/${this.wallVariant === 'windowed' ? 'albedo.jpg' : 'wall.jpg'}`;
  }

  public getRoughnessRelativePath(textureSetId: string): string {
    const base = SERIES_TEXTURE_LAYOUT[textureSetId]?.base || 'khrush_panel';
    return `omsk/${base}/${this.wallVariant === 'windowed' ? 'roughness.jpg' : 'wall_roughness.jpg'}`;
  }

  public getScale(textureSetId: string): TextureScaleConfig {
    return SERIES_UV_SCALES[textureSetId] || SERIES_UV_SCALES.default;
  }

  /** Физический размер тайла базовой текстуры (м) или null для старых панельных UV. */
  public getUvTileSize(textureSetId: string): { width: number; height: number } | null {
    const base = SERIES_TEXTURE_LAYOUT[textureSetId]?.base || '';
    const size = SERIES_TEXTURE_PHYSICAL_TILE_METERS[base];
    return size ? { width: size.width, height: size.height } : null;
  }

  private getTexture(relativePath: string, gammaSpace: boolean): Texture | null {
    const key = `${relativePath}|${gammaSpace}`;
    if (this.textures.has(key)) return this.textures.get(key) || null;

    const url = `${this.baseTextureUrl}/${relativePath}`;
    let tex: Texture | null = null;
    try {
      tex = this.textureFactory(url, this.scene);
    } catch {
      tex = null;
    }
    if (tex) {
      tex.wrapU = Texture.WRAP_ADDRESSMODE;
      tex.wrapV = Texture.WRAP_ADDRESSMODE;
      tex.anisotropicFilteringLevel = 4;
      if ('gammaSpace' in tex) tex.gammaSpace = gammaSpace;
    }
    this.textures.set(key, tex as Texture);
    return tex;
  }

  /**
   * Возвращает закэшированный PBRMaterial по ID набора текстур.
   */
  public getOrCreateMaterial(textureSetId: string): PBRMaterial {
    const existing = this.materials.get(textureSetId);
    if (existing) return existing;

    const layout = SERIES_TEXTURE_LAYOUT[textureSetId];
    const base = layout?.base || 'khrush_panel';

    const mat = new PBRMaterial(`mat_series_${textureSetId}`, this.scene);
    mat.useLogarithmicDepth = true;

    const plain = this.wallVariant !== 'windowed';
    const albedo = this.getTexture(`${base}/${plain ? 'wall.jpg' : 'albedo.jpg'}`, true);
    const normal = this.getTexture(`${base}/normal.jpg`, false);
    const roughness = this.getTexture(`${base}/${plain ? 'wall_roughness.jpg' : 'roughness.jpg'}`, false);

    if (albedo) mat.albedoTexture = albedo;
    mat.albedoColor = layout?.tint
      ? Color3.FromHexString(layout.tint)
      : new Color3(1, 1, 1);
    if (normal) {
      // Legacy off-режим: albedo/roughness уже собраны на один байк×этаж,
      // а normal.jpg остаётся метрической картой 1 м — повторяем её по байку/этажу.
      const physical = this.getUvTileSize(textureSetId);
      if (!plain && physical) {
        const scale = this.getScale(textureSetId);
        normal.uScale = scale.tileWidthMeters / physical.width;
        normal.vScale = scale.tileHeightMeters / physical.height;
      }
      mat.bumpTexture = normal;
    }
    mat.metallic = 0;
    if (roughness) {
      mat.microSurfaceTexture = roughness;
      mat.roughness = 1;
    } else {
      mat.roughness = 0.85;
    }
    mat.ambientColor = new Color3(0.85, 0.85, 0.85);
    if (this.wallVariant !== 'windowed') {
      // Стены с проёмами видны и изнутри (минимальные интерьеры).
      mat.backFaceCulling = false;
      mat.twoSidedLighting = true;
    }
    mat.freeze?.();

    this.materials.set(textureSetId, mat);
    return mat;
  }

  public getRoofMaterial(): PBRMaterial {
    return this.roofMaterial;
  }

  /**
   * Вычисляет высоту здания и UV-метрики под конкретную серию.
   */
  public getMetricsForBuilding(tags: BuildingTags, textureSetId: string) {
    const scale = this.getScale(textureSetId);
    const explicitHeight = Number(tags.height);
    const levelsTag = Number(tags['building:levels']);

    let floors: number;
    if (Number.isFinite(levelsTag) && levelsTag > 0) {
      floors = levelsTag;
    } else if (Number.isFinite(explicitHeight) && explicitHeight > 0) {
      floors = Math.max(1, Math.round(explicitHeight / scale.tileHeightMeters));
    } else {
      floors = 5;
    }

    const height = Number.isFinite(explicitHeight) && explicitHeight > 0
      ? explicitHeight
      : floors * scale.tileHeightMeters;

    return {
      height,
      floors,
      tileWidthMeters: scale.tileWidthMeters,
      tileHeightMeters: scale.tileHeightMeters,
    };
  }
}
