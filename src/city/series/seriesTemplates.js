/**
 * Реестр шаблонов детализации массовых серий Омска (series-facade-details).
 * Точные шаблоны: 1-335/1-335А, 111-90/Омск-90, 97/111-97, 1-447С, 1-464Д.
 * Fallback-архетипы: panel_khrush, brick_khrush, panel_brezh, brick_brezh.
 *
 * Параметры (ширина байка, высота этажа, ритм балконов/входов, состав деталей)
 * калибруются визуально по референсам; структура полей стабильна.
 */

const ACCENTS_LIGHT = ['accentLight'];
const ACCENTS_COLOR = ['accentLight', 'accentBlue', 'accentGreen', 'accentRed'];

function makeTemplate(cfg) {
  return {
    exact: true,
    plinth: { height: 0.85, protrude: 0.045, material: 'concreteDark', ...(cfg.plinth || {}) },
    cornice: { height: 0.32, protrude: 0.12, material: 'concreteLight', ...(cfg.cornice || {}) },
    balconies: {
      kind: 'balcony',
      spacingBays: 3,
      startBay: 1,
      skipEndBays: 1,
      widthRatio: 0.68,
      depth: 1.2,
      slabThickness: 0.15,
      railHeight: 1.0,
      railStyle: 'bars',
      accentMaterials: ACCENTS_LIGHT,
      maxColumnsPerFacade: 3,
      frontBars: 6,
      sideBars: 2,
      railThickness: 0.05,
      ...(cfg.balconies || {}),
    },
    entrances: {
      sides: 'one',
      spacingBays: 4,
      startBay: 1,
      skipEndBays: 1,
      widthBays: 0.7,
      height: 2.45,
      depth: 0.35,
      canopyDepth: 1.0,
      canopyHeight: 0.18,
      steps: 3,
      maxPerFacade: 4,
      ...(cfg.entrances || {}),
    },
    roof: {
      form: 'auto',
      materialId: null,
      pitchRatio: 0.32,
      parapet: true,
      parapetHeight: 0.72,
      parapetThickness: 0.2,
      parapetMaterial: 'concreteLight',
      railing: false,
      vents: true,
      ventsCount: 2,
      chimneys: true,
      chimneysCount: 2,
      liftRooms: false,
      liftRoomsCount: 1,
      ...(cfg.roof || {}),
    },
    windows: {
      widthRatio: 0.58,
      heightRatio: 0.5,
      sillRatio: 0.27,
      cols: 2,
      rows: 2,
      frameMaterial: 'frameSolid',
      frameThickness: 0.07,
      mullionThickness: 0.045,
      glassInset: 0.12,
      wallThickness: 0.32,
      doorWidth: 1.45,
      balconyDoorWidthRatio: 0.72,
      balconyDoorHeightRatio: 0.84,
      ...(cfg.windows || {}),
    },
    interiors: {
      sectionBays: 2,
      corridorWidth: 1.8,
      slabThickness: 0.18,
      partitionThickness: 0.12,
      stairCore: true,
      liftShaft: false,
      ...(cfg.interiors || {}),
    },
    technicalFloor: {
      enabled: true,
      heightRatio: 0.6,
      minHeight: 1.4,
      maxHeight: 2.0,
      protrude: 0.045,
      ventSpacingBays: 3,
      ventWidthRatio: 0.24,
      ventHeightRatio: 0.55,
      ventMaterial: 'concreteDark',
      slatMaterial: 'metalDark',
      ...(cfg.technicalFloor || {}),
    },
    ...cfg,
  };
}

const NO_TECHNICAL_FLOOR = { enabled: false };

