/**
 * Единая сетка фасадных модулей (bay × floor) для серийных зданий:
 * окна, балконные двери, входные двери. Используется и стенами (проёмы),
 * и генератором рам/стекла/интерьеров, и деталями балконов/входов.
 */
import {
  openRingXZ, simplifyRingXZ, canonicalRingXZ, footprintFrame,
  balconyBayIndices, entranceBayIndices, capEvenly,
} from './facadeLayout.js';

function toXZ(points) {
  return (points || []).map((p) => ({
    x: Number(p.x),
    z: Number.isFinite(Number(p.z)) ? Number(p.z) : Number(p.y),
  }));
}

function complexEdges(prep, bayWidthMeters) {
  const feature = prep.feature || {};
  const outer = canonicalRingXZ(simplifyRingXZ(openRingXZ(toXZ(feature.footprint))), true);
  const holes = (feature.holes || [])
    .map((h) => canonicalRingXZ(simplifyRingXZ(openRingXZ(toXZ(h))), false))
    .filter((h) => h.length >= 3);
  const outerFrame = footprintFrame(outer);
  const rings = [outer, ...holes].filter((r) => r.length >= 3);
  let globalIndex = 0;
  const edges = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const ux = dx / length, uz = dz / length;
      const nx = dz / length, nz = -dx / length;
      const bays = length >= 2.2 ? Math.max(1, Math.round(length / bayWidthMeters)) : 0;
      const alongMain = Math.abs(ux * outerFrame.ax + uz * outerFrame.az);
      // Длинные крылья сложного контура тоже считаются фасадами.
      const isFacade = length >= 6 && (alongMain >= 0.5 || length >= 18);
      edges.push({
        index: globalIndex++,
        a: { x: a.x, z: a.z },
        b: { x: b.x, z: b.z },
        dx, dz, ux, uz, nx, nz, length,
        alongMain,
        isFacade,
        isEnd: !isFacade,
        bays,
        bayWidth: bays > 0 ? length / bays : 0,
      });
    }
  }
  return edges;
}

function moduleSize(type, bayWidth, floorHeight, wcfg, shopCfg = null) {
  const maxW = Math.max(0.45, bayWidth - 0.34);
  if (type === 'shopWindow') {
    const scfg = shopCfg || {};
    const width = Math.min(Math.max(0.8, bayWidth * (scfg.widthRatio ?? 0.78)), maxW);
    const sill = floorHeight * (scfg.sillRatio ?? 0.15);
    const height = Math.min(Math.max(0.9, floorHeight * (scfg.heightRatio ?? 0.62)), floorHeight - sill - 0.12);
    return { width, height, sill };
  }
  if (type === 'entranceDoor') {
    const width = Math.min(wcfg.doorWidth || 1.45, maxW);
    const height = Math.max(1.7, Math.min(wcfg.doorHeight || 2.25, floorHeight - 0.18));
    return { width, height, sill: 0.03 };
  }
  if (type === 'balconyDoor') {
    const width = Math.min(Math.max(0.55, bayWidth * (wcfg.balconyDoorWidthRatio ?? 0.72)), maxW);
    const height = Math.max(1.6, Math.min(floorHeight * (wcfg.balconyDoorHeightRatio ?? 0.84), floorHeight - 0.12));
    return { width, height, sill: 0.03 };
  }
  if (type === 'stairWindow') {
    const sc = wcfg.stairWindow || {};
    const width = Math.min(Math.max(0.5, bayWidth * (sc.widthRatio ?? 0.6)), maxW);
    const sill = floorHeight * (sc.sillRatio ?? 0.5);
    const height = Math.min(Math.max(0.45, floorHeight * (sc.heightRatio ?? 0.25)), floorHeight - sill - 0.12);
    return { width, height, sill };
  }
  let width = Math.min(Math.max(0.5, bayWidth * (wcfg.widthRatio ?? 0.58)), maxW);
  let sill = floorHeight * (wcfg.sillRatio ?? 0.27);
  let height = Math.min(Math.max(0.7, floorHeight * (wcfg.heightRatio ?? 0.5)), floorHeight - 0.12);
  if (sill + height > floorHeight - 0.12) {
    height = Math.max(0.6, floorHeight - 0.12 - sill);
  }
  return { width, height, sill };
}

