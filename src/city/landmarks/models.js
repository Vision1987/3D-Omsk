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

function partCylinder(scene, mat, { d, dTop = null, dBottom = null, h, x = 0, y = 0, z = 0, tessellation = 24, sx = 1, sz = 1 }) {
  const mesh = MeshBuilder.CreateCylinder('part_cyl', {
    diameter: dTop == null && dBottom == null ? d : undefined,
    diameterTop: dTop == null ? undefined : dTop,
    diameterBottom: dBottom == null ? undefined : dBottom,
    height: h,
    tessellation,
  }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  mesh.scaling.set(sx, 1, sz);
  return mesh;
}

function partSphere(scene, mat, { d, x = 0, y = 0, z = 0, segments = 32, sx = 1, sy = 1, sz = 1 }) {
  const mesh = MeshBuilder.CreateSphere('part_sphere', { diameter: d, segments }, scene);
  mesh.material = mat;
  mesh.position.set(x, y, z);
  mesh.scaling.set(sx, sy, sz);
  return mesh;
}

function partTorus(scene, mat, { d, thickness, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, tessellation = 24 }) {
  const mesh = MeshBuilder.CreateTorus('part_torus', { diameter: d, thickness, tessellation }, scene);
  mesh.material = mat;
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

function orientedBox(scene, mat, { w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }) {
  const mesh = MeshBuilder.CreateBox('part_box', { width: w, height: h, depth: d }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

/** G-Drive Арена: овальная чаша, стеклянные галереи, рёбра фасада и мачты освещения. */
function gdriveArena({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.stone, { w: W * 1.02, h: H * 0.07, d: D * 1.02 }),
    box(scene, mats.stone, { w: W * 0.35, h: H * 0.05, d: D * 0.08, z: -D * 0.51, y: H * 0.17 }),
    box(scene, mats.glass, { w: W * 0.26, h: H * 0.14, d: D * 0.02, z: -D * 0.46, y: H * 0.02 }),
  ];
  const bodyW = W * 0.94, bodyD = D * 0.92;
  const bowl = partCylinder(scene, mats.walls, { d: bodyW, h: H * 0.44, y: H * 0.07, tessellation: 40, sz: bodyD / bodyW });
  const gallery = partCylinder(scene, mats.glass, { d: bodyW * 0.97, h: H * 0.16, y: H * 0.49, tessellation: 40, sz: (bodyD / bodyW) * 0.96 });
  const roof = partCylinder(scene, mats.stone, { d: bodyW * 1.04, h: H * 0.045, y: H * 0.66, tessellation: 48, sz: (bodyD / bodyW) * 1.03 });
  parts.push(bowl, gallery, roof);
  parts.push(box(scene, mats.roof, { w: W * 0.52, h: H * 0.04, d: D * 0.46, y: H * 0.705 }));
  const rimW = bodyW * 0.97, rimD = bodyD * 0.95;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const x = Math.cos(a) * rimW * 0.5;
    const z = Math.sin(a) * rimD * 0.5;
    parts.push(orientedBox(scene, mats.stone, { w: 0.8, h: H * 0.39, d: 1.15, x, y: H * 0.09, z, ry: -a }));
  }
  for (const [yy, hh] of [[H * 0.17, H * 0.1], [H * 0.46, H * 0.11]]) {
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const x = Math.cos(a) * rimW * 0.505;
      const z = Math.sin(a) * rimD * 0.505;
      parts.push(orientedBox(scene, mats.glass, {
        w: (Math.PI * rimW) / 36 * 0.82, h: hh, d: 0.55, x, y: yy, z, ry: -a + Math.PI / 2,
      }));
    }
  }
  for (let i = 0; i < 8; i++) {
    parts.push(box(scene, mats.stone, {
      w: 1.2, h: H * 0.18, d: 1.2, x: -W * 0.15 + (W * 0.3 * i) / 7, z: -D * 0.54,
    }));
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]]) {
    const x = sx * bodyW * 0.36, z = sz * bodyD * 0.34;
    parts.push(
      partCylinder(scene, mats.stone, { d: 0.55, h: H * 0.22, x, y: H * 0.71, z, tessellation: 12 }),
      partSphere(scene, mats.gold, { d: 1.25, x, y: H * 0.94, z, segments: 16 }),
    );
  }
  parts.push(
    box(scene, mats.roof, { w: W * 0.25, h: H * 0.05, d: D * 0.2, y: H * 0.72 }),
    partCylinder(scene, mats.gold, { d: 1.5, h: H * 0.12, y: H * 0.77, tessellation: 16 }),
  );
  return parts;
}

