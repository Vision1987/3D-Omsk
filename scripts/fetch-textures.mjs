д/**
 * Подготовка локального набора PBR-текстур ambientCG (CC0).
 * Скачивает 1K-JPG архивы для выбранных материалов, извлекает
 * albedo/normal/roughness/AO и формирует public/textures/manifest.json.
 *
 * Запуск: node scripts/fetch-textures.mjs [--force]
 */
import { mkdir, mkdtemp, readdir, copyFile, writeFile, rm, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'textures');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');
const FORCE = process.argv.includes('--force');

const MATERIALS = [
  {
    id: 'facade_plaster', channel: 'facade', label: 'Штукатурка светлая',
    assetId: 'PaintedPlaster017', tileWidth: 3, tileHeight: 3,
    roughness: 0.85, metallic: 0, osmTag: 'plaster',
  },
  {
    id: 'facade_plaster_white', channel: 'facade', label: 'Штукатурка белая',
    assetId: 'PaintedPlaster017', reuse: 'facade_plaster', tileWidth: 3, tileHeight: 3,
    roughness: 0.85, metallic: 0, osmTag: 'plaster', tint: '#f0ede4',
  },
  {
    id: 'facade_plaster_beige', channel: 'facade', label: 'Штукатурка бежевая',
    assetId: 'PaintedPlaster017', reuse: 'facade_plaster', tileWidth: 3, tileHeight: 3,
    roughness: 0.85, metallic: 0, osmTag: 'plaster', tint: '#d9bf9c',
  },
  {
    id: 'facade_plaster_yellow', channel: 'facade', label: 'Штукатурка жёлтая',
    assetId: 'PaintedPlaster017', reuse: 'facade_plaster', tileWidth: 3, tileHeight: 3,
    roughness: 0.85, metallic: 0, osmTag: 'plaster', tint: '#d7b96f',
  },
  {
    id: 'facade_brick', channel: 'facade', label: 'Кирпич красный',
    assetId: 'Bricks105', tileWidth: 3, tileHeight: 3,
    roughness: 0.82, metallic: 0, osmTag: 'brick',
  },
  {
    id: 'facade_brick_dark', channel: 'facade', label: 'Кирпич тёмный',
    assetId: 'Bricks113A', tileWidth: 3, tileHeight: 3,
    roughness: 0.85, metallic: 0, osmTag: 'brick',
  },
  {
    id: 'facade_panel', channel: 'facade', label: 'Фасадные панели',
    assetId: 'Facade021A', tileWidth: 3, tileHeight: 3,
    roughness: 0.55, metallic: 0.15, osmTag: 'panel',
  },
  {
    id: 'facade_panel_light', channel: 'facade', label: 'Панели светлые',
    assetId: 'Facade021A', reuse: 'facade_panel', tileWidth: 3, tileHeight: 3,
    roughness: 0.55, metallic: 0.15, osmTag: 'panel', tint: '#d8dce0',
  },
  {
    id: 'facade_panel_blue', channel: 'facade', label: 'Панели голубые',
    assetId: 'Facade021A', reuse: 'facade_panel', tileWidth: 3, tileHeight: 3,
    roughness: 0.55, metallic: 0.15, osmTag: 'panel', tint: '#a9c0d4',
  },
  {
    id: 'facade_concrete', channel: 'facade', label: 'Бетон',
    assetId: 'Concrete049', tileWidth: 3, tileHeight: 3,
    roughness: 0.88, metallic: 0, osmTag: 'concrete',
  },
  {
    id: 'facade_concrete_light', channel: 'facade', label: 'Светлый бетон',
    assetId: 'Concrete049', reuse: 'facade_concrete', tileWidth: 3, tileHeight: 3,
    roughness: 0.88, metallic: 0, osmTag: 'concrete', tint: '#d4d3ce',
  },
  {
    id: 'facade_metal', channel: 'facade', label: 'Металл гофрированный',
    assetId: 'CorrugatedSteel009', tileWidth: 3, tileHeight: 3,
    roughness: 0.45, metallic: 0.65, osmTag: 'metal',
  },
  {
    id: 'facade_metal_blue', channel: 'facade', label: 'Металл синий',
    assetId: 'CorrugatedSteel009', reuse: 'facade_metal', tileWidth: 3, tileHeight: 3,
    roughness: 0.45, metallic: 0.65, osmTag: 'metal', tint: '#8faecb',
  },
  {
    id: 'facade_wood', channel: 'facade', label: 'Деревянная обшивка',
    assetId: 'WoodSiding008', tileWidth: 3, tileHeight: 3,
    roughness: 0.78, metallic: 0, osmTag: 'wood',
  },
  {
    id: 'facade_glass', channel: 'facade', label: 'Стеклянный фасад',
    assetId: 'Facade024A', tileWidth: 3, tileHeight: 3,
    roughness: 0.15, metallic: 0.25, osmTag: 'glass',
  },
  {
    id: 'facade_glass_blue', channel: 'facade', label: 'Стекло голубое',
    assetId: 'Facade024A', reuse: 'facade_glass', tileWidth: 3, tileHeight: 3,
    roughness: 0.15, metallic: 0.25, osmTag: 'glass', tint: '#a6c8e8',
  },
  {
    id: 'roof_tiles', channel: 'roof', label: 'Серая черепица',
    assetId: 'RoofingTiles015A', tileWidth: 4, tileHeight: 4,
    roughness: 0.78, metallic: 0, osmTag: 'roof_tiles',
  },
  {
    id: 'roof_tiles_dark', channel: 'roof', label: 'Тёмно-серая черепица',
    assetId: 'RoofingTiles013B', tileWidth: 4, tileHeight: 4,
    roughness: 0.8, metallic: 0, osmTag: 'roof_tiles',
  },
  {
    id: 'roof_tiles_red', channel: 'roof', label: 'Красно-коричневая черепица',
    assetId: 'RoofingTiles011A', tileWidth: 4, tileHeight: 4,
    roughness: 0.8, metallic: 0, osmTag: 'roof_tiles',
  },
  {
    id: 'roof_tiles_terracotta', channel: 'roof', label: 'Терракотовая черепица',
    assetId: 'RoofingTiles012A', tileWidth: 4, tileHeight: 4,
    roughness: 0.78, metallic: 0, osmTag: 'roof_tiles',
  },
  {
    id: 'roof_tiles_brown', channel: 'roof', label: 'Коричневая черепица',
    assetId: 'RoofingTiles014B', tileWidth: 4, tileHeight: 4,
    roughness: 0.8, metallic: 0, osmTag: 'roof_tiles',
  },
  {
    id: 'roof_flat', channel: 'roof', label: 'Плоская серая кровля',
    assetId: 'Concrete042A', tileWidth: 4, tileHeight: 4,
    roughness: 0.92, metallic: 0, osmTag: 'concrete',
  },
  {
    id: 'roof_flat_light', channel: 'roof', label: 'Светлая плоская кровля',
    assetId: 'Concrete034', tileWidth: 4, tileHeight: 4,
    roughness: 0.9, metallic: 0, osmTag: 'concrete',
  },
  {
    id: 'roof_flat_dark', channel: 'roof', label: 'Тёмная плоская кровля',
    assetId: 'Concrete030', tileWidth: 4, tileHeight: 4,
    roughness: 0.92, metallic: 0, osmTag: 'concrete',
  },
  {
    id: 'roof_metal', channel: 'roof', label: 'Серебристая металлическая кровля',
    assetId: 'CorrugatedSteel005', tileWidth: 2.5, tileHeight: 2.5,
    roughness: 0.38, metallic: 0.75, osmTag: 'metal',
  },
  {
    id: 'roof_metal_blue', channel: 'roof', label: 'Синяя металлическая кровля',
    assetId: 'CorrugatedSteel007A', tileWidth: 2.5, tileHeight: 2.5,
    roughness: 0.4, metallic: 0.65, osmTag: 'metal', tint: '#3f6fd6',
  },
  {
    id: 'roof_metal_green', channel: 'roof', label: 'Зелёная металлическая кровля',
    assetId: 'CorrugatedSteel006A', tileWidth: 2.5, tileHeight: 2.5,
    roughness: 0.4, metallic: 0.65, osmTag: 'metal',
  },
  {
    id: 'roof_metal_dark_green', channel: 'roof', label: 'Тёмно-зелёная металлическая кровля',
    assetId: 'CorrugatedSteel006A', tileWidth: 2.5, tileHeight: 2.5,
    roughness: 0.42, metallic: 0.6, osmTag: 'metal', tint: '#3f6b45',
  },
];

