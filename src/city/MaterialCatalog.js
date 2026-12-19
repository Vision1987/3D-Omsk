/**
 * Локальный каталог PBR-материалов зданий (design D1/D3/D7).
 * Загружает manifest.json и создаёт по одному PBRMaterial на материал.
 * Ошибки загрузки манифеста/карт не ломают сцену: каталог остаётся
 * доступным в режиме fallback, а фабрика использует цветные материалы.
 */
import { PBRMaterial, Color3, Texture } from '@babylonjs/core';

export const DEFAULT_MANIFEST_URL = '/textures/manifest.json';
export const DEFAULT_TEXTURES_BASE = '/textures/';

const CHANNEL_FALLBACK_COLORS = {
  facade: new Color3(0.52, 0.5, 0.47),
  roof: new Color3(0.27, 0.27, 0.29),
};

/**
 * Проверяет структуру манифеста и ссылки правил на существующие материалы.
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['манифест не является объектом'] };
  }
  if (!Array.isArray(manifest.materials) || manifest.materials.length === 0) {
    errors.push('materials должен быть непустым массивом');
  }
  const byId = new Map();
  for (const m of manifest.materials || []) {
    if (!m || typeof m !== 'object') { errors.push('запись материала не объект'); continue; }
    if (!m.id || typeof m.id !== 'string') errors.push('у материала нет id');
    else if (byId.has(m.id)) errors.push(`дублирующийся id материала: ${m.id}`);
    if (m.channel !== 'facade' && m.channel !== 'roof') {
      errors.push(`${m.id}: channel должен быть facade или roof`);
    }
    if (!m.label || typeof m.label !== 'string') errors.push(`${m.id}: нет label`);
    if (!m.source || !m.license) errors.push(`${m.id}: нет source/license`);
    if (!(Number(m.tileWidth) > 0) || !(Number(m.tileHeight) > 0)) {
      errors.push(`${m.id}: tileWidth/tileHeight должны быть > 0`);
    }
    if (!m.maps || typeof m.maps.albedo !== 'string' || typeof m.maps.normal !== 'string') {
      errors.push(`${m.id}: maps.albedo и maps.normal обязательны`);
    }
    if (m.tint !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(m.tint))) {
      errors.push(`${m.id}: tint должен быть цветом #RRGGBB`);
    }
    if (m.id) byId.set(m.id, m);
  }
  for (const channel of ['facade', 'roof']) {
    const rules = manifest.rules?.[channel];
    if (!rules) { errors.push(`rules.${channel} отсутствует`); continue; }
    const check = (value, where) => {
      const ids = Array.isArray(value) ? value : [value];
      if (ids.length === 0) {
        errors.push(`rules.${channel}.${where}: пустой список материалов`);
        return;
      }
      for (const id of ids) {
        const m = byId.get(id);
        if (!m) errors.push(`rules.${channel}.${where} ссылается на неизвестный материал ${id}`);
        else if (m.channel !== channel) errors.push(`rules.${channel}.${where}: ${id} не того канала`);
      }
    };
    check(rules.default, 'default');
    for (const [k, value] of Object.entries(rules.categories || {})) check(value, `categories.${k}`);
    for (const [k, value] of Object.entries(rules.types || {})) check(value, `types.${k}`);
    for (const [k, value] of Object.entries(rules.osmMaterials || {})) check(value, `osmMaterials.${k}`);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Загрузка Texture с ожиданием готовности или ошибки.
 */
function defaultCreateTexture(url, scene) {
  return new Promise((resolve, reject) => {
    const tex = new Texture(
      url,
      scene,
      false,
      true,
      Texture.TRILINEAR_SAMPLINGMODE,
      () => resolve(tex),
      (msg) => reject(new Error(String(msg || 'ошибка загрузки текстуры')))
    );
  });
}

export class MaterialCatalog {
  /**
   * @param {import('@babylonjs/core').Scene} scene
   * @param {object|null} manifest
   * @param {object} [options]
   */
  constructor(scene, manifest, options = {}) {
    this.scene = scene;
    this.manifest = manifest || null;
    this.available = false;
    this.errors = [];
    /** @type {Map<string, {def: object, material: PBRMaterial, mapsLoaded: object}>} */
    this.materials = new Map();
    /** @type {object|null} */
    this.rules = manifest?.rules || null;
    this._options = options;
    this._textureCache = new Map();
  }

