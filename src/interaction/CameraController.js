/**
 * Управление камерой городского масштаба (~10 км): орбита, панорама, зум,
 * пресеты на реальные места и плавные перелёты к зданиям.
 */
import { ArcRotateCamera, Vector3, Animation, QuadraticEase } from '@babylonjs/core';

export class CameraController {
  constructor(scene, canvas, center, { streetTarget } = {}) {
    this.scene = scene;
    this.canvas = canvas;
    this.center = center;
    this.streetTarget = streetTarget || center;

    this.camera = new ArcRotateCamera(
      'mainCamera',
      -Math.PI / 2,
      0.6,
      12000,
      center.clone(),
      scene
    );

    this.camera.attachControl(canvas, true);

    this.camera.lowerBetaLimit = 0.15;
    this.camera.upperBetaLimit = Math.PI / 2.1;
    this.camera.lowerRadiusLimit = 20;
    this.camera.upperRadiusLimit = 15000;
    this.camera.minZ = 1;
    this.camera.maxZ = 20000;
    this.camera.fov = 1.0;
    this.camera.wheelDeltaPercentage = 0.02;
    this.camera.panningSensibility = 80;
    this.camera.inertia = 0.85;
  }

  applyPreset(preset) {
    const presets = {
      overview: {
        alpha: -Math.PI / 2,
        beta: 0.6,
        radius: 12000,
        target: this.center.clone(),
      },
      birdseye: {
        alpha: -Math.PI / 2,
        beta: 0.18,
        radius: 12000,
        target: this.center.clone(),
      },
      street: {
        alpha: -Math.PI / 2,
        beta: Math.PI / 2.4,
        radius: 90,
        target: new Vector3(this.streetTarget.x, this.streetTarget.y || 10, this.streetTarget.z),
      },
    };

    const p = presets[preset];
    if (!p) return;

    this._animateCamera(p.alpha, p.beta, p.radius, p.target);
  }

  flyTo(record) {
    if (!record) return;
    const target = record.centroid.clone();
    target.y = (Number(record.baseElevation) || 0) + (record.height || 20);
    const radius = Math.max(80, (record.height || 20) * 3.5);

    this._animateCamera(this.camera.alpha, Math.PI / 3.2, radius, target);
  }

  _animateCamera(alpha, beta, radius, target) {
    const fps = 60;
    const duration = 1.2;

    Animation.CreateAndStartAnimation(
      'camAlpha', this.camera, 'alpha', fps, fps * duration,
      this.camera.alpha, alpha, Animation.ANIMATIONLOOPMODE_CONSTANT,
      new QuadraticEase()
    );
    Animation.CreateAndStartAnimation(
      'camBeta', this.camera, 'beta', fps, fps * duration,
      this.camera.beta, beta, Animation.ANIMATIONLOOPMODE_CONSTANT,
      new QuadraticEase()
    );
    Animation.CreateAndStartAnimation(
      'camRadius', this.camera, 'radius', fps, fps * duration,
      this.camera.radius, radius, Animation.ANIMATIONLOOPMODE_CONSTANT,
      new QuadraticEase()
    );
    Animation.CreateAndStartAnimation(
      'camTarget', this.camera, 'target', fps, fps * duration,
      this.camera.target.clone(), target, Animation.ANIMATIONLOOPMODE_CONSTANT,
      new QuadraticEase()
    );
  }
}