// Взвешенные палитры под Esri World Imagery (Omsk): повторение id = вес,
// выбор детерминирован по id здания.
const PRIVATE_ROOFS = [
  'roof_tiles', 'roof_tiles', 'roof_tiles', 'roof_tiles',
  'roof_tiles_dark', 'roof_tiles_dark', 'roof_tiles_dark', 'roof_tiles_dark',
  'roof_tiles_red', 'roof_tiles_red', 'roof_tiles_red',
  'roof_tiles_terracotta', 'roof_tiles_terracotta',
  'roof_tiles_brown', 'roof_tiles_brown',
  'roof_metal',
  'roof_metal_blue', 'roof_metal_blue',
  'roof_metal_green', 'roof_metal_dark_green',
];
const FLAT_RESIDENTIAL_ROOFS = [
  'roof_flat', 'roof_flat', 'roof_flat',
  'roof_flat_light', 'roof_flat_light', 'roof_flat_light',
  'roof_flat_dark', 'roof_flat_dark',
  'roof_tiles_red', 'roof_tiles_red',
  'roof_tiles_terracotta', 'roof_tiles_terracotta',
  'roof_metal_green', 'roof_metal_green',
  'roof_metal_dark_green',
  'roof_metal_blue',
];
const LIGHT_FLAT_ROOFS = [
  'roof_flat_light', 'roof_flat_light', 'roof_flat_light', 'roof_flat_light',
  'roof_flat', 'roof_flat', 'roof_flat',
  'roof_flat_dark',
  'roof_tiles_red', 'roof_tiles_red',
  'roof_tiles_terracotta', 'roof_tiles_terracotta',
  'roof_metal_green', 'roof_metal_green',
  'roof_metal_dark_green',
  'roof_metal_blue',
];
const INDUSTRIAL_ROOFS = [
  'roof_metal', 'roof_metal', 'roof_metal',
  'roof_flat_light', 'roof_flat_light', 'roof_flat_light',
  'roof_metal_blue', 'roof_metal_blue',
  'roof_flat', 'roof_flat',
  'roof_flat_dark',
  'roof_tiles_red',
  'roof_metal_green', 'roof_metal_dark_green',
];