  /**
   * Загружает манифест и текстуры. Никогда не бросает: при ошибках
   * возвращает каталог с available=false (или частично загруженными картами).
   */
  static async load(scene, options = {}) {
    const opts = {
      manifestUrl: DEFAULT_MANIFEST_URL,
      baseUrl: DEFAULT_TEXTURES_BASE,
      fetchImpl: typeof fetch === 'function' ? fetch.bind(globalThis) : null,
      createTexture: defaultCreateTexture,
      ...options,
    };
    let manifest = options.manifest || null;
    const preErrors = [];
    if (!manifest) {
      if (!opts.fetchImpl) {
        preErrors.push('fetch недоступен');
      } else {
        try {
          const res = await opts.fetchImpl(opts.manifestUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          manifest = await res.json();
        } catch (err) {
          preErrors.push(`не удалось загрузить манифест ${opts.manifestUrl}: ${err.message}`);
        }
      }
    }
    const catalog = new MaterialCatalog(scene, manifest, opts);
    if (preErrors.length > 0 || !manifest) {
      catalog.errors.push(...preErrors);
      catalog.available = false;
      console.warn('MaterialCatalog: fallback на цветные материалы —', catalog.errors.join('; '));
      return catalog;
    }
    const validation = validateManifest(manifest);
    if (!validation.valid) {
      catalog.errors.push(...validation.errors);
      catalog.available = false;
      console.warn('MaterialCatalog: некорректный манифест —', validation.errors.join('; '));
      return catalog;
    }
    await catalog._initMaterials();
    catalog.available = catalog.materials.size > 0;
    if (catalog.errors.length > 0) {
      console.warn('MaterialCatalog: часть карт не загружена —', catalog.errors.join('; '));
    }
    return catalog;
  }

  async _initMaterials() {
    const baseUrl = this._options.baseUrl || DEFAULT_TEXTURES_BASE;
    const createTexture = this._options.createTexture || defaultCreateTexture;
    const loadMap = async (relPath, { gammaSpace = true } = {}) => {
      if (!relPath) return null;
      const url = `${baseUrl}${relPath}`.replace(/([^:]\/)\/+/g, '$1');
      const cacheKey = `${url}|${gammaSpace}`;
      if (this._textureCache.has(cacheKey)) return this._textureCache.get(cacheKey);
      try {
        const tex = await createTexture(url, this.scene);
        if (tex) {
          tex.wrapU = Texture.WRAP_ADDRESSMODE;
          tex.wrapV = Texture.WRAP_ADDRESSMODE;
          tex.anisotropicFilteringLevel = 4;
          if ('gammaSpace' in tex) tex.gammaSpace = gammaSpace;
        }
        this._textureCache.set(cacheKey, tex);
        return tex;
      } catch (err) {
        this.errors.push(`${relPath}: ${err.message}`);
        this._textureCache.set(cacheKey, null);
        return null;
      }
    };

    for (const def of this.manifest.materials) {
      const maps = def.maps || {};
      const [albedo, normal, roughness, ao] = await Promise.all([
        loadMap(maps.albedo, { gammaSpace: true }),
        loadMap(maps.normal, { gammaSpace: false }),
        loadMap(maps.roughness, { gammaSpace: false }),
        loadMap(maps.ao, { gammaSpace: false }),
      ]);
      const material = new PBRMaterial(`mat_tex_${def.id}`, this.scene);
      material.useLogarithmicDepth = true;
      const fallbackColor = CHANNEL_FALLBACK_COLORS[def.channel] || CHANNEL_FALLBACK_COLORS.facade;
      if (albedo) {
        material.albedoTexture = albedo;
        material.albedoColor = def.tint ? Color3.FromHexString(def.tint) : new Color3(1, 1, 1);
      } else {
        material.albedoColor = fallbackColor.clone();
      }
      if (normal) material.bumpTexture = normal;
      material.metallic = Number.isFinite(Number(def.metallic)) ? Number(def.metallic) : 0;
      if (roughness) {
        material.microSurfaceTexture = roughness;
        material.roughness = 1;
      } else {
        material.roughness = Number.isFinite(Number(def.roughness)) ? Number(def.roughness) : 0.85;
      }
      if (ao) {
        material.ambientTexture = ao;
        material.ambientTextureStrength = 1;
        material.useAmbientInGrayScale = true;
      }
      material.freeze?.();
      this.materials.set(def.id, {
        def,
        material,
        mapsLoaded: { albedo: Boolean(albedo), normal: Boolean(normal), roughness: Boolean(roughness), ao: Boolean(ao) },
      });
    }
  }

  /**
   * Регистрирует внешний материал (например, серийный фасад из OmskBuildingMaterialPool).
   * Он доступен в getMaterial/hasMaterial/getDefinition, но скрыт из списков UI
   * при def.hidden = true (лимит на число фасадов в панели редактирования).
   */
  registerExternalMaterial(def, material) {
    if (!def || !def.id || !material) return false;
    this.materials.set(def.id, { def, material, mapsLoaded: {} });
    return true;
  }

  hasMaterial(id, channel = null) {
    const entry = this.materials.get(id);
    if (!entry) return false;
    return channel ? entry.def.channel === channel : true;
  }

  getMaterial(id) {
    return this.materials.get(id)?.material || null;
  }

  getDefinition(id) {
    return this.materials.get(id)?.def || this.manifest?.materials?.find((m) => m.id === id) || null;
  }

  getEntry(id) {
    return this.materials.get(id) || null;
  }

  listMaterials(channel = null, options = {}) {
    const includeHidden = Boolean(options.includeHidden);
    const out = [];
    for (const entry of this.materials.values()) {
      if (!includeHidden && entry.def.hidden) continue;
      if (!channel || entry.def.channel === channel) out.push(entry.def);
    }
    return out;
  }

  getRules(channel) {
    return this.rules?.[channel] || null;
  }
}
