/**
 * Управление сценой Babylon.js: движок, рендер-цикл.
 * Освещение, небо, IBL, тени, туман и пост-обработка принадлежат LightingManager.
 */
import { Engine, Scene, Color3, Color4 } from '@babylonjs/core';

export class SceneManager {
  constructor(canvas) {
    // WebGL2 (требуется для SSAO2/Atmosphere и физически корректного рендера)
    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance',
    });

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.04, 0.05, 0.08, 1);
    this.scene.ambientColor = new Color3(0.15, 0.18, 0.22);
    this.pipeline = null;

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
