/**
 * Процедурное небо (опционально, если не используется Atmosphere).
 * Для реалистичного неба рекомендуется @babylonjs/addons/Atmosphere[reference:3].
 */
import { MeshBuilder, StandardMaterial, Color3, Vector3 } from '@babylonjs/core';

export class Skybox {
  constructor(scene) {
    this.scene = scene;
  }

  create() {
    // Простой градиентный скайбокс на основе большой сферы
    const sky = MeshBuilder.CreateSphere('sky', { diameter: 5000, segments: 16 }, this.scene);
    const skyMat = new StandardMaterial('skyMat', this.scene);
    skyMat.backFaceCulling = false;
    skyMat.disableLighting = true;
    skyMat.emissiveColor = new Color3(0.4, 0.6, 0.9);
    sky.material = skyMat;
    sky.infiniteDistance = true;
  }
}