/** Точные шаблоны основных массовых серий v1. */
export const SERIES_FACADE_TEMPLATES = {
  '1-335': makeTemplate({
    key: '1-335',
    label: '1-335 / 1-335А (панель, 5 эт.)',
    archetype: 'panel',
    bayWidthMeters: 2.8,
    floorHeightMeters: 2.7,
    cornice: { height: 0.28, protrude: 0.1, material: 'concreteLight' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.68, depth: 1.15, railStyle: 'screen',
      accentMaterials: ['accentLight', 'accentBlue'],
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.64, heightRatio: 0.48, sillRatio: 0.24, cols: 3, rows: 1 },
    roof: {
      form: 'hip', materialId: 'roof_tiles_dark', pitchRatio: 0.32,
      parapet: true, parapetHeight: 0.65, railing: false,
      vents: true, ventsCount: 2, chimneys: true, chimneysCount: 2,
      liftRooms: false,
    },
  }),
  '111-90': makeTemplate({
    key: '111-90',
    label: '111-90 / ОКПС-90 / Омск-90 (панель, 9–10 эт.)',
    archetype: 'panel',
    bayWidthMeters: 3.4,
    floorHeightMeters: 2.8,
    plinth: { height: 0.42, protrude: 0.04, material: 'accentRed' },
    cornice: { height: 0.34, protrude: 0.13, material: 'concreteLight' },
    balconies: {
      // Сдвоенные балконы-лоджии с белыми экранами на фасаде без подъездов,
      // боковые экраны скошены под небольшим углом к плоскости фасада.
      kind: 'balcony', sides: 'non-primary',
      pairSize: 2, spacingBays: 5, startBay: 1, skipEndBays: 1,
      widthRatio: 0.94, maxWidth: 3.3, depth: 1.25, slabThickness: 0.2,
      railHeight: 0.95, railStyle: 'screen',
      accentMaterials: ['accentLight'], maxColumnsPerFacade: 8,
      sideScreens: true, sideSlots: 1, divider: true, angleDeg: 26, dividerAngleDeg: 55,
      pairShiftRatio: 0.21,
    },
    entrances: {
      sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 0,
      widthBays: 0.42, sideWalls: true, sideWallThickness: 0.28,
    },
    windows: {
      widthRatio: 0.44, heightRatio: 0.54, sillRatio: 0.28,
      cols: 2, rows: 1, balconyDoorWidthRatio: 0.4,
      // Подъездные (лестничные) байки: пара коротких окон рядом с простенком.
      stairWindow: {
        widthRatio: 0.68, heightRatio: 0.14, sillRatio: 0.42,
        cols: 1, rows: 1, pairGapRatio: 0.16,
      },
    },
    interiors: { corridorWidth: 1.8, sectionBays: 4, liftShaft: true },
    roof: {
      form: 'flat', materialId: 'roof_flat_light',
      parapet: true, parapetHeight: 0.45, railing: false,
      vents: true, ventsCount: 8, ventsMax: 8, ventsRows: 2,
      ventSize: { t: 1.5, n: 1.0, y: 0.42 }, ventLid: true,
      chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 1,
    },
  }),
  '97': makeTemplate({
    key: '97',
    label: '97 / 111-97 / ОКПС-97 (панель, 9–12 эт.)',
    archetype: 'panel',
    bayWidthMeters: 3.4,
    floorHeightMeters: 2.8,
    cornice: { height: 0.34, protrude: 0.13, material: 'concreteLight' },
    balconies: {
      kind: 'loggia', spacingBays: 4, startBay: 2, skipEndBays: 1,
      widthRatio: 0.72, depth: 0.55, slabThickness: 0.16,
      railHeight: 1.05, railStyle: 'frame',
      accentMaterials: ['accentLight', 'accentGreen'],
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.66, heightRatio: 0.5, sillRatio: 0.25, cols: 3, rows: 2 },
    interiors: { corridorWidth: 1.8, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.78, railing: true,
      vents: true, ventsCount: 3, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
  '1-447s': makeTemplate({
    key: '1-447s',
    label: '1-447С (кирпич, 5 эт.)',
    archetype: 'brick',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.75,
    plinth: { height: 0.95, protrude: 0.05, material: 'concreteDark' },
    cornice: { height: 0.45, protrude: 0.15, material: 'concreteLight' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.66, depth: 1.25, slabThickness: 0.16,
      railHeight: 1.0, railStyle: 'bars',
      accentMaterials: ['accentLight', 'accentBlue'],
      frontBars: 6, sideBars: 2, railThickness: 0.05,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.52, heightRatio: 0.51, sillRatio: 0.26, cols: 2, rows: 2 },
    roof: {
      form: 'hip', materialId: 'roof_tiles_dark', pitchRatio: 0.3,
      parapet: true, parapetHeight: 0.85, railing: true,
      vents: true, ventsCount: 2, chimneys: true, chimneysCount: 3,
      liftRooms: false,
    },
  }),
  'stalin_stucco_shops': makeTemplate({
    key: 'stalin_stucco_shops',
    exact: false,
    complexDetails: true,
    label: 'Сталинка 5 эт. с магазинами (штукатурка, по референсу)',
    archetype: 'brick',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.8,
    plinth: { height: 0.95, protrude: 0.055, material: 'doorDark' },
    cornice: { height: 0.48, protrude: 0.16, material: 'concreteLight' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.66, depth: 1.2, slabThickness: 0.16,
      railHeight: 1.0, railStyle: 'bars', railMaterial: 'accentLight',
      accentMaterials: ['accentLight'], maxColumnsPerFacade: 16,
      frontBars: 7, sideBars: 2, railThickness: 0.045,
    },
    entrances: {
      sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1,
      widthBays: 0.72, height: 2.45, depth: 0.35,
      canopyDepth: 0.9, canopyHeight: 0.16, steps: 3, maxPerFacade: 4,
    },
    windows: { widthRatio: 0.5, heightRatio: 0.52, sillRatio: 0.25, cols: 2, rows: 2 },
    shopfront: {
      enabled: true, widthRatio: 0.78, heightRatio: 0.62, sillRatio: 0.15,
      signHeight: 0.42, signMaterial: 'shopSign', signProtrude: 0.1,
    },
    roof: {
      form: 'hip', materialId: 'roof_metal', pitchRatio: 0.3,
      parapet: false, railing: false,
      vents: false, ventsCount: 0,
      chimneys: true, chimneysCount: 12,
      liftRooms: false,
    },
    technicalFloor: NO_TECHNICAL_FLOOR,
  }),
  'khrush_central_stalin': makeTemplate({
    key: 'khrush_central_stalin',
    exact: false,
    complexDetails: true,
    label: 'Хрущёвка у магистрали (модель Ленинградской пл., 1)',
    archetype: 'brick',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.8,
    plinth: { height: 0.95, protrude: 0.055, material: 'doorDark' },
    cornice: { height: 0.48, protrude: 0.16, material: 'concreteLight' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.66, depth: 1.2, slabThickness: 0.16,
      railHeight: 1.0, railStyle: 'bars', railMaterial: 'accentLight',
      accentMaterials: ['accentLight'], maxColumnsPerFacade: 16,
      frontBars: 4, sideBars: 1, railThickness: 0.045,
    },
    entrances: {
      sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1,
      widthBays: 0.72, height: 2.45, depth: 0.35,
      canopyDepth: 0.9, canopyHeight: 0.16, steps: 3, maxPerFacade: 4,
    },
    windows: { widthRatio: 0.5, heightRatio: 0.52, sillRatio: 0.25, cols: 2, rows: 2 },
    interiors: { sectionBays: 4 },
    shopfront: {
      enabled: true, widthRatio: 0.78, heightRatio: 0.62, sillRatio: 0.15,
      signHeight: 0.42, signMaterial: 'shopSign', signProtrude: 0.1,
    },
    roof: {
      form: 'hip', materialId: 'roof_metal', pitchRatio: 0.3,
      parapet: false, railing: false,
      vents: false, ventsCount: 0,
      chimneys: true, chimneysCount: 12,
      liftRooms: false,
    },
    technicalFloor: NO_TECHNICAL_FLOOR,
  }),
  '1-464d': makeTemplate({
    key: '1-464d',
    label: '1-464Д (панель, 9/12 эт.)',
    archetype: 'panel',
    bayWidthMeters: 3.2,
    floorHeightMeters: 2.8,
    cornice: { height: 0.32, protrude: 0.12, material: 'concreteLight' },
    balconies: {
      kind: 'loggia', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.72, depth: 0.55, slabThickness: 0.16,
      railHeight: 1.05, railStyle: 'frame',
      accentMaterials: ['accentLight', 'accentBlue'],
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.64, heightRatio: 0.48, sillRatio: 0.24, cols: 3, rows: 1 },
    interiors: { corridorWidth: 1.8, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.78, railing: true,
      vents: true, ventsCount: 3, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
  // Группа высоток Красный Путь 101–105: кирпичный фасад, красный кирпич 2 нижних этажа.
  kp101_brick: makeTemplate({
    key: 'kp101_brick',
    label: 'Высотки Красный Путь 101–105 (белый/жёлтый + красный кирпич)',
    archetype: 'brick',
    bayWidthMeters: 3.6,
    floorHeightMeters: 3.0,
    plinth: { height: 0.35, protrude: 0.04, material: 'concreteDark' },
    cornice: { height: 0.3, protrude: 0.12, material: 'concreteLight' },
    balconies: {
      kind: 'loggia', spacingBays: 4, startBay: 1, skipEndBays: 1,
      widthRatio: 0.78, depth: 0.65, slabThickness: 0.16,
      railHeight: 1.1, railStyle: 'frame',
      accentMaterials: ACCENTS_LIGHT,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.68, heightRatio: 0.55, sillRatio: 0.24, cols: 3, rows: 2 },
    interiors: { corridorWidth: 1.9, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.95, railing: true,
      vents: true, ventsCount: 4, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
};

/** 4 fallback-архетипа для остальных серий и нераспознанных семейств. */
export const ARCHETYPE_TEMPLATES = {
  panel_khrush: makeTemplate({
    key: 'panel_khrush',
    exact: false,
    label: 'Хрущёвка панельная (архетип)',
    archetype: 'panel',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.7,
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.68, depth: 1.15, railStyle: 'bars',
      accentMaterials: ACCENTS_LIGHT,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.64, heightRatio: 0.48, sillRatio: 0.24, cols: 3, rows: 1 },
    roof: {
      form: 'hip', materialId: 'roof_tiles_dark', pitchRatio: 0.32,
      parapet: true, parapetHeight: 0.65, railing: false,
      vents: true, ventsCount: 2, chimneys: true, chimneysCount: 2,
      liftRooms: false,
    },
  }),
  brick_khrush: makeTemplate({
    key: 'brick_khrush',
    exact: false,
    label: 'Хрущёвка кирпичная (архетип)',
    archetype: 'brick',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.75,
    plinth: { height: 0.9, protrude: 0.05, material: 'concreteDark' },
    cornice: { height: 0.4, protrude: 0.14, material: 'concreteLight' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.66, depth: 1.2, railStyle: 'bars',
      accentMaterials: ACCENTS_LIGHT,
      frontBars: 6, sideBars: 2, railThickness: 0.05,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.52, heightRatio: 0.51, sillRatio: 0.26, cols: 2, rows: 2 },
    roof: {
      form: 'hip', materialId: 'roof_tiles_dark', pitchRatio: 0.3,
      parapet: true, parapetHeight: 0.8, railing: true,
      vents: true, ventsCount: 2, chimneys: true, chimneysCount: 2,
      liftRooms: false,
    },
  }),
  panel_brezh: makeTemplate({
    key: 'panel_brezh',
    exact: false,
    label: 'Брежневка панельная (архетип)',
    archetype: 'panel',
    bayWidthMeters: 3.4,
    floorHeightMeters: 2.8,
    balconies: {
      kind: 'loggia', spacingBays: 4, startBay: 1, skipEndBays: 1,
      widthRatio: 0.72, depth: 0.55, slabThickness: 0.16,
      railHeight: 1.05, railStyle: 'frame',
      accentMaterials: ACCENTS_LIGHT,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.66, heightRatio: 0.5, sillRatio: 0.25, cols: 3, rows: 2 },
    interiors: { corridorWidth: 1.8, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.78, railing: true,
      vents: true, ventsCount: 3, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
  brick_brezh: makeTemplate({
    key: 'brick_brezh',
    exact: false,
    label: 'Брежневка кирпичная (архетип)',
    archetype: 'brick',
    bayWidthMeters: 3.0,
    floorHeightMeters: 2.8,
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.66, depth: 1.2, railStyle: 'bars',
      accentMaterials: ACCENTS_COLOR,
      frontBars: 5, sideBars: 2, railThickness: 0.05,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.54, heightRatio: 0.5, sillRatio: 0.26, cols: 2, rows: 2 },
    interiors: { corridorWidth: 1.8, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.8, railing: true,
      vents: true, ventsCount: 2, chimneys: true, chimneysCount: 2,
      liftRooms: false,
    },
  }),
  panel_highrise: makeTemplate({
    key: 'panel_highrise',
    exact: false,
    label: 'Высотный дом, панель (архетип)',
    archetype: 'panel',
    bayWidthMeters: 3.6,
    floorHeightMeters: 3.0,
    plinth: { height: 1.0, protrude: 0.05, material: 'concreteDark' },
    balconies: {
      kind: 'loggia', spacingBays: 4, startBay: 1, skipEndBays: 1,
      widthRatio: 0.78, depth: 0.65, slabThickness: 0.16,
      railHeight: 1.1, railStyle: 'frame',
      accentMaterials: ACCENTS_LIGHT,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.68, heightRatio: 0.55, sillRatio: 0.24, cols: 3, rows: 2 },
    interiors: { corridorWidth: 1.9, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.95, railing: true,
      vents: true, ventsCount: 4, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
  brick_highrise: makeTemplate({
    key: 'brick_highrise',
    exact: false,
    label: 'Высотный дом, кирпич/монолит (архетип)',
    archetype: 'brick',
    bayWidthMeters: 3.4,
    floorHeightMeters: 3.0,
    plinth: { height: 1.0, protrude: 0.05, material: 'concreteDark' },
    balconies: {
      kind: 'balcony', spacingBays: 3, startBay: 1, skipEndBays: 1,
      widthRatio: 0.68, depth: 1.0, slabThickness: 0.16,
      railHeight: 1.05, railStyle: 'frame',
      accentMaterials: ACCENTS_COLOR,
      frontBars: 4, sideBars: 2, railThickness: 0.05,
    },
    entrances: { sides: 'one', spacingBays: 4, startBay: 1, skipEndBays: 1, steps: 3 },
    windows: { widthRatio: 0.6, heightRatio: 0.54, sillRatio: 0.25, cols: 3, rows: 2 },
    interiors: { corridorWidth: 1.9, sectionBays: 2, liftShaft: true },
    roof: {
      form: 'flat',
      parapet: true, parapetHeight: 0.95, railing: true,
      vents: true, ventsCount: 4, chimneys: false, chimneysCount: 0,
      liftRooms: true, liftRoomsCount: 2,
    },
  }),
};

const FAMILY_RULES = [
  { key: '1-335', re: /1-335/ },
  { key: '111-90', re: /(111-90|окпс-90|омск-90)/ },
  { key: '97', re: /(111-97|окпс-97|^97\b|^97\s*\/)/ },
  { key: '1-447s', re: /1-447\s*с/ },
  { key: '1-464d', re: /1-464\s*д/ },
];

export function templateKeyForFamily(family) {
  const f = String(family || '').toLowerCase().replace(/ё/g, 'е').trim();
  if (!f) return null;
  for (const rule of FAMILY_RULES) {
    if (rule.re.test(f)) return rule.key;
  }
  return null;
}

function archetypeFromSeries(record, series) {
  const ts = String(series?.textureSetId || '');
  const family = String(series?.family || '').toLowerCase();
  const floors = Number(record?.floors) || Math.round((Number(record?.height) || 15) / 3);
  const material = String(record?.feature?.properties?.['building:material'] || '').toLowerCase();
  const isBrick = family.includes('кирпич') || ts.includes('brick') || ts.includes('block')
    || material === 'brick' || material.includes('кирпич');
  const isHighRise = floors >= 13;
  if (isHighRise) {
    return isBrick ? ARCHETYPE_TEMPLATES.brick_highrise : ARCHETYPE_TEMPLATES.panel_highrise;
  }
  const isBrezh = floors >= 7 || ts.startsWith('late_') || ts.startsWith('brezh_') || ts.includes('brezh');
  if (isBrick) return isBrezh ? ARCHETYPE_TEMPLATES.brick_brezh : ARCHETYPE_TEMPLATES.brick_khrush;
  return isBrezh ? ARCHETYPE_TEMPLATES.panel_brezh : ARCHETYPE_TEMPLATES.panel_khrush;
}

/**
 * Выбирает шаблон детализации для серийной записи.
 * @returns {{ template: object, exact: boolean }}
 */
export function resolveSeriesTemplate(record, series) {
  if (!series) return null;
  if (series.templateKey) {
    const direct = SERIES_FACADE_TEMPLATES[series.templateKey] || ARCHETYPE_TEMPLATES[series.templateKey];
    if (direct) return { template: direct, exact: true };
  }
  const byFamily = templateKeyForFamily(series.family);
  if (byFamily && SERIES_FACADE_TEMPLATES[byFamily]) {
    return { template: SERIES_FACADE_TEMPLATES[byFamily], exact: true };
  }
  const ts = String(series.textureSetId || '');
  const fallbackBySet = {
    fallback_panel_khrush: ARCHETYPE_TEMPLATES.panel_khrush,
    fallback_brick_khrush: ARCHETYPE_TEMPLATES.brick_khrush,
    fallback_panel_brezh: ARCHETYPE_TEMPLATES.panel_brezh,
    fallback_brick_brezh: ARCHETYPE_TEMPLATES.brick_brezh,
    fallback_panel_highrise: ARCHETYPE_TEMPLATES.panel_highrise,
    fallback_brick_highrise: ARCHETYPE_TEMPLATES.brick_highrise,
  };
  if (fallbackBySet[ts]) return { template: fallbackBySet[ts], exact: false };
  return { template: archetypeFromSeries(record, series), exact: false };
}

export function getTemplateByKey(key) {
  return SERIES_FACADE_TEMPLATES[key] || ARCHETYPE_TEMPLATES[key] || null;
}

export function allTemplateKeys() {
  return [...Object.keys(SERIES_FACADE_TEMPLATES), ...Object.keys(ARCHETYPE_TEMPLATES)];
}
