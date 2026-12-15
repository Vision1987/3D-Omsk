/**
 * Параметрические примитивы для детальных моделей лендмарков (design D1).
 * Канонический фрейм модели: X — ширина главного фасада, Z — глубина,
 * главный фасад при z = -D/2, база на y = 0.
 */
import {
  MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, VertexData,
} from '@babylonjs/core';

export function createLandmarkMaterials(scene) {
  const make = (name, diffuse, opts = {}) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = diffuse;
    m.specularColor = opts.specular || new Color3(0.1, 0.1, 0.1);
    if (opts.specularPower) m.specularPower = opts.specularPower;
    if (opts.emissive) m.emissiveColor = opts.emissive;
    return m;
  };
  return {
    walls: make('lm_walls', new Color3(0.88, 0.86, 0.8)),
    roof: make('lm_roof', new Color3(0.25, 0.42, 0.32)),
    gold: make('lm_gold', new Color3(0.85, 0.65, 0.18), {
      specular: new Color3(0.9, 0.8, 0.4), specularPower: 64,
    }),
    glass: make('lm_glass', new Color3(0.3, 0.45, 0.55), {
      emissive: new Color3(0.04, 0.07, 0.09),
    }),
    wood: make('lm_wood', new Color3(0.45, 0.32, 0.2)),
    stone: make('lm_stone', new Color3(0.5, 0.5, 0.48)),
  };
}

/** Луковичный купол: lathe по профилю, tessellation 32 (~600 треугольников). */
export function onionDome(scene, mat, { r, h, x = 0, y = 0, z = 0, tessellation = 32 }) {
  const profile = [
    [0.95, 0], [1.1, 0.12], [1.14, 0.26], [1.05, 0.42], [0.85, 0.56],
    [0.6, 0.7], [0.38, 0.82], [0.2, 0.9], [0.08, 0.96], [0.02, 1],
  ];
  const shape = profile.map(([px, py]) => new Vector3(r * px, h * py, 0));
  const mesh = MeshBuilder.CreateLathe('dome', { shape, radius: 1, tessellation }, scene);
  mesh.material = mat;
  mesh.position.set(x, y, z);
  return mesh;
}

