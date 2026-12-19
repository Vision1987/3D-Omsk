/**
 * Управление камерой городского масштаба (~10 км): орбита, панорама, зум,
 * пресеты на реальные места и плавные перелёты к зданиям.
 */
import { ArcRotateCamera, Vector3, Animation, QuadraticEase } from '@babylonjs/core';

export const INITIAL_CAMERA_ALTITUDE = 50;
export const INITIAL_LOOK_DISTANCE = 140;

const finiteOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);

function groundElevationAt(terrainData, x, z, fallback = 0) {
  if (terrainData && typeof terrainData.getElevationAt === 'function') {
    const h = terrainData.getElevationAt(x, z);
    if (Number.isFinite(h)) return h;
  }
  return finiteOr(fallback, 0);
}

function pointInsideBounds(bounds, x, z) {
  if (!bounds) return true;
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

function pickSpawnPoint(city, center, random) {
  const terrainData = city?.terrainData || null;
  const footprintIndex = city?.footprintIndex || null;
  const bounds = city?.bounds || null;
  const fallbackGround = finiteOr(center?.y, 0);
  const records = Array.isArray(city?.allObjects) ? city.allObjects : [];
  const candidates = records.filter(
    (r) => r?.centroid && Number.isFinite(r.centroid.x) && Number.isFinite(r.centroid.z)
  );

  for (let i = 0; i < 32 && candidates.length > 0; i++) {
    const idx = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
    const record = candidates[Math.max(0, idx)];
    const angle = random() * Math.PI * 2;
    const distance = 35 + random() * 75;
    const x = record.centroid.x + Math.cos(angle) * distance;
    const z = record.centroid.z + Math.sin(angle) * distance;
    if (!pointInsideBounds(bounds, x, z)) continue;
    if (footprintIndex && typeof footprintIndex.contains === 'function' && footprintIndex.contains(x, z)) {
      continue;
    }
    return { x, z, groundY: groundElevationAt(terrainData, x, z, fallbackGround) };
  }

  const x = finiteOr(center?.x, 0);
  const z = finiteOr(center?.z, 0);
  return { x, z, groundY: groundElevationAt(terrainData, x, z, fallbackGround) };
}

/**
 * Стартовая поза камеры: произвольная точка над городом (рядом со случайным
 * зданием) на высоте INITIAL_CAMERA_ALTITUDE над рельефом, взгляд в сторону центра.
 * @param {{city?: object|null, center?: Vector3|null, random?: () => number}} [options]
 */
export function computeInitialCameraPose({ city = null, center = null, random = Math.random } = {}) {
  const terrainData = city?.terrainData || null;
  const spawn = pickSpawnPoint(city, center, random);
  const centerX = finiteOr(center?.x, 0);
  const centerZ = finiteOr(center?.z, 0);

  let dirX = centerX - spawn.x;
  let dirZ = centerZ - spawn.z;
  let dirLen = Math.hypot(dirX, dirZ);
  if (!(dirLen > 1)) {
    dirX = 0;
    dirZ = 1;
    dirLen = 1;
  }
  dirX /= dirLen;
  dirZ /= dirLen;

  const horizontal = INITIAL_LOOK_DISTANCE;
  const targetX = spawn.x + dirX * horizontal;
  const targetZ = spawn.z + dirZ * horizontal;
  const cameraY = spawn.groundY + INITIAL_CAMERA_ALTITUDE;
  const groundTarget = groundElevationAt(terrainData, targetX, targetZ, spawn.groundY);

  const upperBeta = Math.PI / 2.1 - 0.002;
  const lowerBeta = 0.15 + 0.002;
  let targetY = Math.min(groundTarget, cameraY - 1);
  let beta = Math.atan2(horizontal, cameraY - targetY);
  if (beta > upperBeta) {
    beta = upperBeta;
    targetY = cameraY - horizontal / Math.tan(beta);
  } else if (beta < lowerBeta) {
    beta = lowerBeta;
    targetY = cameraY - horizontal / Math.tan(beta);
  }

  const target = new Vector3(targetX, targetY, targetZ);
  const radius = Math.hypot(horizontal, cameraY - targetY);
  const alpha = Math.atan2(-dirZ, -dirX);
  return {
    alpha,
    beta,
    radius,
    target,
    position: new Vector3(spawn.x, cameraY, spawn.z),
    spawn,
    altitude: INITIAL_CAMERA_ALTITUDE,
  };
}

export class CameraController {
  constructor(scene, canvas, center, { streetTarget, city, random = Math.random } = {}) {
    this.scene = scene;
    this.canvas = canvas;
    this.center = center;
    this.streetTarget = streetTarget || center;
    this.city = city || null;

    const pose = computeInitialCameraPose({ city, center, random });
    this.initialPose = pose;

    this.camera = new ArcRotateCamera(
      'mainCamera',
      pose.alpha,
      pose.beta,
      pose.radius,
      pose.target.clone(),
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
    this.camera.getViewMatrix(true);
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
