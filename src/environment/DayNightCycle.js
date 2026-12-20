/**
 * Совместимая обёртка над LightingManager: управление временем суток,
 * солнцем, тенями, небом, IBL, туманом, пост-обработкой и фонарями.
 */
import { DEFAULT_OMSK_LAT, DEFAULT_OMSK_LON, LightingManager } from './LightingManager.js';

export class DayNightCycle {
  /**
   * @param {import('@babylonjs/core').Scene} scene
   * @param {object} city
   * @param {object} [options]
   */
  constructor(scene, city, options = {}) {
    this.scene = scene;
    this.city = city;
    this.options = options;
    this.timeOfDay = options.timeOfDay ?? 0.65;
    this.preset = options.preset ?? null;
    this.lighting = null;
    this.lightingManager = null;
    this.sunLight = null;
    this.shadowGenerator = null;
    this.hemiLight = null;
    this.skyMesh = null;
  }

  init() {
    this.lighting = new LightingManager(this.scene, {
      city: this.city,
      camera: this.options.camera || this.scene.activeCamera || null,
      quality: this.options.quality || 'balanced',
      lat: this.options.lat ?? DEFAULT_OMSK_LAT,
      lon: this.options.lon ?? DEFAULT_OMSK_LON,
      timeOfDay: this.options.timeOfDay ?? this.timeOfDay,
      initialDate: this.options.initialDate ?? null,
      preset: this.options.preset ?? null,
      forceSkyFallback: Boolean(this.options.forceSkyFallback),
    });
    this.lightingManager = this.lighting;
    this.lighting.init();
    this._syncRefs();
    if (!this.options.initialDate && !this.options.preset) {
      this.setTimeOfDay(this.options.timeOfDay ?? this.timeOfDay);
    } else {
      this.timeOfDay = this.lighting?.timeOfDay ?? this.timeOfDay;
    }
    return this;
  }

  _syncRefs() {
    this.sunLight = this.lighting?.sunLight || null;
    this.shadowGenerator = this.lighting?.shadowGenerator || null;
    this.hemiLight = this.lighting?.hemiLight || null;
    this.skyMesh = this.lighting?.skyMesh || null;
  }

  /** @param {number} t 0..1 (0.5 — полдень Omsk local) */
  setTimeOfDay(t) {
    this.timeOfDay = t;
    const result = this.lighting?.setTimeOfDay(t) || null;
    this.preset = null;
    this._syncRefs();
    return result;
  }

  setDate(date) {
    const result = this.lighting?.setDate(date) || null;
    this.timeOfDay = this.lighting?.timeOfDay ?? this.timeOfDay;
    this._syncRefs();
    return result;
  }

  updateSunPosition(date, lat, lon) {
    const result = this.lighting?.updateSunPosition(date, lat, lon) || null;
    this._syncRefs();
    return result;
  }

  applyPreset(preset) {
    const result = this.lighting?.applyPreset(preset) || null;
    this.timeOfDay = this.lighting?.timeOfDay ?? this.timeOfDay;
    this.preset = preset;
    this._syncRefs();
    return result;
  }

  setQuality(quality) {
    const ok = this.lighting?.setQuality(quality) || false;
    this._syncRefs();
    return ok;
  }

  _setLamps(k) {
    this.lighting?._setLamps(k);
  }

  cycle() {
    this.timeOfDay += 0.01;
    if (this.timeOfDay > 1) this.timeOfDay = 0;
    return this.setTimeOfDay(this.timeOfDay);
  }

  dispose() {
    this.lighting?.dispose?.();
    this.lighting = null;
    this.lightingManager = null;
    this._syncRefs();
  }
}
