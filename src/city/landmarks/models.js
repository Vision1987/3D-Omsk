/**
 * 12 определений детальных моделей курируемых лендмарков (design D2/D4).
 * Ключ — OSM id записи. build(ctx) возвращает массив мешей в каноническом
 * фрейме: X — ширина фасада (W), Z — глубина (D), фасад при z=-D/2, база y=0,
 * полная высота H. Высоты курируемые, приблизительные (стилизация).
 */
import {
  onionDome, drum, tentRoof, spire, column, portico, pediment, gableRoof,
  box, cross, windowGrid, pilasters, balustrade,
} from './parts.js';
import { MeshBuilder } from '@babylonjs/core';

/** Пятиглавый собор: центральный купол + 4 малых на барабанах. */
function fiveDomedCathedral({ scene, mats, W, D, H }) {
  const m = Math.min(W, D);
  const parts = [
    box(scene, mats.walls, { w: W * 0.92, h: H * 0.42, d: D * 0.92 }),
    box(scene, mats.roof, { w: W * 0.96, h: H * 0.03, d: D * 0.96, y: H * 0.42 }),
    drum(scene, mats.walls, { r: m * 0.16, h: H * 0.13, y: H * 0.45 }),
    onionDome(scene, mats.gold, { r: m * 0.2, h: H * 0.28, y: H * 0.58 }),
    cross(scene, mats.gold, { h: H * 0.12, y: H * 0.86 }),
    box(scene, mats.glass, { w: W * 0.2, h: H * 0.18, d: 0.4, z: -D * 0.46, y: H * 0.05 }),
    ...pilasters(scene, mats.stone, { w: W * 0.9, h: H * 0.4, count: 6, z: -D * 0.465 }),
    ...pilasters(scene, mats.stone, { w: W * 0.9, h: H * 0.4, count: 6, z: D * 0.465 }),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * W * 0.3, z = sz * D * 0.3;
      parts.push(
        drum(scene, mats.walls, { r: m * 0.06, h: H * 0.06, x, z, y: H * 0.45 }),
        onionDome(scene, mats.gold, { r: m * 0.08, h: H * 0.1, x, z, y: H * 0.51 }),
        cross(scene, mats.gold, { h: H * 0.05, x, z, y: H * 0.61 })
      );
    }
  }
  parts.push(...portico(scene, mats, { width: W * 0.3, height: H * 0.2, columns: 2, z: -D * 0.5, columnR: m * 0.03 }));
  return parts;
}

/** Шатровый собор: восьмерик + шатёр + главка, галерея колонн по основанию. */
function tentCathedral({ scene, mats, W, D, H }) {
  const m = Math.min(W, D);
  const parts = [
    drum(scene, mats.walls, { r: m * 0.48, h: H * 0.4, tessellation: 8 }),
    drum(scene, mats.stone, { r: m * 0.52, h: H * 0.03, y: H * 0.4, tessellation: 8 }),
    tentRoof(scene, mats.roof, { r: m * 0.5, h: H * 0.42, y: H * 0.43, tessellation: 32 }),
    drum(scene, mats.walls, { r: m * 0.07, h: H * 0.05, y: H * 0.85 }),
    onionDome(scene, mats.gold, { r: m * 0.09, h: H * 0.07, y: H * 0.9 }),
    cross(scene, mats.gold, { h: H * 0.06, y: H * 0.97 }),
    box(scene, mats.glass, { w: W * 0.18, h: H * 0.16, d: 0.4, z: -D * 0.42, y: H * 0.04 }),
    ...pilasters(scene, mats.stone, { w: W * 0.8, h: H * 0.36, count: 5, z: -D * 0.44 }),
  ];
  const galleryR = m * 0.55;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    parts.push(column(scene, mats.stone, {
      r: m * 0.025, h: H * 0.18, x: Math.cos(a) * galleryR, z: Math.sin(a) * galleryR,
    }));
  }
  return parts;
}