/** Библиотека им. Пушкина: ступенчатый постконструктивистский объём со стеклянным атриумом. */
function pushkinLibrary({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.stone, { w: W * 1.02, h: H * 0.06, d: D * 1.02 }),
    box(scene, mats.walls, { w: W * 0.9, h: H * 0.38, d: D * 0.86, y: H * 0.06 }),
    box(scene, mats.glass, { w: W * 0.22, h: H * 0.62, d: D * 0.9, y: H * 0.06 }),
    box(scene, mats.walls, { w: W * 0.98, h: H * 0.2, d: D * 0.9, y: H * 0.44 }),
    box(scene, mats.walls, { w: W * 0.72, h: H * 0.14, d: D * 0.76, y: H * 0.64 }),
    box(scene, mats.roof, { w: W * 0.74, h: H * 0.03, d: D * 0.78, y: H * 0.78 }),
    box(scene, mats.stone, { w: W * 1.01, h: H * 0.025, d: D * 0.94, y: H * 0.64 }),
    box(scene, mats.walls, { w: W * 0.22, h: H * 0.16, d: D * 0.3, y: H * 0.78 }),
    box(scene, mats.roof, { w: W * 0.25, h: H * 0.035, d: D * 0.34, y: H * 0.94 }),
    box(scene, mats.glass, { w: W * 0.5, h: H * 0.035, d: D * 0.25, y: H * 0.68 }),
    box(scene, mats.stone, { w: W * 0.34, h: H * 0.04, d: D * 0.1, z: -D * 0.47, y: H * 0.11 }),
    box(scene, mats.stone, { w: W * 0.38, h: H * 0.03, d: D * 0.12, z: -D * 0.49, y: H * 0.02 }),
  ];
  for (const sx of [-1, 1]) {
    parts.push(
      box(scene, mats.walls, { w: W * 0.27, h: H * 0.46, d: D * 0.8, x: sx * W * 0.34, y: H * 0.06 }),
      box(scene, mats.roof, { w: W * 0.29, h: H * 0.025, d: D * 0.83, x: sx * W * 0.34, y: H * 0.52 }),
      ...windowGrid(scene, mats.glass, {
        w: W * 0.2, h: H * 0.3, rows: 3, cols: 5, x: sx * W * 0.34, y: H * 0.1, z: -D * 0.405,
      }),
      ...windowGrid(scene, mats.glass, {
        w: D * 0.6, h: H * 0.3, rows: 3, cols: 6, x: sx * W * 0.475, y: H * 0.1, axis: 'x',
      }),
    );
  }
  for (let i = 0; i < 7; i++) {
    parts.push(box(scene, mats.stone, {
      w: W * 0.018, h: H * 0.64, d: 0.6, x: -W * 0.11 + (W * 0.22 * i) / 6, z: -D * 0.47, y: H * 0.05,
    }));
  }
  for (let i = 0; i < 6; i++) {
    parts.push(column(scene, mats.stone, {
      r: W * 0.012, h: H * 0.44, x: -W * 0.1 + (W * 0.2 * i) / 5, z: -D * 0.47, y: H * 0.02,
    }));
  }
  parts.push(
    ...windowGrid(scene, mats.glass, { w: W * 0.28, h: H * 0.24, rows: 2, cols: 8, x: -W * 0.28, y: H * 0.12, z: -D * 0.44 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.28, h: H * 0.24, rows: 2, cols: 8, x: W * 0.28, y: H * 0.12, z: -D * 0.44 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.8, h: H * 0.22, rows: 1, cols: 14, y: H * 0.46, z: -D * 0.46, fillW: 0.4 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.62, h: H * 0.16, rows: 1, cols: 10, y: H * 0.66, z: -D * 0.385, fillW: 0.4 }),
  );
  return parts;
}

