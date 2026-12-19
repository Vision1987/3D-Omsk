/**
 * Headless-проверка генеративного слоя деревьев (trees-night-glow, задачи 1.1–1.4).
 * Запуск: node scripts/verify-vegetation.mjs
 */
import assert from 'node:assert/strict';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { FootprintIndex } from '../src/city/FootprintIndex.js';
import { Vegetation, TREE_SPECIES, VEGETATION_DEFAULTS } from '../src/city/Vegetation.js';

const engine = new NullEngine();
const scene = new Scene(engine);
const parent = new TransformNode('layer_vegetation', scene);

const bounds = { minX: -400, maxX: 400, minZ: -400, maxZ: 400 };
const terrain = { getElevationAt: (x, z) => 20 + x * 0.012 + z * 0.007 };
const records = [
  {
    id: 'house_a', type: 'apartments', category: 'residential',
    centroid: { x: -140, z: -100 },
    polygons: [{
      outer: [{ x: -175, z: -120 }, { x: -105, z: -120 }, { x: -105, z: -80 }, { x: -175, z: -80 }],
      holes: [],
    }],
  },
  {
    id: 'house_b', type: 'residential', category: 'residential',
    centroid: { x: 150, z: 120 },
    polygons: [{
      outer: [{ x: 110, z: 95 }, { x: 190, z: 95 }, { x: 190, z: 145 }, { x: 110, z: 145 }],
      holes: [],
    }],
  },
  {
    id: 'house_c', type: 'dormitory', category: 'residential',
    centroid: { x: 20, z: -210 },
    polygons: [{
      outer: [{ x: -30, z: -235 }, { x: 70, z: -235 }, { x: 70, z: -185 }, { x: -30, z: -185 }],
      holes: [],
    }],
  },
];
const waterPoly = {
  outer: [{ x: -380, z: 230 }, { x: -240, z: 230 }, { x: -240, z: 360 }, { x: -380, z: 360 }],
  holes: [],
};
const index = new FootprintIndex(records, [waterPoly], 40);
const roadPaths = [
  { width: 10, points: [{ x: -360, z: 0 }, { x: 360, z: 0 }] },
  { width: 6, points: [{ x: 0, z: -360 }, { x: 0, z: 360 }] },
  { width: 8, points: [{ x: -300, z: -300 }, { x: 300, z: 300 }] },
];