/** Одноглавый собор с колокольней. */
function singleDomeCathedral({ scene, mats, W, D, H }) {
  const m = Math.min(W, D);
  const tx = -W * 0.32, tz = -D * 0.32;
  const parts = [
    box(scene, mats.walls, { w: W * 0.9, h: H * 0.45, d: D * 0.9 }),
    box(scene, mats.roof, { w: W * 0.94, h: H * 0.03, d: D * 0.94, y: H * 0.45 }),
    drum(scene, mats.walls, { r: m * 0.14, h: H * 0.12, y: H * 0.48 }),
    onionDome(scene, mats.gold, { r: m * 0.18, h: H * 0.24, y: H * 0.6 }),
    cross(scene, mats.gold, { h: H * 0.12, y: H * 0.84 }),
    // колокольня
    box(scene, mats.walls, { w: W * 0.2, h: H * 0.35, d: W * 0.2, x: tx, z: tz }),
    box(scene, mats.walls, { w: W * 0.15, h: H * 0.2, d: W * 0.15, x: tx, z: tz, y: H * 0.35 }),
    tentRoof(scene, mats.roof, { r: W * 0.11, h: H * 0.25, x: tx, z: tz, y: H * 0.55 }),
    onionDome(scene, mats.gold, { r: W * 0.05, h: H * 0.08, x: tx, z: tz, y: H * 0.8, tessellation: 16 }),
    cross(scene, mats.gold, { h: H * 0.1, x: tx, z: tz, y: H * 0.88 }),
    box(scene, mats.glass, { w: W * 0.16, h: H * 0.16, d: 0.4, z: -D * 0.455, y: H * 0.05 }),
    ...pilasters(scene, mats.stone, { w: W * 0.88, h: H * 0.42, count: 6, z: -D * 0.455 }),
    ...pilasters(scene, mats.stone, { w: W * 0.88, h: H * 0.42, count: 6, z: D * 0.455 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.8, h: H * 0.3, rows: 2, cols: 5, y: H * 0.08, z: -D * 0.46 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.8, h: H * 0.3, rows: 2, cols: 5, x: -W * 0.46, y: H * 0.08, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.8, h: H * 0.3, rows: 2, cols: 5, x: W * 0.46, y: H * 0.08, axis: 'x' }),
    ...pilasters(scene, mats.stone, { w: D * 0.85, h: H * 0.42, count: 5, x: -W * 0.455, axis: 'x' }),
    ...balustrade(scene, mats.stone, { w: W * 0.9, count: 14, y: H * 0.48, z: -D * 0.45 }),
    ...balustrade(scene, mats.stone, { w: W * 0.9, count: 14, y: H * 0.48, z: D * 0.45 }),
    box(scene, mats.stone, { w: W * 0.24, h: H * 0.025, d: D * 0.1, z: -D * 0.5 }),
    box(scene, mats.stone, { w: W * 0.28, h: H * 0.025, d: D * 0.14, z: -D * 0.52 }),
  ];
  return parts;
}

/** Театр с колонным портиком и фронтоном (+ скульптурная группа на аттике). */
function porticoTheater({ scene, mats, W, D, H }, { columns = 10, figures = false, marquee = false } = {}) {
  const parts = [
    box(scene, mats.walls, { w: W, h: H * 0.7, d: D }),
    box(scene, mats.roof, { w: W * 1.02, h: H * 0.03, d: D * 1.02, y: H * 0.7 }),
    box(scene, mats.walls, { w: W * 0.7, h: H * 0.27, d: D * 0.6, y: H * 0.73 }),
    ...portico(scene, mats, { width: W * 0.72, height: H * 0.5, columns, z: -D * 0.52, columnR: W * 0.022 }),
    pediment(scene, mats.walls, { width: W * 0.76, height: H * 0.14, depth: D * 0.12, y: H * 0.56, z: -D * 0.52 }),
    box(scene, mats.stone, { w: W * 0.8, h: H * 0.03, d: D * 0.12, z: -D * 0.53 }),
    box(scene, mats.stone, { w: W * 0.84, h: H * 0.03, d: D * 0.16, z: -D * 0.545, y: -H * 0.015 }),
    box(scene, mats.glass, { w: W * 0.6, h: H * 0.3, d: 0.4, z: -D * 0.505, y: H * 0.08 }),
    ...pilasters(scene, mats.stone, { w: D * 0.9, h: H * 0.66, count: 6, x: -W * 0.505, axis: 'x' }),
    ...pilasters(scene, mats.stone, { w: D * 0.9, h: H * 0.66, count: 6, x: W * 0.505, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.85, h: H * 0.45, rows: 3, cols: 7, x: -W * 0.51, y: H * 0.12, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.85, h: H * 0.45, rows: 3, cols: 7, x: W * 0.51, y: H * 0.12, axis: 'x' }),
    ...balustrade(scene, mats.stone, { w: W * 0.98, count: 18, y: H * 0.73, z: -D * 0.49 }),
  ];
  if (figures) {
    for (const fx of [-W * 0.18, 0, W * 0.18]) {
      const fig = MeshBuilder.CreateSphere('figure', { diameter: H * 0.1, segments: 12 }, scene);
      fig.material = mats.stone;
      fig.position.set(fx, H * 1.02, -D * 0.2);
      const pedestal = box(scene, mats.stone, { w: H * 0.05, h: H * 0.05, d: H * 0.05, x: fx, y: H * 0.97, z: -D * 0.2 });
      parts.push(fig, pedestal);
    }
  }
  if (marquee) {
    for (let i = 0; i < 10; i++) {
      const bulb = MeshBuilder.CreateSphere('bulb', { diameter: H * 0.03, segments: 8 }, scene);
      bulb.material = mats.gold;
      bulb.position.set(-W * 0.36 + (W * 0.72 * i) / 9, H * 0.58, -D * 0.55);
      parts.push(bulb);
    }
    parts.push(...windowGrid(scene, mats.glass, { w: W * 0.85, h: H * 0.35, rows: 2, cols: 6, y: H * 0.12, z: -D * 0.51 }));
  }
  return parts;
}