/** Концертный зал Омской филармонии: модернистский объём с фойе, колоннадой и фонарём. */
function philharmonicHall({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.stone, { w: W * 1.04, h: H * 0.07, d: D * 1.04 }),
    box(scene, mats.walls, { w: W * 0.84, h: H * 0.58, d: D * 0.82, y: H * 0.07 }),
    box(scene, mats.glass, { w: W * 0.52, h: H * 0.48, d: D * 0.16, z: -D * 0.42, y: H * 0.07 }),
    box(scene, mats.stone, { w: W * 1.02, h: H * 0.055, d: D * 0.95, y: H * 0.65 }),
    box(scene, mats.walls, { w: W * 0.56, h: H * 0.16, d: D * 0.45, y: H * 0.705 }),
    box(scene, mats.stone, { w: W * 0.6, h: H * 0.04, d: D * 0.5, y: H * 0.865 }),
    box(scene, mats.glass, { w: W * 0.34, h: H * 0.06, d: D * 0.16, y: H * 0.9 }),
    partCylinder(scene, mats.gold, { d: 0.8, h: H * 0.08, y: H * 0.94, tessellation: 12 }),
  ];
  for (const sx of [-1, 1]) {
    parts.push(
      box(scene, mats.walls, { w: W * 0.16, h: H * 0.38, d: D * 0.7, x: sx * W * 0.44, y: H * 0.07 }),
      ...windowGrid(scene, mats.glass, { w: D * 0.6, h: H * 0.25, rows: 2, cols: 6, x: sx * W * 0.47, y: H * 0.12, axis: 'x' }),
    );
  }
  for (let i = 0; i < 12; i++) {
    parts.push(column(scene, mats.stone, {
      r: W * 0.011, h: H * 0.6, x: -W * 0.36 + (W * 0.72 * i) / 11, z: -D * 0.51,
    }));
  }
  parts.push(
    box(scene, mats.stone, { w: W * 0.8, h: H * 0.035, d: D * 0.12, z: -D * 0.48, y: H * 0.65 }),
    box(scene, mats.stone, { w: W * 0.46, h: H * 0.035, d: D * 0.12, z: -D * 0.44, y: H * 0.02 }),
    box(scene, mats.stone, { w: W * 0.52, h: H * 0.03, d: D * 0.1, z: -D * 0.48 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.4, h: H * 0.36, rows: 3, cols: 7, z: -D * 0.412, y: H * 0.1 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.78, h: H * 0.36, rows: 3, cols: 14, z: D * 0.415, y: H * 0.1 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.7, h: H * 0.34, rows: 3, cols: 11, x: -W * 0.425, y: H * 0.1, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.7, h: H * 0.34, rows: 3, cols: 11, x: W * 0.425, y: H * 0.1, axis: 'x' }),
    ...pilasters(scene, mats.stone, { w: W * 0.9, h: H * 0.56, count: 10, z: D * 0.42 }),
  );
  return parts;
}

/** Музыкальный театр: деконструктивистский объём с наклонной «крышей-трамплином». */
function musicalTheater({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.stone, { w: W * 1.02, h: H * 0.05, d: D * 1.02 }),
    box(scene, mats.walls, { w: W * 0.9, h: H * 0.34, d: D * 0.82, y: H * 0.05 }),
    box(scene, mats.walls, { w: W * 0.52, h: H * 0.55, d: D * 0.52, x: -W * 0.14, z: D * 0.12, y: H * 0.05 }),
    box(scene, mats.stone, { w: W * 0.4, h: H * 0.15, d: D * 0.4, x: -W * 0.14, z: D * 0.12, y: H * 0.6 }),
    box(scene, mats.roof, { w: W * 0.43, h: H * 0.025, d: D * 0.43, x: -W * 0.14, z: D * 0.12, y: H * 0.75 }),
    box(scene, mats.glass, { w: W * 0.48, h: H * 0.42, d: D * 0.12, x: W * 0.12, z: -D * 0.38, y: H * 0.05 }),
    box(scene, mats.stone, { w: W * 0.36, h: H * 0.035, d: D * 0.12, x: W * 0.12, z: -D * 0.46, y: H * 0.45 }),
    box(scene, mats.stone, { w: W * 0.48, h: H * 0.035, d: D * 0.12, x: W * 0.12, z: -D * 0.44, y: H * 0.02 }),
    box(scene, mats.stone, { w: W * 0.54, h: H * 0.03, d: D * 0.1, x: W * 0.12, z: -D * 0.48 }),
  ];
  // Наклонная кровля-«трамплин»: две пересекающиеся плоскости.
  parts.push(
    orientedBox(scene, mats.roof, {
      w: W * 1.04, h: H * 0.045, d: D * 0.95, x: 0, y: H * 0.68, z: 0, rx: -0.22,
    }),
    orientedBox(scene, mats.stone, {
      w: W * 0.86, h: H * 0.03, d: D * 0.8, x: 0, y: H * 0.66, z: 0, rx: -0.15, rz: 0.1,
    }),
  );
  for (let i = 0; i < 8; i++) {
    parts.push(column(scene, mats.stone, {
      r: W * 0.007, h: H * 0.58, x: -W * 0.12 + (W * 0.48 * i) / 7, z: -D * 0.42,
    }));
  }
  for (let i = 0; i < 7; i++) {
    parts.push(box(scene, mats.stone, {
      w: 0.55, h: H * 0.44, d: 0.8, x: W * 0.03 + (W * 0.18 * i) / 6, z: -D * 0.4, y: H * 0.05,
    }));
  }
  parts.push(
    ...windowGrid(scene, mats.glass, { w: W * 0.38, h: H * 0.3, rows: 2, cols: 8, x: W * 0.12, y: H * 0.09, z: -D * 0.425 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.78, h: H * 0.26, rows: 2, cols: 16, y: H * 0.09, z: D * 0.415 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.68, h: H * 0.26, rows: 2, cols: 11, x: -W * 0.455, y: H * 0.09, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: D * 0.68, h: H * 0.26, rows: 2, cols: 11, x: W * 0.455, y: H * 0.09, axis: 'x' }),
    ...windowGrid(scene, mats.glass, { w: W * 0.35, h: H * 0.3, rows: 4, cols: 5, x: -W * 0.14, y: H * 0.18, z: -D * 0.145, fillW: 0.3 }),
  );
  // Диагональные подкосы и антенна.
  parts.push(
    orientedBox(scene, mats.stone, { w: 0.7, h: H * 0.62, d: 0.7, x: W * 0.34, y: H * 0.08, z: D * 0.1, rz: 0.38 }),
    orientedBox(scene, mats.stone, { w: 0.7, h: H * 0.62, d: 0.7, x: -W * 0.36, y: H * 0.08, z: D * 0.1, rz: -0.38 }),
    partCylinder(scene, mats.gold, { d: 0.8, h: H * 0.08, x: W * 0.1, y: H * 0.91, z: 0, tessellation: 12 }),
  );
  return parts;
}

