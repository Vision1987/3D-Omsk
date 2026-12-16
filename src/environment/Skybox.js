/**
 * Процедурный градиентный скайбокс (fallback, если SkyMaterial недоступен).
 */
import { MeshBuilder, StandardMaterial, Color3 } from '@babylonjs/core';

export class Skybox {
  constructor(scene) {
    this.scene = scene;
    this.mesh = null;
    this.material = null;
  }

  /**
   * @param {Color3} [color]
   * @returns {import('@babylonjs/core').Mesh}
   */
  create(color = new Color3(0.45, 0.62, 0.85)) {
    const sky = MeshBuilder.CreateSphere('sky', { diameter: 18000, segments: 32 }, this.scene);
    const skyMat = new StandardMaterial('skyMat', this.scene);
    skyMat.backFaceCulling = false;
    skyMat.disableLighting = true;
    skyMat.fogEnabled = false;
    skyMat.emissiveColor = color.clone();
    sky.material = skyMat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    sky.receiveShadows = false;
    this.mesh = sky;
    this.material = skyMat;
    return sky;
  }

  dispose() {
    this.mesh?.dispose();
    this.material?.dispose();
    this.mesh = null;
    this.material = null;
  }
}