/** Современный театр: ярусные объёмы + стеклянный фасад. */
function modernTheater({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.walls, { w: W, h: H * 0.5, d: D }),
    box(scene, mats.walls, { w: W * 0.7, h: H * 0.3, d: D * 0.8, x: W * 0.1, y: H * 0.5 }),
    box(scene, mats.stone, { w: W * 0.4, h: H * 0.17, d: D * 0.5, x: -W * 0.1, y: H * 0.8 }),
    box(scene, mats.glass, { w: W * 0.9, h: H * 0.42, d: 0.5, z: -D * 0.5, y: H * 0.04 }),
    box(scene, mats.glass, { w: W * 0.6, h: H * 0.24, d: 0.5, x: W * 0.1, z: -D * 0.4, y: H * 0.53 }),
    box(scene, mats.stone, { w: W * 0.5, h: H * 0.03, d: D * 0.2, z: -D * 0.55, y: H * 0.12 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.85, h: H * 0.4, rows: 4, cols: 8, y: H * 0.05, z: -D * 0.51 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.85, h: H * 0.4, rows: 4, cols: 6, x: -W * 0.51, y: H * 0.05, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.7, h: H * 0.24, rows: 3, cols: 5, x: W * 0.46, y: H * 0.53, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: W * 0.35, h: H * 0.12, rows: 2, cols: 4, x: -W * 0.1, y: H * 0.83, z: -D * 0.26 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.85, h: H * 0.4, rows: 4, cols: 8, y: H * 0.05, z: D * 0.51 }),
    ...balustrade(scene, mats.stone, { w: W * 0.95, count: 14, y: H * 0.5, z: -D * 0.45 }),
    ...balustrade(scene, mats.stone, { w: W * 0.65, count: 10, x: W * 0.1, y: H * 0.8, z: -D * 0.36 }),
    box(scene, mats.stone, { w: W * 0.4, h: H * 0.03, d: D * 0.1, z: -D * 0.6 }),
    box(scene, mats.stone, { w: W * 0.44, h: H * 0.03, d: D * 0.14, z: -D * 0.63 }),
  ];
  for (let i = 0; i < 8; i++) {
    parts.push(box(scene, mats.stone, {
      w: 0.4, h: H * 0.44, d: 0.6, x: -W * 0.42 + (W * 0.84 * i) / 7, z: -D * 0.52, y: H * 0.03,
    }));
  }
  parts.push(...portico(scene, mats, { width: W * 0.3, height: H * 0.12, columns: 2, z: -D * 0.56, columnR: W * 0.02 }));
  return parts;
}