/** Пожарная каланча: кирпичное здание, восьмигранная башня с галереей и шатровой кровлей. */
function fireTower({ scene, mats, W, D, H }) {
  const m = Math.min(W, D);
  const parts = [
    box(scene, mats.wood, { w: W * 0.94, h: H * 0.16, d: D * 0.94 }),
    box(scene, mats.stone, { w: W * 0.98, h: H * 0.025, d: D * 0.98, y: H * 0.14 }),
    box(scene, mats.roof, { w: W * 0.99, h: H * 0.03, d: D * 0.99, y: H * 0.165 }),
    ...windowGrid(scene, mats.glass, { w: W * 0.78, h: H * 0.1, rows: 1, cols: 7, y: H * 0.04, z: -D * 0.475 }),
    ...windowGrid(scene, mats.glass, { w: D * 0.74, h: H * 0.1, rows: 1, cols: 5, x: -W * 0.475, y: H * 0.04, axis: 'x' }),
  ];
  const shaftR = m * 0.42;
  parts.push(
    partCylinder(scene, mats.wood, { d: shaftR, h: H * 0.5, y: H * 0.13, tessellation: 8 }),
    partCylinder(scene, mats.stone, { d: shaftR * 1.22, h: H * 0.02, y: H * 0.17, tessellation: 8 }),
  );
  for (const frac of [0.28, 0.4, 0.52]) {
    parts.push(partCylinder(scene, mats.stone, {
      d: shaftR * (1.14 - frac * 0.1), h: H * 0.014, y: H * frac, tessellation: 8,
    }));
  }
  for (let tier = 0; tier < 3; tier++) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const rr = shaftR * 0.505;
      parts.push(orientedBox(scene, mats.glass, {
        w: m * 0.06, h: H * 0.045, d: 0.35,
        x: Math.cos(a) * rr, y: H * (0.23 + tier * 0.11), z: Math.sin(a) * rr, ry: -a + Math.PI / 2,
      }));
    }
  }
  parts.push(
    partCylinder(scene, mats.stone, { d: shaftR * 1.65, h: H * 0.025, y: H * 0.63, tessellation: 16 }),
    partTorus(scene, mats.stone, { d: shaftR * 1.55, thickness: m * 0.035, y: H * 0.695, tessellation: 24 }),
  );
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rr = shaftR * 0.76;
    parts.push(box(scene, mats.stone, {
      w: 0.12, h: H * 0.05, d: 0.12, x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: H * 0.645,
    }));
  }
  parts.push(
    partCylinder(scene, mats.wood, { d: shaftR * 0.9, h: H * 0.1, y: H * 0.655, tessellation: 8 }),
    partCylinder(scene, mats.stone, { d: shaftR * 1.02, h: H * 0.012, y: H * 0.755, tessellation: 8 }),
    tentRoof(scene, mats.roof, { r: shaftR * 1.05, h: H * 0.16, y: H * 0.767, tessellation: 16 }),
    spire(scene, mats.gold, { r: m * 0.035, h: H * 0.08, y: H * 0.927 }),
    partSphere(scene, mats.gold, { d: m * 0.07, y: H * 0.975, segments: 16 }),
  );
  return parts;
}

