/**
 * Ограниченные PointLight для уличного ракурса (не более 10).
 * Создаются один раз при инициализации освещения (до заморозки материалов),
 * днём и в обзорных ракурсах имеют интенсивность 0; ночью уличная камера
 * подсвечивает ближайшие фонари.
 */
import { PointLight, Vector3, Color3, Light } from '@babylonjs/core';

// Ограничение снизу от лимита задачи (≤10): на WebGL2/D3D11 лимит
// GL_MAX_VERTEX_UNIFORM_BUFFERS = 12, и каждый PointLight — отдельный UBO-блок
// вместе с солнцем, hemi и служебными блоками материалов.
export const MAX_STREET_POINT_LIGHTS = 6;
export const STREET_CAMERA_MAX_HEIGHT = 38;
export const STREET_CAMERA_MIN_BETA = 1.0;
export const STREET_LAMP_LIGHT_INTENSITY = 1.6;
export const STREET_LAMP_LIGHT_RANGE = 30;
export const STREET_LAMP_HEAD_HEIGHT = 7.2;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v) => clamp(Number.isFinite(v) ? v : 0, 0, 1);

function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function cameraWorldPosition(camera) {
  if (!camera) return null;
  const local = camera.position;
  const hasLocal = local && Number.isFinite(local.x) && Number.isFinite(local.y)
    && Number.isFinite(local.z) && (local.x !== 0 || local.y !== 0 || local.z !== 0);
  const p = hasLocal ? local : camera.globalPosition;
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
  return p;
}

/**
 * Камера в уличном ракурсе: низко над рельефом и (для орбитальной камеры)
 * взгляд близок к горизонту, а не сверху.
 */
export function isStreetLevelCamera(camera, terrainData = null, options = {}) {
  const pos = cameraWorldPosition(camera);
  if (!pos) return false;
  const maxHeight = Number(options.maxHeight) > 0 ? Number(options.maxHeight) : STREET_CAMERA_MAX_HEIGHT;
  const minBeta = Number(options.minBeta) > 0 ? Number(options.minBeta) : STREET_CAMERA_MIN_BETA;
  let ground = 0;
  if (terrainData && typeof terrainData.getElevationAt === 'function') {
    const h = terrainData.getElevationAt(pos.x, pos.z);
    if (Number.isFinite(h)) ground = h;
  }
  const heightAboveGround = pos.y - ground;
  if (!(heightAboveGround <= maxHeight)) return false;
  if (Number.isFinite(camera.beta) && camera.beta < minBeta) return false;
  return true;
}

export class StreetLevelLights {
  constructor(scene, city, { camera = null, maxLights = MAX_STREET_POINT_LIGHTS } = {}) {
    this.scene = scene;
    this.city = city;
    this.camera = camera || scene.activeCamera || null;
    this.maxLights = Math.min(MAX_STREET_POINT_LIGHTS, Math.max(0, Number(maxLights) || 0));
    this.lamps = city?.streetLights?.lamps || [];
    this.night = 0;
    this.nightFactor = 0;
    this.active = false;
    this.activeCount = 0;
    this.activeLampIndices = [];
    this.lights = [];
    this._lastUpdate = -Infinity;
    this._updateInterval = 200;
    this._beforeRenderObserver = null;
    this._materialObserver = null;

    const count = Math.min(this.maxLights, this.lamps.length);
    for (let i = 0; i < count; i++) {
      const light = new PointLight(`street_point_${i}`, Vector3.Zero(), scene);
      light.intensity = 0;
      light.range = STREET_LAMP_LIGHT_RANGE;
      light.diffuse = new Color3(1.0, 0.74, 0.45);
      light.specular = new Color3(1.0, 0.82, 0.58);
      if (Light.FALLOFF_STANDARD !== undefined) {
        try { light.falloffType = Light.FALLOFF_STANDARD; } catch { /* ignore */ }
      }
      this.lights.push(light);
    }

    if (this.lights.length > 0) {
      this._applyLightLimit = (mat) => {
        if (!mat || !('maxSimultaneousLights' in mat)) return;
        const required = scene.lights.length;
        if (!(mat.maxSimultaneousLights >= required)) mat.maxSimultaneousLights = required;
      };
      for (const mat of scene.materials) this._applyLightLimit(mat);
      if (scene.onNewMaterialAddedObservable?.add) {
        this._materialObserver = scene.onNewMaterialAddedObservable.add(this._applyLightLimit);
      }
      this._beforeRenderObserver = scene.onBeforeRenderObservable.add(() => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - this._lastUpdate < this._updateInterval) return;
        this._lastUpdate = now;
        this.refresh();
      });
    }
    this.refresh(true);
  }

  setNight(night) {
    this.night = clamp01(night);
    this.nightFactor = smoothstep(0.15, 0.65, this.night);
    this.refresh(true);
  }

  refresh(force = false) {
    if (!this.lights.length || !this.camera) {
      this.active = false;
      this.activeCount = 0;
      this.activeLampIndices = [];
      for (const l of this.lights) l.intensity = 0;
      return;
    }
    const street = isStreetLevelCamera(this.camera, this.city?.terrainData || null);
    const factor = street ? this.nightFactor : 0;
    this.active = factor > 0.001;
    if (!this.active) {
      this.activeCount = 0;
      this.activeLampIndices = [];
      for (const l of this.lights) l.intensity = 0;
      return;
    }
    const pos = cameraWorldPosition(this.camera);
    if (!pos) {
      this.active = false;
      this.activeCount = 0;
      this.activeLampIndices = [];
      for (const l of this.lights) l.intensity = 0;
      return;
    }
    const ranked = [];
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i];
      const hx = lamp.x;
      const hy = lamp.y + STREET_LAMP_HEAD_HEIGHT;
      const hz = lamp.z;
      const dx = hx - pos.x, dy = hy - pos.y, dz = hz - pos.z;
      ranked.push({ index: i, d2: dx * dx + dy * dy + dz * dz });
    }
    ranked.sort((a, b) => a.d2 - b.d2);
    const selected = ranked.slice(0, this.lights.length);
    this.activeCount = selected.length;
    this.activeLampIndices = selected.map((s) => s.index);
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i];
      const pick = selected[i];
      if (!pick) {
        light.intensity = 0;
        continue;
      }
      const lamp = this.lamps[pick.index];
      light.position.set(lamp.x, lamp.y + STREET_LAMP_HEAD_HEIGHT, lamp.z);
      light.intensity = STREET_LAMP_LIGHT_INTENSITY * factor;
      light.range = STREET_LAMP_LIGHT_RANGE;
    }
  }

  dispose() {
    if (this._beforeRenderObserver) {
      this.scene.onBeforeRenderObservable.remove(this._beforeRenderObserver);
      this._beforeRenderObserver = null;
    }
    if (this._materialObserver) {
      this.scene.onNewMaterialAddedObservable.remove(this._materialObserver);
      this._materialObserver = null;
    }
    for (const light of this.lights) light.dispose();
    this.lights = [];
    this.active = false;
    this.activeCount = 0;
    this.activeLampIndices = [];
  }
}
