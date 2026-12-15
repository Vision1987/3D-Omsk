/**
 * Смена времени суток: направленный свет, цвет неба, включение окон и фонарей.
 * Использует DirectionalLight с мягкими тенями[reference:2].
 */
import {
  DirectionalLight, Vector3, Color3, ShadowGenerator,
  Color4, HemisphericLight, RenderTargetTexture,
} from '@babylonjs/core';

export class DayNightCycle {
  constructor(scene, city) {
    this.scene = scene;
    this.city = city;
    this.timeOfDay = 0.5; // 0 = полночь, 1 = полдень
    this.sunLight = null;
    this.shadowGenerator = null;
    this.hemiLight = null;
  }

  init() {
    // Направленный свет (солнце/луна)
    this.sunLight = new DirectionalLight('sun', new Vector3(0, -1, 0), this.scene);
    this.sunLight.intensity = 1.2;
    this.sunLight.diffuse = new Color3(1, 0.95, 0.85);
    this.sunLight.specular = new Color3(1, 0.9, 0.8);
    const c = this.city.center || Vector3.Zero();
    this.sunLight.position = new Vector3(c.x, 8000, c.z);

    // Тени (мягкие). Город статичен — карта теней рендерится один раз
    // и обновляется при смене времени суток.
    this.shadowGenerator = new ShadowGenerator(2048, this.sunLight);
    this.shadowGenerator.useBlurExponentialShadowMap = true;
    this.shadowGenerator.blurKernel = 32;
    this.shadowGenerator.darkness = 0.4;
    this.shadowGenerator.getShadowMap().refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;

    if (this.city.tileMeshes) {
      this.city.tileMeshes.forEach((mesh) => {
        this.shadowGenerator.addShadowCaster(mesh);
      });
    }
    if (this.city.landmarkMeshes) {
      this.city.landmarkMeshes.forEach((mesh) => {
        this.shadowGenerator.addShadowCaster(mesh);
      });
    }

    // Получаем ссылку на hemispheric light из SceneManager (если нужно менять)
    this.hemiLight = this.scene.lights.find(l => l instanceof HemisphericLight);

    // Устанавливаем начальное время (день)
    this.setTimeOfDay(0.65);

    // Автоматическая смена каждые N секунд (опционально)
    // setInterval(() => this.cycle(), 30000);
  }

  /**
   * Устанавливает время суток.
   * @param {number} t — от 0 (полночь) до 1 (полдень).
   */
  setTimeOfDay(t) {
    this.timeOfDay = t;
    if (this.shadowGenerator) {
      this.shadowGenerator.getShadowMap().resetRefreshCounter();
    }

    // Угол солнца: от -90° (ночь) до +90° (полдень)
    const angle = (t - 0.5) * Math.PI; // -PI/2 .. +PI/2
    const sunDir = new Vector3(
      Math.cos(angle) * 0.6,
      Math.sin(angle),
      Math.cos(angle) * 0.4
    ).normalize();

    this.sunLight.direction = sunDir.negate();

    // Цвет и интенсивность в зависимости от времени
    if (t < 0.2 || t > 0.8) {
      // Ночь
      this.sunLight.intensity = 0.05;
      this.sunLight.diffuse = new Color3(0.3, 0.35, 0.5);
      this.scene.clearColor = new Color4(0.01, 0.02, 0.05, 1);
      if (this.hemiLight) {
        this.hemiLight.intensity = 0.15;
        this.hemiLight.diffuse = new Color3(0.2, 0.25, 0.4);
      }
      this._setLamps(1.0);
    } else if (t < 0.3 || t > 0.7) {
      // Закат / рассвет
      this.sunLight.intensity = 0.6;
      this.sunLight.diffuse = new Color3(1, 0.6, 0.35);
      this.scene.clearColor = new Color4(0.15, 0.08, 0.12, 1);
      if (this.hemiLight) {
        this.hemiLight.intensity = 0.3;
        this.hemiLight.diffuse = new Color3(0.8, 0.5, 0.4);
      }
      this._setLamps(0.5);
    } else {
      // День
      this.sunLight.intensity = 1.2;
      this.sunLight.diffuse = new Color3(1, 0.96, 0.88);
      this.scene.clearColor = new Color4(0.45, 0.65, 0.9, 1);
      if (this.hemiLight) {
        this.hemiLight.intensity = 0.5;
        this.hemiLight.diffuse = new Color3(0.6, 0.75, 1);
      }
      this._setLamps(0.0);
    }
  }

  _setLamps(k) {
    const lampMat = this.scene.getMaterialByName('mat_lamp');
    if (lampMat) {
      lampMat.emissiveColor = new Color3(0.2 + 0.8 * k, 0.2 + 0.65 * k, 0.18 + 0.32 * k);
    }
  }

  /**
   * Автоматический цикл (день → закат → ночь → рассвет).
   */
  cycle() {
    this.timeOfDay += 0.01;
    if (this.timeOfDay > 1) this.timeOfDay = 0;
    this.setTimeOfDay(this.timeOfDay);
  }
}