/** Тарские ворота: две кирпичные башни, арка, зубцы и шатровые завершения. */
function tarskieGate({ scene, mats, W, D, H }) {
  const parts = [
    box(scene, mats.stone, { w: W * 1.02, h: H * 0.05, d: D * 0.85 }),
    box(scene, mats.stone, { w: W * 0.92, h: H * 0.025, d: D * 0.78, y: H * 0.05 }),
    box(scene, mats.walls, { w: W * 0.86, h: H * 0.22, d: D * 0.62, y: H * 0.58 }),
    box(scene, mats.stone, { w: W * 0.9, h: H * 0.03, d: D * 0.68, y: H * 0.79 }),
    box(scene, mats.walls, { w: W * 0.5, h: H * 0.12, d: D * 0.5, y: H * 0.81 }),
    box(scene, mats.roof, { w: W * 0.54, h: H * 0.025, d: D * 0.54, y: H * 0.93 }),
  ];
  const pierX = W * 0.31;
  for (const sx of [-1, 1]) {
    parts.push(
      box(scene, mats.wood, { w: W * 0.25, h: H * 0.68, d: D * 0.7, x: sx * pierX }),
      box(scene, mats.stone, { w: W * 0.29, h: H * 0.05, d: D * 0.76, x: sx * pierX }),
      box(scene, mats.stone, { w: W * 0.28, h: H * 0.03, d: D * 0.75, x: sx * pierX, y: H * 0.68 }),
      tentRoof(scene, mats.roof, { r: W * 0.16, h: H * 0.15, x: sx * pierX, y: H * 0.71, tessellation: 4 }),
      spire(scene, mats.gold, { r: W * 0.025, h: H * 0.13, x: sx * pierX, y: H * 0.86 }),
      ...windowGrid(scene, mats.glass, {
        w: W * 0.1, h: H * 0.17, rows: 1, cols: 1, x: sx * pierX, y: H * 0.3, z: -D * 0.36,
      }),
      ...windowGrid(scene, mats.glass, {
        w: W * 0.1, h: H * 0.17, rows: 1, cols: 1, x: sx * pierX, y: H * 0.3, z: D * 0.36,
      }),
      ...pilasters(scene, mats.stone, { w: W * 0.2, h: H * 0.62, count: 3, x: sx * pierX, z: -D * 0.36 }),
    );
  }
  // Арка: сегменты полуокружности + замковый камень.
  const archR = W * 0.155;
  const archY = H * 0.42;
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI - (Math.PI * i) / 10;
    parts.push(orientedBox(scene, mats.stone, {
      w: W * 0.045, h: H * 0.035, d: D * 0.52,
      x: Math.cos(a) * archR, y: archY + Math.sin(a) * archR, z: 0,
      rz: a - Math.PI / 2,
    }));
  }
  // Тёмный проём под аркой.
  parts.push(box(scene, mats.wood, { w: W * 0.32, h: H * 0.38, d: D * 0.12, y: H * 0.05 }));
  for (let i = 0; i < 14; i++) {
    parts.push(box(scene, mats.stone, {
      w: W * 0.035, h: H * 0.055, d: D * 0.08,
      x: -W * 0.4 + (W * 0.8 * i) / 13, y: H * 0.835, z: -D * 0.27,
    }));
  }
  parts.push(
    partSphere(scene, mats.gold, { d: H * 0.07, y: H * 0.77, z: -D * 0.34, segments: 24 }),
    ...balustrade(scene, mats.stone, { w: W * 0.82, count: 16, y: H * 0.805, z: -D * 0.3 }),
  );
  return parts;
}