const RULES = {
  facade: {
    default: 'facade_concrete',
    categories: {
      residential: 'facade_plaster',
      commercial: 'facade_concrete',
      transport: 'facade_metal',
      other: 'facade_concrete',
    },
    types: {
      detached: 'facade_plaster',
      house: 'facade_plaster',
      yes: 'facade_plaster',
      semidetached_house: 'facade_plaster',
      terrace: 'facade_plaster',
      bungalow: 'facade_plaster',
      cabin: 'facade_plaster',
      farm: 'facade_plaster',
      hut: 'facade_plaster',
      apartments: 'facade_panel',
      residential: 'facade_panel',
      dormitory: 'facade_panel',
      retail: 'facade_panel',
      service: 'facade_panel',
      commercial: 'facade_panel',
      supermarket: 'facade_panel',
      shop: 'facade_panel',
      kiosk: 'facade_panel',
      hotel: 'facade_panel',
      restaurant: 'facade_panel',
      cafe: 'facade_panel',
      fast_food: 'facade_panel',
      bank: 'facade_panel',
      pharmacy: 'facade_panel',
      office: 'facade_glass',
      industrial: 'facade_metal',
      warehouse: 'facade_metal',
      manufacture: 'facade_metal',
      factory: 'facade_metal',
      plant: 'facade_metal',
      garages: 'facade_metal',
      garage: 'facade_metal',
      parking: 'facade_metal',
      transportation: 'facade_metal',
      train_station: 'facade_metal',
      shed: 'facade_wood',
      barn: 'facade_wood',
      greenhouse: 'facade_wood',
      roof: 'facade_concrete',
      construction: 'facade_concrete',
      ruins: 'facade_concrete',
      school: 'facade_concrete',
      kindergarten: 'facade_concrete',
      university: 'facade_concrete',
      college: 'facade_concrete',
      hospital: 'facade_concrete',
      civic: 'facade_concrete',
      public: 'facade_concrete',
      government: 'facade_concrete',
      library: 'facade_concrete',
      museum: 'facade_concrete',
      theatre: 'facade_concrete',
      cinema: 'facade_concrete',
      church: 'facade_concrete',
      cathedral: 'facade_concrete',
      chapel: 'facade_concrete',
      monastery: 'facade_concrete',
      temple: 'facade_concrete',
      mosque: 'facade_concrete',
      synagogue: 'facade_concrete',
    },
    osmMaterials: {
      brick: 'facade_brick',
      plaster: 'facade_plaster',
      concrete: 'facade_concrete',
      cement_block: 'facade_concrete',
      stone: 'facade_concrete',
      panel: 'facade_panel',
      metal: 'facade_metal',
      wood: 'facade_wood',
      glass: 'facade_glass',
    },
  },
  roof: {
    default: 'roof_flat',
    categories: {
      residential: PRIVATE_ROOFS,
      commercial: LIGHT_FLAT_ROOFS,
      transport: INDUSTRIAL_ROOFS,
      other: ['roof_flat', 'roof_flat', 'roof_flat_light', 'roof_flat_light', 'roof_flat_dark', 'roof_metal', 'roof_metal_green'],
    },
    types: {
      detached: PRIVATE_ROOFS,
      house: PRIVATE_ROOFS,
      yes: PRIVATE_ROOFS,
      semidetached_house: PRIVATE_ROOFS,
      terrace: PRIVATE_ROOFS,
      bungalow: PRIVATE_ROOFS,
      cabin: PRIVATE_ROOFS,
      farm: PRIVATE_ROOFS,
      hut: PRIVATE_ROOFS,
      apartments: FLAT_RESIDENTIAL_ROOFS,
      residential: FLAT_RESIDENTIAL_ROOFS,
      dormitory: FLAT_RESIDENTIAL_ROOFS,
      garages: INDUSTRIAL_ROOFS,
      garage: INDUSTRIAL_ROOFS,
      industrial: INDUSTRIAL_ROOFS,
      warehouse: INDUSTRIAL_ROOFS,
      manufacture: INDUSTRIAL_ROOFS,
      factory: INDUSTRIAL_ROOFS,
      plant: INDUSTRIAL_ROOFS,
      transportation: INDUSTRIAL_ROOFS,
      train_station: INDUSTRIAL_ROOFS,
      parking: INDUSTRIAL_ROOFS,
      shed: ['roof_metal', 'roof_metal_blue', 'roof_metal_blue', 'roof_flat', 'roof_tiles_dark'],
      barn: ['roof_metal', 'roof_metal_blue', 'roof_metal_blue', 'roof_flat', 'roof_tiles_dark'],
      roof: ['roof_metal', 'roof_metal_blue', 'roof_flat'],
      office: LIGHT_FLAT_ROOFS,
      retail: LIGHT_FLAT_ROOFS,
      service: LIGHT_FLAT_ROOFS,
      commercial: LIGHT_FLAT_ROOFS,
      supermarket: LIGHT_FLAT_ROOFS,
      shop: LIGHT_FLAT_ROOFS,
      kiosk: LIGHT_FLAT_ROOFS,
      hotel: LIGHT_FLAT_ROOFS,
      restaurant: LIGHT_FLAT_ROOFS,
      cafe: LIGHT_FLAT_ROOFS,
      fast_food: LIGHT_FLAT_ROOFS,
      bank: LIGHT_FLAT_ROOFS,
      pharmacy: LIGHT_FLAT_ROOFS,
    },
    osmMaterials: {
      metal: 'roof_metal',
      roof_tiles: ['roof_tiles', 'roof_tiles_dark', 'roof_tiles_red'],
      tile: 'roof_tiles',
      tiles: 'roof_tiles',
      slate: 'roof_tiles_dark',
      concrete: 'roof_flat',
      asphalt: 'roof_flat',
    },
  },
};

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

