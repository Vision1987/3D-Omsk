/**
 * Сезонный режим окружения: лето/зима.
 * Зимой меняет только материалы рельефа, плоской подложки и воды
 * (снег вместо зелёной заливки, лёд вместо воды) без перестройки геометрии.
 */

export const SEASONS = Object.freeze({
  SUMMER: 'summer',
  WINTER: 'winter',
});

const SNOW = {
  diffuse: { r: 0.88, g: 0.92, b: 0.96 },
  specular: { r: 0.05, g: 0.06, b: 0.07 },
  specularPower: 8,
};

function setColor(color, value) {
  if (!color || !value) return;
  color.r = value.r;
  color.g = value.g;
  color.b = value.b;
}

export class SeasonController {
  /**
   * @param {object} city результат CityBuilder.build()
   */
  constructor(city = {}) {
    this.city = city || {};
    this.season = SEASONS.SUMMER;
    this._groundState = this._captureGroundState();
    this._apply();
  }

  getSeason() {
    return this.season;
  }

  isWinter() {
    return this.season === SEASONS.WINTER;
  }

  setSeason(season) {
    if (season !== SEASONS.SUMMER && season !== SEASONS.WINTER) return false;
    this.season = season;
    this._apply();
    return true;
  }

  setWinter(enabled) {
    return this.setSeason(enabled ? SEASONS.WINTER : SEASONS.SUMMER);
  }

  _captureGroundState() {
    const material = this.city.groundMaterial || null;
    if (!material) return null;
    return {
      material,
      diffuseColor: material.diffuseColor?.clone?.() || null,
      specularColor: material.specularColor?.clone?.() || null,
      specularPower: material.specularPower,
      diffuseTexture: material.diffuseTexture || null,
    };
  }

  _unfreeze(material) {
    if (material?.isFrozen && typeof material.unfreeze === 'function') material.unfreeze();
  }

  _applyGround(winter) {
    const state = this._groundState;
    if (!state?.material) return;
    const mat = state.material;
    this._unfreeze(mat);
    if (winter) {
      setColor(mat.diffuseColor, SNOW.diffuse);
      setColor(mat.specularColor, SNOW.specular);
      mat.specularPower = SNOW.specularPower;
      if (mat.diffuseTexture) mat.diffuseTexture = null;
    } else {
      setColor(mat.diffuseColor, state.diffuseColor);
      setColor(mat.specularColor, state.specularColor);
      mat.specularPower = state.specularPower;
      mat.diffuseTexture = state.diffuseTexture;
    }
  }

  _apply() {
    const winter = this.season === SEASONS.WINTER;
    const terrain = this.city.terrain || null;
    if (typeof terrain?.setWinter === 'function') {
      terrain.setWinter(winter);
    } else if (terrain?.material) {
      this._unfreeze(terrain.material);
      if (winter) {
        setColor(terrain.material.diffuseColor, SNOW.diffuse);
        setColor(terrain.material.specularColor, SNOW.specular);
        terrain.material.specularPower = SNOW.specularPower;
      }
    }
    this._applyGround(winter);
    const water = this.city.waterLayer || null;
    if (typeof water?.setFrozen === 'function') {
      water.setFrozen(winter);
    }
  }
}