/** Музей-особняк: основной объём + башенка с шатром + малые главки. */
function museumMansion({ scene, mats, W, D, H }) {
  const m = Math.min(W, D);
  const tx = W * 0.3, tz = -D * 0.3;
  const parts = [
    box(scene, mats.walls, { w: W * 0.9, h: H * 0.5, d: D * 0.9 }),
    box(scene, mats.roof, { w: W * 0.94, h: H * 0.04, d: D * 0.94, y: H * 0.5 }),
    box(scene, mats.walls, { w: m * 0.22, h: H * 0.7, d: m * 0.22, x: tx, z: tz }),
    tentRoof(scene, mats.roof, { r: m * 0.16, h: H * 0.2, x: tx, z: tz, y: H * 0.7 }),
    spire(scene, mats.gold, { r: m * 0.03, h: H * 0.1, x: tx, z: tz, y: H * 0.9 }),
    box(scene, mats.glass, { w: W * 0.16, h: H * 0.2, d: 0.4, z: -D * 0.455, y: H * 0.06 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.8, h: H * 0.34, rows: 2, cols: 7, y: H * 0.1, z: -D * 0.46 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.8, h: H * 0.34, rows: 2, cols: 7, x: -W * 0.46, y: H * 0.1, axis: 'x' }),
    ...pilasters(scene, mats.stone, { w: W * 0.88, h: H * 0.46, count: 8, z: -D * 0.455 }),
    ...portico(scene, mats, { width: W * 0.24, height: H * 0.22, columns: 2, z: -D * 0.5, columnR: m * 0.03 }),
    pediment(scene, mats.walls, { width: W * 0.26, height: H * 0.08, depth: D * 0.08, y: H * 0.25, z: -D * 0.5 }),
    box(scene, mats.stone, { w: W * 0.28, h: H * 0.03, d: D * 0.12, z: -D * 0.53 }),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(onionDome(scene, mats.gold, {
        r: m * 0.045, h: H * 0.09, x: sx * W * 0.38, z: sz * D * 0.38, y: H * 0.54, tessellation: 16,
      }));
    }
  }
  return parts;
}

/** Деревянный музей: одноэтажный дом с мезонином, крыльцом и оградой. */
function woodenMuseum({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.wood, { w: W, h: H * 0.45, d: D }),
    gableRoof(scene, mats.roof, { w: W * 1.06, h: H * 0.16, d: D * 1.06, y: H * 0.45 }),
    box(scene, mats.wood, { w: W * 0.5, h: H * 0.24, d: D * 0.6, y: H * 0.5 }),
    gableRoof(scene, mats.roof, { w: W * 0.56, h: H * 0.13, d: D * 0.66, y: H * 0.74 }),
    box(scene, mats.glass, { w: W * 0.12, h: H * 0.16, d: 0.3, z: -D * 0.51, y: H * 0.52 }),
    // крыльцо
    ...portico(scene, mats, { width: W * 0.3, height: H * 0.3, columns: 2, z: -D * 0.58, columnR: W * 0.025 }),
    gableRoof(scene, mats.roof, { w: W * 0.34, h: H * 0.1, d: D * 0.18, y: H * 0.33, z: -D * 0.58 }),
    box(scene, mats.wood, { w: W * 0.34, h: H * 0.05, d: D * 0.18, z: -D * 0.58 }),
    box(scene, mats.stone, { w: W * 0.36, h: H * 0.04, d: D * 0.24, z: -D * 0.62 }),
    box(scene, mats.stone, { w: W * 0.4, h: H * 0.03, d: D * 0.3, z: -D * 0.66 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.9, h: H * 0.28, rows: 2, cols: 6, y: H * 0.08, z: -D * 0.51 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.9, h: H * 0.28, rows: 2, cols: 6, x: -W * 0.51, y: H * 0.08, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.9, h: H * 0.28, rows: 2, cols: 6, x: W * 0.51, y: H * 0.08, axis: 'x' }),
    // наличники (за стеклом, как оклады)
    ...windowGrid(scene, mats.wood, { w: W * 0.9, h: H * 0.28, rows: 2, cols: 6, y: H * 0.08, z: -D * 0.505, fillW: 0.78, fillH: 0.82 }),
    ...windowGrid(scene, mats.wood, { w: D * 0.9, h: H * 0.28, rows: 2, cols: 6, x: -W * 0.505, y: H * 0.08, axis: 'x', fillW: 0.78, fillH: 0.82 }),
    ...windowGrid(scene, mats.wood, { w: D * 0.9, h: H * 0.28, rows: 2, cols: 6, x: W * 0.505, y: H * 0.08, axis: 'x', fillW: 0.78, fillH: 0.82 }),
    // слуховое окно
    box(scene, mats.wood, { w: W * 0.12, h: H * 0.1, d: D * 0.1, x: -W * 0.2, y: H * 0.5, z: -D * 0.3 }),
    pediment(scene, mats.roof, { width: W * 0.14, height: H * 0.06, depth: D * 0.12, x: -W * 0.2, y: H * 0.6, z: -D * 0.3 }),
    box(scene, mats.glass, { w: W * 0.07, h: H * 0.06, d: 0.3, x: -W * 0.2, y: H * 0.52, z: -D * 0.36 }),
    // перила крыльца
    ...balustrade(scene, mats.wood, { w: W * 0.3, count: 6, y: H * 0.05, z: -D * 0.66 }),
    box(scene, mats.stone, { w: W * 0.08, h: H * 0.2, d: W * 0.08, x: W * 0.25, y: H * 0.55 }),
  ];
  // пояски по фасадам
  for (let i = 0; i < 5; i++) {
    parts.push(box(scene, mats.wood, { w: W * 1.01, h: H * 0.02, d: 0.35, z: -D * 0.512, y: H * (0.06 + i * 0.08) }));
    parts.push(box(scene, mats.wood, { w: W * 1.01, h: H * 0.02, d: 0.35, z: D * 0.512, y: H * (0.06 + i * 0.08) }));
  }
  // ограда
  const fenceR = Math.max(W, D) * 0.72;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    parts.push(box(scene, mats.wood, {
      w: 0.25, h: H * 0.14, d: 0.25, x: Math.cos(a) * fenceR, z: Math.sin(a) * fenceR,
    }));
  }
  return parts;
}

