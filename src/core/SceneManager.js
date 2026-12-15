/**
 * Управление сценой Babylon.js: движок, рендер-пайплайн, цикл рендеринга.
 */
import {
  Engine, Scene, Color3, Color4, Vector3,
  DefaultRenderingPipeline, HemisphericLight
} from '@babylonjs/core';

export class SceneManager {
  constructor(canvas) {
    // Движок с поддержкой WebGL2 (требуется для Atmosphere)
    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance'
    });

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.04, 0.05, 0.08, 1);
    this.scene.ambientColor = new Color3(0.15, 0.18, 0.22);

    // Базовый рассеянный свет (будет дополнен направленным в DayNightCycle)
    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.4;
    hemi.diffuse = new Color3(0.6, 0.7, 0.9);
    hemi.groundColor = new Color3(0.2, 0.22, 0.25);

    // Пост-обработка: HDR, тонмаппинг, сглаживание
    this.pipeline = new DefaultRenderingPipeline('default', true, this.scene);
    this.pipeline.imageProcessingEnabled = true;
    this.pipeline.imageProcessing.toneMappingEnabled = true;
    this.pipeline.imageProcessing.ditheringEnabled = true;
    this.pipeline.fxaaEnabled = true;
    this.pipeline.bloomEnabled = true;
    this.pipeline.bloomThreshold = 0.8;
    this.pipeline.bloomWeight = 0.3;

    // Обработка изменения размера окна
    window.addEventListener('resize', () => this.engine.resize());
  }

  start() {
    this.engine.runRenderLoop(() => {
      this.scene.render();
    });
  }

  dispose() {
    this.scene.dispose();
    this.engine.dispose();
  }
}