/** Барабан (цилиндр под куполом). */
export function drum(scene, mat, { r, h, x = 0, y = 0, z = 0, tessellation = 24 }) {
  const mesh = MeshBuilder.CreateCylinder('drum', {
    diameter: r * 2, height: h, tessellation,
  }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}

/** Шатёр (конус). */
export function tentRoof(scene, mat, { r, h, x = 0, y = 0, z = 0, tessellation = 32 }) {
  const mesh = MeshBuilder.CreateCylinder('tent', {
    diameterTop: 0, diameterBottom: r * 2, height: h, tessellation,
  }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}

/** Шпиль (тонкий конус). */
export function spire(scene, mat, { r, h, x = 0, y = 0, z = 0 }) {
  const mesh = MeshBuilder.CreateCylinder('spire', {
    diameterTop: r * 0.1, diameterBottom: r * 2, height: h, tessellation: 12,
  }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}

/** Колонна с базой и капителью. */
export function column(scene, mat, { r, h, x = 0, z = 0, y = 0, tessellation = 20 }) {
  const shaft = MeshBuilder.CreateCylinder('col_shaft', {
    diameter: r * 2, height: h * 0.86, tessellation,
  }, scene);
  shaft.position.set(x, y + h * 0.07 + h * 0.43, z);
  const base = MeshBuilder.CreateBox('col_base', { width: r * 2.6, height: h * 0.07, depth: r * 2.6 }, scene);
  base.position.set(x, y + h * 0.035, z);
  const capital = MeshBuilder.CreateBox('col_cap', { width: r * 2.8, height: h * 0.07, depth: r * 2.8 }, scene);
  capital.position.set(x, y + h * 0.965, z);
  const merged = Mesh.MergeMeshes([shaft, base, capital], true, true, undefined, false, false);
  merged.material = mat;
  return merged;
}

/** Портик: ряд колонн + антаблемент. Главный фасад смотрит в -Z. */
export function portico(scene, mats, { width, height, columns, x = 0, z = 0, y = 0, columnR }) {
  const parts = [];
  const r = columnR || width * 0.03;
  for (let i = 0; i < columns; i++) {
    const cx = x - width / 2 + (width * (i + 0.5)) / columns;
    parts.push(column(scene, mats.stone, { r, h: height, x: cx, z, y }));
  }
  const entablature = MeshBuilder.CreateBox('entablature', {
    width: width * 1.08, height: height * 0.12, depth: r * 3.2,
  }, scene);
  entablature.material = mats.walls;
  entablature.position.set(x, y + height + height * 0.06, z);
  parts.push(entablature);
  return parts;
}

/** Фронтон: треугольная призма (треугольник в XY, экструзия по Z). */
export function pediment(scene, mat, { width, height, depth, x = 0, y = 0, z = 0 }) {
  const w = width / 2, d = depth / 2;
  const positions = [
    -w, 0, -d,  w, 0, -d,  0, height, -d,
    -w, 0, d,   w, 0, d,   0, height, d,
  ];
  const indices = [
    0, 2, 1,        // перед (-Z)
    3, 4, 5,        // зад (+Z)
    0, 1, 4, 0, 4, 3, // низ (-Y)
    0, 3, 5, 0, 5, 2, // левый скат
    1, 2, 5, 1, 5, 4, // правый скат
  ];
  const normals = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const uvs = [];
  for (let i = 0; i < positions.length; i += 3) {
    uvs.push(positions[i] / width + 0.5, positions[i + 1] / height);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  const mesh = new Mesh('pediment', scene);
  vd.applyToMesh(mesh);
  mesh.material = mat;
  mesh.position.set(x, y, z);
  return mesh;
}

/** Двускатная крыша: призма с коньком вдоль X. */
export function gableRoof(scene, mat, { w, h, d, x = 0, y = 0, z = 0 }) {
  const mesh = pediment(scene, mat, { width: d, height: h, depth: w, x: 0, y: 0, z: 0 });
  mesh.rotation.y = Math.PI / 2;
  mesh.position.set(x, y, z);
  return mesh;
}

/** Ярусный объём (бокс с базой на y). */
export function box(scene, mat, { w, h, d, x = 0, y = 0, z = 0 }) {
  const mesh = MeshBuilder.CreateBox('volume', { width: w, height: h, depth: d }, scene);
  mesh.material = mat;
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}

/** Крест на куполе/шпиле. */
export function cross(scene, mat, { h, x = 0, y = 0, z = 0 }) {
  const vertical = MeshBuilder.CreateBox('cross_v', { width: h * 0.06, height: h, depth: h * 0.06 }, scene);
  vertical.position.set(x, y + h / 2, z);
  const horizontal = MeshBuilder.CreateBox('cross_h', { width: h * 0.4, height: h * 0.06, depth: h * 0.06 }, scene);
  horizontal.position.set(x, y + h * 0.68, z);
  const merged = Mesh.MergeMeshes([vertical, horizontal], true, true, undefined, false, false);
  merged.material = mat;
  return merged;
}

/** Сетка окон на фасаде (плоскость XY при z, или ZY при x). fill — доля ячейки. */
export function windowGrid(scene, mat, { w, h, rows, cols, x = 0, y = 0, z = 0, axis = 'z', fillW = 0.55, fillH = 0.6 }) {
  const parts = [];
  const cellW = w / cols, cellH = h / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = -w / 2 + cellW * (c + 0.5);
      const v = y + cellH * (r + 0.5);
      const win = MeshBuilder.CreateBox('window', {
        width: axis === 'z' ? cellW * fillW : 0.3,
        height: cellH * fillH,
        depth: axis === 'z' ? 0.3 : cellW * fillW,
      }, scene);
      win.material = mat;
      win.position.set(axis === 'z' ? x + u : x, v, axis === 'z' ? z : z + u);
      parts.push(win);
    }
  }
  return parts;
}

/** Пилястры (вертикальные тяги) на фасаде. */
export function pilasters(scene, mat, { w, h, count, x = 0, y = 0, z = 0, axis = 'z' }) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    const u = -w / 2 + (w * (i + 0.5)) / count;
    const p = MeshBuilder.CreateBox('pilaster', {
      width: axis === 'z' ? w * 0.02 : 0.5,
      height: h,
      depth: axis === 'z' ? 0.5 : w * 0.02,
    }, scene);
    p.material = mat;
    p.position.set(axis === 'z' ? x + u : x, y + h / 2, axis === 'z' ? z : z + u);
    parts.push(p);
  }
  return parts;
}

/** Балюстрада: ряд балясин по краю крыши. */
export function balustrade(scene, mat, { w, count, x = 0, y = 0, z = 0, axis = 'z' }) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    const u = -w / 2 + (w * (i + 0.5)) / count;
    const post = MeshBuilder.CreateBox('baluster', {
      width: axis === 'z' ? 0.4 : 0.4, height: 1.2, depth: 0.4,
    }, scene);
    post.material = mat;
    post.position.set(axis === 'z' ? x + u : x, y + 0.6, axis === 'z' ? z : z + u);
    parts.push(post);
  }
  const rail = MeshBuilder.CreateBox('rail', {
    width: axis === 'z' ? w : 0.5, height: 0.25, depth: axis === 'z' ? 0.5 : w,
  }, scene);
  rail.material = mat;
  rail.position.set(x, y + 1.3, z);
  parts.push(rail);
  return parts;
}