function findZipEntry(files, suffix) {
  return files.find((f) => f.toLowerCase().endsWith(suffix.toLowerCase()));
}

async function fetchMaterial(mat) {
  const dir = path.join(OUT_DIR, mat.id);
  const targets = ['albedo.jpg', 'normal.jpg', 'roughness.jpg', 'ao.jpg'];
  const complete = !FORCE && (await exists(path.join(dir, 'albedo.jpg')))
    && (await exists(path.join(dir, 'normal.jpg')));
  if (complete) {
    console.log(`skip ${mat.id} (${mat.assetId}) — файлы уже есть`);
    return;
  }

  await mkdir(dir, { recursive: true });
  const tmp = await mkdtemp(path.join(tmpdir(), 'omsk-tex-'));
  const zipName = `${mat.assetId}_1K-JPG.zip`;
  const zipPath = path.join(tmp, zipName);
  const extractDir = path.join(tmp, 'extract');
  try {
    const url = `https://ambientcg.com/get?file=${zipName}`;
    console.log(`download ${mat.id} (${mat.assetId})…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`);
    await writeFile(zipPath, Buffer.from(await res.arrayBuffer()));
    await mkdir(extractDir, { recursive: true });
    execFileSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'pipe' });
    const files = await readdir(extractDir);
    const color = findZipEntry(files, '_Color.jpg');
    const normal = findZipEntry(files, '_NormalGL.jpg');
    if (!color || !normal) {
      throw new Error(`В архиве ${zipName} нет Color/NormalGL: ${files.join(', ')}`);
    }
    await copyFile(path.join(extractDir, color), path.join(dir, 'albedo.jpg'));
    await copyFile(path.join(extractDir, normal), path.join(dir, 'normal.jpg'));
    const rough = findZipEntry(files, '_Roughness.jpg');
    if (rough) await copyFile(path.join(extractDir, rough), path.join(dir, 'roughness.jpg'));
    const ao = findZipEntry(files, '_AmbientOcclusion.jpg');
    if (ao) await copyFile(path.join(extractDir, ao), path.join(dir, 'ao.jpg'));
    for (const t of targets) {
      if (!(await exists(path.join(dir, t)))) {
        console.log(`  note: ${mat.id} без ${t}`);
      }
    }
    console.log(`saved ${mat.id}: ${targets.filter((t) => existsSync(path.join(dir, t))).join(', ')}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

function materialManifest(mat) {
  const dir = mat.reuse || mat.id;
  const winAlbedo = existsSync(path.join(OUT_DIR, dir, 'albedo_windows.jpg'));
  const winRough = existsSync(path.join(OUT_DIR, dir, 'roughness_windows.jpg'));
  const maps = {
    albedo: `${dir}/${winAlbedo ? 'albedo_windows.jpg' : 'albedo.jpg'}`,
    normal: `${dir}/normal.jpg`,
  };
  if (winRough || existsSync(path.join(OUT_DIR, dir, 'roughness.jpg'))) {
    maps.roughness = `${dir}/${winRough ? 'roughness_windows.jpg' : 'roughness.jpg'}`;
  }
  if (existsSync(path.join(OUT_DIR, dir, 'ao.jpg'))) {
    maps.ao = `${dir}/ao.jpg`;
  }
  return {
    id: mat.id,
    channel: mat.channel,
    label: mat.label,
    assetId: mat.assetId,
    source: 'ambientCG',
    sourceUrl: `https://ambientcg.com/view?id=${mat.assetId}`,
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    tileWidth: mat.tileWidth,
    tileHeight: mat.tileHeight,
    roughness: mat.roughness,
    metallic: mat.metallic,
    osmTag: mat.osmTag,
    ...(mat.tint ? { tint: mat.tint } : {}),
    maps,
  };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  for (const mat of MATERIALS) {
    if (!mat.reuse) await fetchMaterial(mat);
  }
  const manifest = {
    version: 1,
    generatedBy: 'scripts/fetch-textures.mjs',
    materials: MATERIALS.map(materialManifest),
    rules: RULES,
  };
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`manifest: ${MATERIALS.length} материалов -> ${path.relative(ROOT, MANIFEST_PATH)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