function pip(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 1e-9 ? ((x - a.x) * dx + (z - a.z) * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}

function roadClearance(x, z) {
  let best = Infinity;
  for (const path of roadPaths) {
    const halfW = path.width / 2;
    for (let i = 0; i < path.points.length - 1; i++) {
      const d = distToSegment(x, z, path.points[i], path.points[i + 1]) - halfW;
      if (d < best) best = d;
    }
  }
  return best;
}

const opts = {
  terrainData: terrain,
  roadPaths,
  records,
  seed: 12345,
  maxTrees: 600,
  streetTarget: 180,
  yardTarget: 260,
};

const veg = new Vegetation(scene, parent);
veg.populate(index, bounds, opts);
assert.ok(veg.positions.length > 100, `деревья сгенерированы (${veg.positions.length})`);
assert.equal(veg.count, veg.positions.length, 'count совпадает с positions');
assert.ok(veg.positions.length <= opts.maxTrees, 'лимит maxTrees соблюдён');

// Детерминированность: повторный запуск на тех же данных даёт те же позиции/породы/масштабы.
const veg2 = new Vegetation(scene, new TransformNode('layer_vegetation_2', scene));
veg2.populate(index, bounds, opts);
assert.equal(veg2.positions.length, veg.positions.length, 'повторный запуск: то же количество');
for (let i = 0; i < veg.positions.length; i++) {
  const a = veg.positions[i], b = veg2.positions[i];
  assert.ok(
    a.x === b.x && a.z === b.z && a.y === b.y && a.variant === b.variant
    && a.scale === b.scale && a.rotation === b.rotation,
    `детерминизм позиции ${i}`
  );
}

// Разнообразие: три породы, отдельные ствол/крона, ≤6 thin-instance мешей.
const variants = new Set(veg.positions.map((p) => p.variant));
for (const species of TREE_SPECIES) {
  assert.ok(variants.has(species.id), `порода ${species.id} присутствует`);
  assert.ok(veg.positions.some((p) => p.variant === species.id), `экземпляры ${species.id}`);
}
assert.ok(veg.meshes.length <= 6, `не более 6 thin-instance мешей (${veg.meshes.length})`);
assert.equal(veg.meshes.length, 6, 'у 3 пород отдельные меши ствола и кроны');
for (const species of TREE_SPECIES) {
  const trunk = veg.meshes.find((m) => m.name === `tree_${species.id}_trunk`);
  const crown = veg.meshes.find((m) => m.name === `tree_${species.id}_crown`);
  assert.ok(trunk && crown, `${species.id}: ствол и крона`);
  assert.notEqual(trunk.material, crown.material, `${species.id}: ствол и крона разными материалами`);
  assert.equal(trunk.parent, parent, `${species.id}: ствол в слое vegetation`);
  assert.equal(crown.isPickable, false, `${species.id}: крона не пикается`);
  assert.ok(trunk.thinInstanceGetWorldMatrices().length > 0, `${species.id}: thin instances ствола`);
  assert.ok(crown.thinInstanceGetWorldMatrices().length > 0, `${species.id}: thin instances кроны`);
}

// Запреты: не в зданиях/воде, не на проезжей части, на высоте рельефа, минимальная дистанция.
for (const p of veg.positions) {
  assert.equal(index.contains(p.x, p.z), false, `дерево вне футпринта/воды (${p.x.toFixed(1)},${p.z.toFixed(1)})`);
  assert.equal(pip(p.x, p.z, waterPoly.outer), false, 'дерево вне воды');
  assert.ok(p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ, 'дерево в границах');
  assert.ok(Math.abs(p.y - terrain.getElevationAt(p.x, p.z)) < 1e-9, 'дерево на высоте рельефа');
  const clearance = roadClearance(p.x, p.z);
  assert.ok(clearance > 1.0, `дерево вне проезжей части с отступом (${clearance.toFixed(2)} м)`);
}
let minPair = Infinity;
for (let i = 0; i < veg.positions.length; i++) {
  for (let j = i + 1; j < veg.positions.length; j++) {
    const a = veg.positions[i], b = veg.positions[j];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d < minPair) minPair = d;
  }
}
assert.ok(minPair >= VEGETATION_DEFAULTS.minSpacing - 0.05, `минимальная дистанция между стволами (${minPair.toFixed(2)} м)`);

// Бюджет треугольников (для синтетики) и переключение слоя.
assert.ok(veg.triangleCount > 0 && veg.triangleCount <= opts.maxTrees * 200, `бюджет треугольников (${veg.triangleCount})`);
parent.setEnabled(false);
assert.ok(veg.meshes.every((m) => !m.isEnabled()), 'слой vegetation скрывает все деревья');
parent.setEnabled(true);
assert.ok(veg.meshes.every((m) => m.isEnabled()), 'слой vegetation возвращает деревья');

// Обратная совместимость старого параметра target и пустой карты.
const vegSmall = new Vegetation(scene, new TransformNode('layer_vegetation_small', scene));
vegSmall.populate(index, bounds, { target: 30, seed: 7, terrainData: terrain });
assert.ok(vegSmall.positions.length <= 30 && vegSmall.positions.length > 0, 'старый target соблюдён');

const emptyVeg = new Vegetation(scene, new TransformNode('layer_vegetation_empty', scene));
emptyVeg.populate(index, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, { target: 5, seed: 1, roadPaths: [], records: [], terrainData: terrain });
assert.equal(emptyVeg.positions.length, 0, 'нулевая область не создаёт деревьев');
assert.equal(emptyVeg.meshes.length, 0, 'пустая карта без деревьев не создаёт мешей');

console.log(`деревья: ${veg.positions.length} шт., породы ${[...variants].join('/')}, ` +
  `мешей ${veg.meshes.length}, треугольников ${veg.triangleCount}, min дистанция ${minPair.toFixed(2)} м`);
engine.dispose();
console.log('OK: verify-vegetation пройден');