/** Памятный знак «Держава»: шар-держава с кольцами и скульптурными фигурами на пьедестале. */
function derzhavaSign({ scene, mats, W, D, H }) {
  const d = Math.min(W, D);
  const centerY = H * 0.63;
  const sphereD = H * 0.56;
  const parts = [
    partCylinder(scene, mats.stone, { d: d * 0.5, h: H * 0.07, tessellation: 32 }),
    partCylinder(scene, mats.stone, { d: d * 0.38, h: H * 0.06, y: H * 0.07, tessellation: 32 }),
    partCylinder(scene, mats.walls, { d: d * 0.24, h: H * 0.24, y: H * 0.13, tessellation: 24 }),
    partTorus(scene, mats.gold, { d: d * 0.32, thickness: d * 0.035, y: H * 0.37, tessellation: 32 }),
    partSphere(scene, mats.glass, { d: sphereD, y: centerY, segments: 32 }),
    partTorus(scene, mats.gold, { d: sphereD * 1.01, thickness: H * 0.018, y: centerY, rx: Math.PI / 2, tessellation: 32 }),
    partTorus(scene, mats.gold, { d: sphereD * 1.01, thickness: H * 0.018, y: centerY, ry: Math.PI / 2, tessellation: 32 }),
    partSphere(scene, mats.gold, { d: H * 0.1, y: H * 0.94, segments: 16 }),
  ];
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    parts.push(
      partCylinder(scene, mats.gold, { d: d * 0.055, h: H * 0.22, x: sx * d * 0.27, z: sz * d * 0.2, y: H * 0.13, tessellation: 12 }),
      partSphere(scene, mats.gold, { d: d * 0.07, x: sx * d * 0.27, z: sz * d * 0.2, y: H * 0.37, segments: 16 }),
    );
  }
  return parts;
}

/** Скульптура «У Любочки»: бронзовая девушка с книгой на каменном постаменте. */
function lyubochkaSculpture({ scene, mats, W, D, H }) {
  const s = Math.min(W, D);
  const parts = [
    box(scene, mats.stone, { w: s * 0.62, h: H * 0.08, d: s * 0.62 }),
    box(scene, mats.stone, { w: s * 0.48, h: H * 0.07, d: s * 0.48, y: H * 0.08 }),
    partCylinder(scene, mats.stone, { d: s * 0.34, h: H * 0.12, y: H * 0.15, tessellation: 24 }),
    partCylinder(scene, mats.gold, { dTop: s * 0.16, dBottom: s * 0.38, h: H * 0.40, y: H * 0.27, tessellation: 24 }),
    partCylinder(scene, mats.gold, { dTop: s * 0.22, dBottom: s * 0.17, h: H * 0.2, y: H * 0.67, tessellation: 24 }),
    partSphere(scene, mats.gold, { d: H * 0.17, y: H * 0.82, segments: 32 }),
    partSphere(scene, mats.gold, { d: H * 0.1, y: H * 0.88, z: D * 0.03, segments: 24 }),
    partTorus(scene, mats.gold, { d: s * 0.28, thickness: H * 0.015, y: H * 0.31, tessellation: 24 }),
    box(scene, mats.gold, { w: H * 0.13, h: H * 0.045, d: H * 0.04, x: H * 0.07, y: H * 0.58, z: -s * 0.11, rz: -0.2 }),
  ];
  for (const sx of [-1, 1]) {
    parts.push(
      orientedBox(scene, mats.gold, {
        w: H * 0.045, h: H * 0.2, d: H * 0.045, x: sx * H * 0.065, y: H * 0.66, z: -s * 0.02, rz: sx * 0.22,
      }),
      partCylinder(scene, mats.gold, { d: H * 0.04, h: H * 0.16, x: sx * H * 0.03, y: H * 0.29, tessellation: 12 }),
    );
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
  'way/917447654': { name: 'G-Drive Арена', height: 30, build: gdriveArena },
  'way/55344305': { name: 'Омская государственная областная научная библиотека им. А. С. Пушкина', height: 15, build: pushkinLibrary },
  'way/86483392': { name: 'Пожарная каланча', height: 32, build: fireTower },
  'way/25993830': { name: 'Тарские ворота', height: 11, build: tarskieGate },
  'way/52568032': { name: 'Концертный зал', height: 18, build: philharmonicHall },
  'way/307761938': { name: 'Омский государственный музыкальный театр', height: 26, build: musicalTheater },
  'way/1385336543': { name: 'Памятный знак «Держава»', height: 5, build: derzhavaSign },
  'node/4162501118': { name: 'У Любочки', height: 3.6, build: lyubochkaSculpture },
};
