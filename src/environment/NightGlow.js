/**
 * Контроллер ночного свечения без динамических источников света.
 * Хранит общие аддитивные материалы (фонари, окна) и thin-instance/detail меши,
 * получает фактор ночи из LightingManager и обновляет их только при смене
 * времени суток. Замороженные материалы размораживаются перед изменением
 * (frozen + UBO в Babylon.js не обновляет цвета).
 */
import { Color3 } from '@babylonjs/core';

export const NIGHT_GLOW_KINDS = {
  streetPool: { emissive: [1, 1, 1], alpha: 1 },
  streetHalo: { emissive: [1, 1, 1], alpha: 1 },
  windowGlow: { emissive: [1, 1, 1], alpha: 1 },
  landmarkWash: { emissive: [1.0, 0.74, 0.42], alpha: 1 },
  landmarkGlow: { emissive: [1.0, 0.82, 0.52], alpha: 1 },
  landmarkSolid: { emissive: [1, 1, 1], alpha: 1 },
};

function clamp01(v) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function colorFromOption(value, fallback) {
  if (value instanceof Color3) return value.clone();
  if (Array.isArray(value) && value.length >= 3) {
    return new Color3(Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0);
  }
  if (typeof value === 'string') return Color3.FromHexString(value);
  const def = fallback ? new Color3(...fallback) : new Color3(1, 1, 1);
  return def;
}

export class NightGlow {
  constructor(scene = null) {
    this.scene = scene;
    this.materials = new Set();
    this.meshes = new Set();
    this._entries = new Map();
    this.night = 0;
    this.factor = 0;
  }

  /**
   * Регистрирует динамический материал свечения.
   * @param {object} material Babylon Material (StandardMaterial/PBRMaterial)
   * @param {string} [kind] ключ из NIGHT_GLOW_KINDS или произвольный
   * @param {{ emissive?: Color3|number[]|string, alpha?: number }} [options]
   */
  registerMaterial(material, kind = 'custom', options = {}) {
    if (!material) return null;
    if (this.materials.has(material)) return material;
    const def = NIGHT_GLOW_KINDS[kind] || { emissive: [1, 1, 1], alpha: 1 };
    const hasOwnEmissive = material.emissiveColor instanceof Color3;
    const baseEmissive = colorFromOption(
      options.emissive,
      hasOwnEmissive ? [material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b] : def.emissive
    );
    if (!options.emissive && kind in NIGHT_GLOW_KINDS) {
      baseEmissive.copyFrom(colorFromOption(def.emissive));
    }
    const baseAlphaRaw = options.alpha ?? def.alpha ?? material.alpha ?? 1;
    const entry = {
      material,
      kind,
      baseEmissive,
      baseAlpha: Number.isFinite(baseAlphaRaw) ? Math.max(0, baseAlphaRaw) : 1,
      controlAlpha: options.controlAlpha !== false,
    };
    this._entries.set(material, entry);
    this.materials.add(material);
    this._applyMaterial(entry, this.factor);
    return material;
  }

  /** Регистрирует меш/батч свечения; днём (factor=0) он отключается. */
  registerMesh(mesh) {
    if (!mesh) return null;
    this.meshes.add(mesh);
    if (typeof mesh.setEnabled === 'function') mesh.setEnabled(this.factor > 0.02);
    return mesh;
  }

  unregisterMesh(mesh) {
    if (mesh) this.meshes.delete(mesh);
  }

  _ensureDynamicMaterial(material) {
    if (material?.isFrozen && typeof material.unfreeze === 'function') {
      material.unfreeze();
    }
  }

  _applyMaterial(entry, factor) {
    const material = entry.material;
    if (!material) return;
    this._ensureDynamicMaterial(material);
    const e = entry.baseEmissive;
    const next = new Color3(e.r * factor, e.g * factor, e.b * factor);
    if (material.emissiveColor instanceof Color3) material.emissiveColor.copyFrom(next);
    else material.emissiveColor = next;
    if (entry.controlAlpha && 'alpha' in material) material.alpha = entry.baseAlpha * factor;
  }

  /**
   * @param {number} night 0..1 (0 — день, 1 — ночь; фактор из астрономического солнца)
   */
  setNight(night) {
    this.night = clamp01(night);
    this.factor = smoothstep(0.02, 0.65, this.night);
    for (const entry of this._entries.values()) {
      this._applyMaterial(entry, this.factor);
    }
    const visible = this.factor > 0.02;
    for (const mesh of this.meshes) {
      if (typeof mesh.setEnabled === 'function') mesh.setEnabled(visible);
    }
    return this.factor;
  }

  dispose() {
    this._entries.clear();
    this.materials.clear();
    this.meshes.clear();
  }
}