export function buildFacadePlan(prep) {
  if (!prep) return { edges: [], modules: [], counts: { window: 0, balconyDoor: 0, entranceDoor: 0 } };
  const template = prep.template || {};
  const wcfg = template.windows || {};
  const floors = Math.max(1, Math.round(Number(prep.floors) || 1));
  const floorHeight = Number(prep.floorHeight) > 0 ? prep.floorHeight : (prep.height / floors);
  const baseElevation = Number(prep.baseElevation) || 0;
  const bayWidthDefault = Number(template.bayWidthMeters) > 0
    ? Number(template.bayWidthMeters) : Number(prep.tileWidthMeters) || 3.0;
  const layout = prep.layout;
  const simple = Boolean(layout?.eligible && layout.edges?.length);
  const baseEdges = simple ? layout.edges : complexEdges(prep, bayWidthDefault);

  let primaryFacadeIndex = simple && layout.facades?.length ? layout.facades[0] : -1;
  if (primaryFacadeIndex < 0) {
    let longest = null;
    for (const e of baseEdges) {
      if (e.isFacade && (!longest || e.length > longest.length)) longest = e;
    }
    primaryFacadeIndex = longest ? longest.index : -1;
  }
  const bcfg = template.balconies;
  const ecfg = template.entrances;
  const shopCfg = template.shopfront?.enabled ? template.shopfront : null;
  const allowComplex = Boolean(template.complexDetails);
  const edgePlans = [];
  const modules = [];
  const counts = { window: 0, balconyDoor: 0, entranceDoor: 0, shopWindow: 0 };

  for (const edge of baseEdges) {
    if (!edge.bays || edge.bays <= 0) {
      edgePlans.push({
        edge, bays: 0, bayWidth: 0, modules: [],
        balconyBays: new Set(), entranceBays: new Set(),
      });
      continue;
    }
    const bayWidth = edge.bayWidth > 0 ? edge.bayWidth : edge.length / edge.bays;
    const balconyBays = new Set();
    const balconySides = bcfg?.sides || 'all';
    const balconyEdgeOk = balconySides === 'all'
      || (balconySides === 'primary' && edge.index === primaryFacadeIndex)
      || (balconySides === 'non-primary' && edge.index !== primaryFacadeIndex);
    if ((simple || allowComplex) && edge.isFacade && balconyEdgeOk
        && bcfg && bcfg.kind !== 'none' && floors > 1) {
      const pairSize = Math.max(1, Math.floor(Number(bcfg.pairSize) || 1));
      const rawBays = balconyBayIndices(edge, bcfg);
      let bays;
      if (pairSize > 1) {
        const groups = [];
        for (let i = 0; i < rawBays.length; i += pairSize) groups.push(rawBays.slice(i, i + pairSize));
        const maxGroups = Math.max(1, Math.floor((Number(bcfg.maxColumnsPerFacade) || 3) / pairSize));
        bays = capEvenly(groups, maxGroups).flat();
      } else {
        bays = capEvenly(rawBays, Number(bcfg.maxColumnsPerFacade) || 3);
      }
      for (const b of bays) balconyBays.add(b);
    }
    const entranceBays = new Set();
    if ((simple || allowComplex) && edge.isFacade && ecfg && ecfg.sides !== 'none') {
      const allowed = ecfg.sides === 'both' || edge.index === primaryFacadeIndex;
      if (allowed) {
        const bays = capEvenly(
          entranceBayIndices(edge, ecfg),
          Number(ecfg.maxPerFacade) || 4
        );
        for (const b of bays) entranceBays.add(b);
      }
    }

    const edgeMods = [];
    for (let f = 0; f < floors; f++) {
      const floorY = baseElevation + f * floorHeight;
      const floorTop = floorY + floorHeight;
      for (let bay = 0; bay < edge.bays; bay++) {
        let type = 'window';
        if (f === 0 && entranceBays.has(bay)) type = 'entranceDoor';
        else if (f === 0 && shopCfg && edge.index === primaryFacadeIndex) type = 'shopWindow';
        else if (f >= 1 && balconyBays.has(bay)) type = 'balconyDoor';
        else if (f >= 1 && entranceBays.has(bay) && wcfg.stairWindow) type = 'stairWindow';
        const st = wcfg.stairWindow;
        if (type === 'stairWindow' && st && st.pair !== false) {
          // Пара коротких лестничных окон рядом (с простенком между ними).
          const maxPairW = Math.max(0.45, bayWidth - 0.34);
          const pairW = Math.min(Math.max(0.6, bayWidth * (st.widthRatio ?? 0.68)), maxPairW);
          const gap = bayWidth * Math.max(0.05, Number(st.pairGapRatio) || 0.16);
          const width = Math.max(0.26, (pairW - gap) / 2);
          const sill = floorHeight * (st.sillRatio ?? 0.42);
          const height = Math.min(
            Math.max(0.32, floorHeight * (st.heightRatio ?? 0.14)),
            floorHeight - sill - 0.12
          );
          const y0 = floorY + sill;
          const y1 = Math.min(floorTop - 0.04, y0 + height);
          const baseT = (bay + 0.5) * bayWidth;
          const shift = (width + gap) / 2;
          for (const dir of [-1, 1]) {
            const tCenter = baseT + dir * shift;
            const mod = {
              edgeIndex: edge.index,
              bay, floor: f, type,
              tL: bay * bayWidth, tR: (bay + 1) * bayWidth, tCenter,
              width, height: Math.max(0.32, y1 - y0), sill,
              openingT0: tCenter - width / 2,
              openingT1: tCenter + width / 2,
              y0, y1: Math.max(y0 + 0.32, y1),
              floorY, floorTop,
            };
            edgeMods.push(mod);
            modules.push(mod);
            counts[type]++;
          }
          continue;
        }
        const { width, height, sill } = moduleSize(type, bayWidth, floorHeight, wcfg, shopCfg);
        const tL = bay * bayWidth;
        const tR = (bay + 1) * bayWidth;
        let tCenter = (bay + 0.5) * bayWidth;
        // В сдвоенной паре двери/окна балконов смещаются к внешним краям лоджий,
        // освобождая центр под клиновидную перегородку.
        if (type === 'balconyDoor' && bcfg?.pairShiftRatio && balconyBays.has(bay)) {
          const hasLeft = balconyBays.has(bay - 1);
          const hasRight = balconyBays.has(bay + 1);
          if (hasLeft !== hasRight) {
            tCenter += (hasLeft ? 1 : -1) * bayWidth * Number(bcfg.pairShiftRatio);
          }
        }
        const y0 = floorY + sill;
        const y1 = Math.min(floorTop - 0.04, y0 + height);
        const mod = {
          edgeIndex: edge.index,
          bay, floor: f, type,
          tL, tR, tCenter,
          width, height: Math.max(0.4, y1 - y0), sill,
          openingT0: tCenter - width / 2,
          openingT1: tCenter + width / 2,
          y0, y1: Math.max(y0 + 0.4, y1),
          floorY, floorTop,
        };
        edgeMods.push(mod);
        modules.push(mod);
        counts[type]++;
      }
    }
    edgePlans.push({
      edge, bays: edge.bays, bayWidth,
      modules: edgeMods,
      balconyBays, entranceBays,
    });
  }
  return {
    edges: edgePlans,
    modules,
    counts,
    floors,
    floorHeight,
    baseElevation,
    simple,
  };
}