/** Малый театр: объём + входная группа + вывеска + балюстрада. */
function smallTheater({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.walls, { w: W, h: H * 0.78, d: D }),
    box(scene, mats.stone, { w: W * 1.03, h: H * 0.04, d: D * 1.03, y: H * 0.78 }),
    box(scene, mats.glass, { w: W * 0.8, h: H * 0.08, d: 0.4, z: -D * 0.51, y: H * 0.66 }),
    box(scene, mats.glass, { w: W * 0.3, h: H * 0.24, d: 0.4, z: -D * 0.51, y: H * 0.05 }),
    box(scene, mats.stone, { w: W * 0.4, h: H * 0.03, d: D * 0.14, z: -D * 0.56, y: H * 0.3 }),
    ...portico(scene, mats, { width: W * 0.36, height: H * 0.28, columns: 2, z: -D * 0.56, columnR: W * 0.025 }),
    box(scene, mats.stone, { w: W * 0.42, h: H * 0.04, d: D * 0.2, z: -D * 0.58 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.85, h: H * 0.4, rows: 2, cols: 6, y: H * 0.32, z: -D * 0.51 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.85, h: H * 0.4, rows: 2, cols: 6, x: -W * 0.51, y: H * 0.32, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.85, h: H * 0.4, rows: 2, cols: 6, x: W * 0.51, y: H * 0.32, axis: 'x' }),
    ...pilasters(scene, mats.stone, { w: W * 0.95, h: H * 0.74, count: 5, z: -D * 0.515 }),
    ...balustrade(scene, mats.stone, { w: W * 0.98, count: 12, y: H * 0.82, z: -D * 0.48 }),
    ...balustrade(scene, mats.stone, { w: W * 0.98, count: 12, y: H * 0.82, z: D * 0.48 }),
  ];
  for (let i = 0; i < 8; i++) {
    const bulb = MeshBuilder.CreateSphere('bulb', { diameter: H * 0.035, segments: 8 }, scene);
    bulb.material = mats.gold;
    bulb.position.set(-W * 0.35 + (W * 0.7 * i) / 7, H * 0.62, -D * 0.53);
    parts.push(bulb);
  }
  return parts;
}

export const LANDMARK_MODELS = {
  'way/52735075': { name: 'Омский государственный академический театр драмы', height: 28, build: (ctx) => porticoTheater(ctx, { columns: 10, figures: true }) },
  'way/58369390': { name: 'Успенский собор', height: 62, build: fiveDomedCathedral },
  'way/40723959': { name: 'Омский государственный театр куклы, актера, маски «Арлекин»', height: 22, build: modernTheater },
  'way/52735094': { name: 'Музей им. Врубеля', height: 25, build: museumMansion },
  'way/134110567': { name: 'Музей Достоевского', height: 8, build: woodenMuseum },
  'way/55563422': { name: 'Омский государственный драматический «Пятый театр»', height: 12, build: smallTheater },
  'way/52568031': { name: 'Свято-Никольский Казачий собор', height: 45, build: fiveDomedCathedral },
  'way/409911976': { name: 'Воскресенский военный собор', height: 35, build: tentCathedral },
  'way/47197203': { name: 'Христорождественский собор', height: 40, build: fiveDomedCathedral },
  'way/54676393': { name: 'Собор Воздвижения Креста Господня', height: 38, build: singleDomeCathedral },
  'way/46232895': { name: 'Кинотеатр Маяковский', height: 15, build: (ctx) => porticoTheater(ctx, { columns: 4, marquee: true }) },
  'way/49831270': { name: 'Драматический лицейский театр', height: 10, build: smallTheater },
};
