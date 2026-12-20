/**
 * Генератор геометрических деталей серийных фасадов и кровель v2:
 * - цоколь/карниз/балконы/лоджии/входы/кровля (v1, улучшенные решётки);
 * - генеративные окна: проёмы в стенах (LocalBuildingFeature), рамы, стёкла, двери;
 * - минимальные интерьеры: перекрытия, внутренние грани стен, перегородки,
 *   лестничные клетки/шахты, балконные двери.
 * Всё пишется в DetailBuffer по классам и сливается в тайловые батчи.
 */
import earcut from 'earcut';
import {
  DetailBuffer,
  facadeFrame,
  offsetData,
  createDetailMesh,
  framePoint,
  slab,
  railBars,
  screenPanel,
  steps,
  canopy,
} from './detailKit.js';
import {
  getDetailMaterial,
  WINDOW_GLOW_ATLAS_COLS,
  WINDOW_GLOW_ATLAS_ROWS,
  FRAME_ATLAS_COLS,
  FRAME_ATLAS_ROWS,
} from './detailMaterials.js';
import {
  seriesHash01,
} from './facadeLayout.js';
import { buildFacadePlan } from './facadeModules.js';
import { isPitchedRoofRecord, computeHipRoofSpec, computeHipRoofSpecsForRing } from '../roofShape.js';

function flatQuad(buffer, classKey, frame, t0, t1, y0, y1, n, nx, ny, nz) {
  if (t1 - t0 < 1e-5 || y1 - y0 < 1e-5) return;
  const P = (tt, yy) => framePoint(frame, tt, n, yy);
  buffer.addQuad(classKey, P(t0, y0), P(t1, y0), P(t1, y1), P(t0, y1), nx, ny, nz);
}

function pickAccent(cfg, featureId, edgeIndex, bayIndex) {
  const list = cfg?.accentMaterials && cfg.accentMaterials.length
    ? cfg.accentMaterials : ['accentLight'];
  const h = seriesHash01(featureId, edgeIndex, bayIndex, 17);
  return list[Math.min(list.length - 1, Math.floor(h * list.length))];
}

/**
 * Призма по отрезку плана (a -> b в координатах t/n фрейма фасада) с толщиной
 * внутрь, перпендикулярно нормали (nt, nn). Нужна для скошенных боковых экранов
 * и перегородок сдвоенных балконов 111-90.
 */
function addPlanPrism(buffer, classKey, frame, a, b, y0, y1, thickness, nt, nn) {
  const dtRaw = b.t - a.t;
  const dnRaw = b.n - a.n;
  const len = Math.hypot(dtRaw, dnRaw) || 1;
  const dt = dtRaw / len;
  const dn = dnRaw / len;
  const ia = { t: a.t - nt * thickness, n: a.n - nn * thickness };
  const ib = { t: b.t - nt * thickness, n: b.n - nn * thickness };
  const P = (pt, y) => framePoint(frame, pt.t, pt.n, y);
  const worldN = (ct, cn) => ({
    x: frame.ux * ct + frame.nx * cn,
    z: frame.uz * ct + frame.nz * cn,
  });
  const no = worldN(nt, nn);
  const ni = worldN(-nt, -nn);
  const nA = worldN(-dt, -dn);
  const nB = worldN(dt, dn);
  buffer.addQuad(classKey, P(a, y0), P(b, y0), P(b, y1), P(a, y1), no.x, 0, no.z);
  buffer.addQuad(classKey, P(ia, y0), P(ib, y0), P(ib, y1), P(ia, y1), ni.x, 0, ni.z);
  buffer.addQuad(classKey, P(a, y1), P(b, y1), P(ib, y1), P(ia, y1), 0, 1, 0);
  buffer.addQuad(classKey, P(a, y0), P(b, y0), P(ib, y0), P(ia, y0), 0, -1, 0);
  buffer.addQuad(classKey, P(a, y0), P(ia, y0), P(ia, y1), P(a, y1), nA.x, 0, nA.z);
  buffer.addQuad(classKey, P(b, y0), P(ib, y0), P(ib, y1), P(b, y1), nB.x, 0, nB.z);
}

/** Плита балкона трапециевидного плана (задняя грань шире передней, прямая передняя грань). */
function addChamferSlab(buffer, classKey, frame, {
  tCenter, yBottom, thickness, depth, backHalf, frontHalf,
}) {
  const yTop = yBottom + thickness;
  const nBack = -0.02;
  const P = (dt, nn, y) => framePoint(frame, tCenter + dt, nn, y);
  const bl0 = P(-backHalf, nBack, yBottom), br0 = P(backHalf, nBack, yBottom);
  const fl0 = P(-frontHalf, depth, yBottom), fr0 = P(frontHalf, depth, yBottom);
  const bl1 = P(-backHalf, nBack, yTop), br1 = P(backHalf, nBack, yTop);
  const fl1 = P(-frontHalf, depth, yTop), fr1 = P(frontHalf, depth, yTop);
  buffer.addQuad(classKey, bl1, br1, fr1, fl1, 0, 1, 0);
  buffer.addQuad(classKey, bl0, br0, fr0, fl0, 0, -1, 0);
  buffer.addQuad(classKey, fl0, fr0, fr1, fl1, frame.nx, 0, frame.nz);
  // Боковые скосы плиты закрыты скошенными боковыми экранами.
}

// --- Фасадные детали v1 (цоколь, карниз, балконы, лоджии, входы) ---

function addFacadeDetails(buffer, prep, mode, plan) {
  const { feature, layout, template, floors, floorHeight, height, baseElevation } = prep;
  if (!layout || !template) return;
  if (!layout.eligible && !template.complexDetails) return;
  const topY = baseElevation + height;
  const residentialTop = baseElevation + floors * floorHeight;
  const facadeEdgePlans = plan.edges
    .filter((ep) => ep.edge.isFacade && ep.bays > 0)
    .sort((a, b) => b.edge.length - a.edge.length);
  const primaryFacadeIndex = facadeEdgePlans[0]?.edge.index ?? -1;
  const shopCfg = template.shopfront?.enabled ? template.shopfront : null;

  for (const edgePlan of plan.edges) {
    const edge = edgePlan.edge;
    const frame = facadeFrame(edge);

    if (template.plinth && template.plinth.height > 0) {
      const p = template.plinth;
      const plinthOpts = {
        n0: 0, n1: p.protrude ?? 0.05,
        y0: baseElevation - 0.1, y1: baseElevation + p.height,
        outer: true, top: true, bottom: false,
      };
      // Цоколь прерывается только на ширину входного портала (дверь не перекрывается,
      // а простенки по бокам подъезда остаются с цоколем).
      const segments = [];
      if (edge.isFacade && edgePlan.entranceBays?.size > 0 && edgePlan.bays > 0) {
        const bayW = edgePlan.bayWidth > 0 ? edgePlan.bayWidth : edge.length / edgePlan.bays;
        const ecfg = template.entrances || {};
        const portalW = Math.max(1.2, Math.min(bayW * (ecfg.widthBays ?? 0.7), 2.2));
        const sideExtra = ecfg.sideWalls ? ((ecfg.sideWallThickness ?? 0.28) + 0.08) : 0;
        const gapHalf = Math.min(bayW / 2, portalW / 2 + sideExtra + 0.05);
        let cursor = 0;
        for (const bay of [...edgePlan.entranceBays].sort((a, b) => a - b)) {
          const c = (bay + 0.5) * bayW;
          const t0 = Math.max(0, c - gapHalf);
          const t1 = Math.min(edge.length, c + gapHalf);
          if (t0 > cursor + 0.01) segments.push([cursor, t0]);
          cursor = Math.max(cursor, t1);
        }
        if (cursor < edge.length - 0.01) segments.push([cursor, edge.length]);
      } else {
        segments.push([0, edge.length]);
      }
      for (const [t0, t1] of segments) {
        const sub = {
          a: { x: frame.a.x + frame.ux * t0, z: frame.a.z + frame.uz * t0 },
          ux: frame.ux, uz: frame.uz, nx: frame.nx, nz: frame.nz,
        };
        buffer.addBand(p.material || 'concreteDark', sub, t1 - t0, plinthOpts);
      }
    }
    if (template.cornice && template.cornice.height > 0) {
      const c = template.cornice;
      buffer.addBand(c.material || 'concreteLight', frame, edge.length, {
        n0: 0, n1: c.protrude ?? 0.12,
        y0: topY - c.height, y1: topY,
        outer: true, top: true, bottom: true,
      });
    }

    if (!edge.isFacade) continue;

    // Вывески над витринами первого этажа на главном фасаде.
    if (shopCfg && edge.index === primaryFacadeIndex && edgePlan.bays > 0) {
      const signH = shopCfg.signHeight ?? 0.42;
      const y1 = baseElevation + floorHeight - 0.06;
      const y0 = y1 - signH;
      const nOut = shopCfg.signProtrude ?? 0.1;
      const gap = Math.min(0.12, edge.bayWidth * 0.06);
      for (let bay = 0; bay < edgePlan.bays; bay++) {
        if (edgePlan.entranceBays.has(bay)) continue;
        flatQuad(buffer, shopCfg.signMaterial || 'shopSign', frame,
          bay * edge.bayWidth + gap, (bay + 1) * edge.bayWidth - gap,
          y0, y1, nOut, edge.nx, 0, edge.nz);
      }
    }

    // Балконы / лоджии вертикальными столбцами.
    const bcfg = template.balconies;
    if (bcfg && bcfg.kind !== 'none' && floors > 1) {
      const pairSize = Math.max(1, Math.floor(Number(bcfg.pairSize) || 1));
      const special = pairSize > 1 || bcfg.sideScreens || bcfg.divider || Number(bcfg.angleDeg) > 0;
      if (special) {
        const bays = [...edgePlan.balconyBays].sort((a, b) => a - b);
        const groups = [];
        for (let i = 0; i < bays.length;) {
          const g = [bays[i]];
          while (g.length < pairSize && i + g.length < bays.length
              && bays[i + g.length] === g[g.length - 1] + 1) {
            g.push(bays[i + g.length]);
          }
          groups.push(g);
          i += g.length;
        }
        const depth = bcfg.depth ?? 1.2;
        const slabT = bcfg.slabThickness ?? 0.15;
        const railH = bcfg.railHeight ?? 1.0;
        const railStyle = bcfg.railStyle || 'bars';
        const angleRad = Math.max(0, Math.min(35, Number(bcfg.angleDeg) || 0)) * Math.PI / 180;
        const maxW = bcfg.maxWidth ?? 2.2;
        for (const group of groups) {
          const first = group[0];
          const last = group[group.length - 1];
          const tCenter = ((first + last + 1) / 2) * edge.bayWidth;
          const accent = pickAccent(bcfg, feature.id, edge.index, first);
          let width;
          if (group.length > 1) {
            width = Math.min(edge.bayWidth * group.length * (bcfg.widthRatio ?? 0.92), maxW * group.length);
          } else {
            width = Math.max(0.85, Math.min(edge.bayWidth * (bcfg.widthRatio ?? 0.68), maxW));
          }
          const backHalf = width / 2;
          const chamfer = group.length > 1 ? Math.min(backHalf * 0.5, depth * Math.tan(angleRad)) : 0;
          const frontHalf = Math.max(0.4, backHalf - chamfer);
          const yStart = baseElevation + floorHeight;
          const yEnd = residentialTop;
          for (let f = 1; f < floors; f++) {
            const yF = baseElevation + f * floorHeight;
            const slabBottom = yF - 0.02;
            addChamferSlab(buffer, 'concreteLight', frame, {
              tCenter, yBottom: slabBottom, thickness: slabT, depth, backHalf, frontHalf,
            });
            if (railStyle === 'bars') {
              railBars(buffer, bcfg.railMaterial || 'metalDark', frame, {
                t: tCenter, n: depth - 0.03, yBottom: slabBottom + slabT,
                width: frontHalf * 2 * 0.92, height: railH,
                depth: Math.max(0.2, depth - 0.06),
                frontBars: bcfg.frontBars ?? 6,
                sideBars: bcfg.sideBars ?? 2,
                barSize: bcfg.railThickness ?? 0.05,
              });
            } else if (bcfg.sideScreens) {
              // Облегчённые белые экраны-парапеты и поручни (плоские грани — бюджет города).
              const panelW = frontHalf * 2 * 0.96;
              const panelH = Math.max(0.4, railH - 0.08);
              const panelBottom = slabBottom + slabT + 0.02;
              flatQuad(buffer, accent, frame,
                tCenter - panelW / 2, tCenter + panelW / 2,
                panelBottom, panelBottom + panelH, depth - 0.045, edge.nx, 0, edge.nz);
              const railN0 = depth - 0.075;
              const railN1 = depth - 0.01;
              const railY0 = slabBottom + slabT + railH;
              const railY1 = railY0 + 0.06;
              const RP = (tt, nn, yy) => framePoint(frame, tt, nn, yy);
              buffer.addQuad('metalDark',
                RP(tCenter - panelW / 2, railN1, railY0), RP(tCenter + panelW / 2, railN1, railY0),
                RP(tCenter + panelW / 2, railN1, railY1), RP(tCenter - panelW / 2, railN1, railY1),
                edge.nx, 0, edge.nz);
              buffer.addQuad('metalDark',
                RP(tCenter - panelW / 2, railN0, railY1), RP(tCenter + panelW / 2, railN0, railY1),
                RP(tCenter + panelW / 2, railN1, railY1), RP(tCenter - panelW / 2, railN1, railY1),
                0, 1, 0);
            } else {
              const panelH = Math.max(0.4, railH - 0.08);
              screenPanel(buffer, accent, frame, {
                t: tCenter, n: depth - 0.045, yBottom: slabBottom + slabT + 0.02,
                width: frontHalf * 2 * 0.96, height: panelH, thickness: 0.06,
              });
              buffer.addBoxLocal('metalDark', frame, {
                t: tCenter, n: depth - 0.03, y: slabBottom + slabT + railH,
              }, { t: frontHalf * 2 * 0.94, n: 0.06, y: 0.06 });
              for (const side of [-1, 1]) {
                buffer.addBoxLocal('metalDark', frame, {
                  t: tCenter + side * frontHalf * 0.94, n: depth - 0.03,
                  y: slabBottom + slabT + railH / 2,
                }, { t: 0.055, n: 0.055, y: railH });
              }
            }
          }
          if (bcfg.sideScreens) {
            // Скошенные боковые экраны на всю высоту балконного блока.
            const slots = Math.max(0, Math.min(4, Number(bcfg.sideSlots) || 0));
            for (const side of [-1, 1]) {
              const a = { t: tCenter + side * backHalf, n: -0.02 };
              const b = { t: tCenter + side * frontHalf, n: depth - 0.02 };
              const dt = b.t - a.t;
              const dn = b.n - a.n;
              const len = Math.hypot(dt, dn) || 1;
              const nt = side > 0 ? dn / len : -dn / len;
              const nn = side > 0 ? -dt / len : dt / len;
              const snx = frame.ux * nt + frame.nx * nn;
              const snz = frame.uz * nt + frame.nz * nn;
              // Плоский белый экран (материал двусторонний) — экономно по бюджету.
              buffer.addQuad(accent,
                framePoint(frame, a.t, a.n, yStart), framePoint(frame, b.t, b.n, yStart),
                framePoint(frame, b.t, b.n, yEnd), framePoint(frame, a.t, a.n, yEnd),
                snx, 0, snz);
              if (slots > 0) {
                const wnx = snx;
                const wnz = snz;
                const Pt = (pt, y) => framePoint(frame, pt.t, pt.n, y);
                for (let f = 1; f < floors; f++) {
                  const yC = baseElevation + f * floorHeight + floorHeight * 0.58;
                  const slotH = Math.min(0.55, floorHeight * 0.22);
                  const halfLen = 0.045;
                  for (let s = 0; s < slots; s++) {
                    const sPos = (s + 1) / (slots + 1);
                    const c = { t: a.t + dt * sPos, n: a.n + dn * sPos };
                    const p0 = {
                      t: c.t - (dt / len) * halfLen + nt * 0.02,
                      n: c.n - (dn / len) * halfLen + nn * 0.02,
                    };
                    const p1 = {
                      t: c.t + (dt / len) * halfLen + nt * 0.02,
                      n: c.n + (dn / len) * halfLen + nn * 0.02,
                    };
                    buffer.addQuad('concreteDark',
                      Pt(p0, yC - slotH / 2), Pt(p1, yC - slotH / 2),
                      Pt(p1, yC + slotH / 2), Pt(p0, yC + slotH / 2),
                      wnx, 0, wnz);
                  }
                }
              }
            }
          }
          if (bcfg.divider && group.length > 1) {
            // Клиновидная перегородка между сдвоенными балконами: две скошенные
            // плоскости сходятся к передней кромке (характерный «уголок» 111-90).
            const divAngle = Math.max(0, Math.min(60, Number(bcfg.dividerAngleDeg) || 0)) * Math.PI / 180;
            const baseHalf = Math.min(backHalf * 0.6, Math.tan(divAngle) * Math.max(0.2, depth - 0.1));
            const apexN = depth - 0.1;
            const P3 = (tt, nn, yy) => framePoint(frame, tt, nn, yy);
            const len = Math.hypot(baseHalf, apexN + 0.02) || 1;
            for (const side of [-1, 1]) {
              const nt = side > 0 ? (apexN + 0.02) / len : -(apexN + 0.02) / len;
              const nn = baseHalf / len;
              const nx = frame.ux * nt + frame.nx * nn;
              const nz = frame.uz * nt + frame.nz * nn;
              const tb = tCenter + side * baseHalf;
              buffer.addQuad(accent,
                P3(tb, -0.02, yStart), P3(tCenter, apexN, yStart),
                P3(tCenter, apexN, yEnd), P3(tb, -0.02, yEnd),
                nx, 0, nz);
            }
          }
        }
        // Для специального шаблона обработаны все байки группы — далее к входам.
      } else for (const bay of edgePlan.balconyBays) {
        const t = (bay + 0.5) * edge.bayWidth;
        const width = Math.max(0.85, Math.min(edge.bayWidth * (bcfg.widthRatio ?? 0.68), 2.2));
        const accent = pickAccent(bcfg, feature.id, edge.index, bay);
        if (bcfg.kind === 'loggia') {
          const depth = bcfg.depth ?? 0.55;
          const slabT = bcfg.slabThickness ?? 0.16;
          const yStart = baseElevation + floorHeight;
          const yEnd = residentialTop;
          const wFrame = template.windows || {};
          const glassN = depth - 0.035;
          // Остеклённый лоджийный столбец: стекло + рама.
          flatQuad(buffer, 'glass', frame, t - width * 0.46, t + width * 0.46,
            yStart + 0.05, yEnd - 0.05, glassN, edge.nx, 0, edge.nz);
          const fw = wFrame.frameThickness ?? 0.07;
          flatQuad(buffer, 'frameSolid', frame, t - width * 0.5, t - width * 0.5 + fw,
            yStart, yEnd, glassN + 0.01, edge.nx, 0, edge.nz);
          flatQuad(buffer, 'frameSolid', frame, t + width * 0.5 - fw, t + width * 0.5,
            yStart, yEnd, glassN + 0.01, edge.nx, 0, edge.nz);
          for (let f = 1; f <= floors; f++) {
            const yy = baseElevation + f * floorHeight;
            flatQuad(buffer, 'frameSolid', frame, t - width * 0.5, t + width * 0.5,
              yy - fw / 2, yy + fw / 2, glassN + 0.01, edge.nx, 0, edge.nz);
            if (f < floors) {
              const yF = baseElevation + f * floorHeight;
              slab(buffer, 'concreteLight', frame, {
                t, n: depth / 2, y: yF + slabT / 2 - 0.02,
                width, depth, thickness: slabT,
              });
            }
          }
          for (const side of [-1, 1]) {
            buffer.addBoxLocal('accentLight', frame, {
              t: t + side * (width / 2 + 0.04),
              n: depth / 2,
              y: (yStart + yEnd) / 2,
            }, { t: 0.08, n: depth, y: Math.max(0.5, yEnd - yStart) });
          }
        } else {
          const depth = bcfg.depth ?? 1.2;
          const slabT = bcfg.slabThickness ?? 0.15;
          const railH = bcfg.railHeight ?? 1.0;
          for (let f = 1; f < floors; f++) {
            const yF = baseElevation + f * floorHeight;
            slab(buffer, 'concreteLight', frame, {
              t, n: depth / 2, y: yF + slabT / 2 - 0.02,
              width, depth, thickness: slabT,
            });
            if ((bcfg.railStyle || 'bars') === 'bars') {
              railBars(buffer, bcfg.railMaterial || 'metalDark', frame, {
                t, n: depth - 0.03, yBottom: yF + slabT,
                width: width * 0.92, height: railH,
                depth: Math.max(0.2, depth - 0.06),
                frontBars: bcfg.frontBars ?? 6,
                sideBars: bcfg.sideBars ?? 2,
                barSize: bcfg.railThickness ?? 0.05,
              });
            } else {
              const panelH = Math.max(0.4, railH - 0.08);
              screenPanel(buffer, accent, frame, {
                t, n: depth - 0.045, yBottom: yF + slabT + 0.04,
                width: width * 0.9, height: panelH, thickness: 0.06,
              });
              buffer.addBoxLocal('metalDark', frame, {
                t, n: depth - 0.03, y: yF + slabT + railH,
              }, { t: width * 0.94, n: 0.06, y: 0.06 });
              for (const side of [-1, 1]) {
                buffer.addBoxLocal('metalDark', frame, {
                  t: t + side * width * 0.46, n: depth - 0.03,
                  y: yF + slabT + railH / 2,
                }, { t: 0.055, n: 0.055, y: railH });
              }
            }
          }
        }
      }
    }

    // Входные группы: дверной проём уже вырезан в стене (facadeModules),
    // здесь только козырёк и ступени.
    const ecfg = template.entrances;
    if (ecfg) {
      for (const bay of edgePlan.entranceBays) {
        const t = (bay + 0.5) * edge.bayWidth;
        const width = Math.max(1.2, Math.min(edge.bayWidth * (ecfg.widthBays ?? 0.7), 2.2));
        const portalH = ecfg.height ?? 2.45;
        const portalD = ecfg.depth ?? 0.35;
        const canD = ecfg.canopyDepth ?? 1.0;
        const canH = ecfg.canopyHeight ?? 0.18;
        canopy(buffer, 'concreteLight', frame, {
          t, n: (portalD + canD) / 2, y: baseElevation + portalH + canH / 2,
          width: width + 0.5, depth: portalD + canD, thickness: canH,
        });
        if (ecfg.sideWalls) {
          // Боковые стенки входного портала (как у 111-90/ОКПС-90).
          const swT = ecfg.sideWallThickness ?? 0.28;
          const swD = portalD + canD;
          const swH = portalH - 0.04;
          for (const side of [-1, 1]) {
            buffer.addBoxLocal('concreteLight', frame, {
              t: t + side * (width / 2 + swT / 2 + 0.08),
              n: swD / 2,
              y: baseElevation + swH / 2,
            }, { t: swT, n: swD, y: swH });
          }
        }
        if ((ecfg.steps ?? 3) > 0) {
          steps(buffer, 'concreteLight', frame, {
            t, nStart: portalD, yBase: baseElevation, width: width + 0.6,
            steps: ecfg.steps, rise: 0.12, run: 0.32,
          });
        }
      }
    }
  }
}

// --- Окна, рамы, стекло, двери ---

function addFrameRect(buffer, frame, edge, t0, t1, y0, y1, ft, n, material) {
  const bar = (ta, tb, ya, yb) => flatQuad(
    buffer, material, frame, ta, tb, ya, yb, n, edge.nx, 0, edge.nz
  );
  bar(t0, t0 + ft, y0, y1);
  bar(t1 - ft, t1, y0, y1);
  bar(t0 + ft, t1 - ft, y0, y0 + ft);
  bar(t0 + ft, t1 - ft, y1 - ft, y1);
}

export function frameCellFor(type, wcfg) {
  if (type === 'balconyDoor') return 3;
  if (type === 'shopWindow') return 1;
  if (type === 'stairWindow') {
    const sc = wcfg.stairWindow || {};
    const cols = Math.max(1, Number(sc.cols) || 1);
    const rows = Math.max(1, Number(sc.rows) || 2);
    if (cols === 1 && rows === 1) return 6;
    if (cols === 1 && rows === 2) return 5;
    if (cols === 2 && rows === 1) return 5;
    if (cols === 2 && rows === 2) return 0;
    if (cols === 3 && rows === 1) return 1;
    if (cols === 3 && rows === 2) return 2;
    return 5;
  }
  const cols = Math.max(1, Number(wcfg.cols) || 2);
  const rows = Math.max(1, Number(wcfg.rows) || 2);
  if (cols === 2 && rows === 1) return 4;
  if (cols === 3 && rows === 1) return 1;
  if (cols === 3 && rows === 2) return 2;
  if (cols === 2 && rows === 2) return 0;
  return cols >= 3 ? 2 : 0;
}

function frameCellUV(cell) {
  const pad = 0.003;
  const col = cell % FRAME_ATLAS_COLS;
  const row = Math.floor(cell / FRAME_ATLAS_COLS);
  const u0 = col / FRAME_ATLAS_COLS + pad;
  const v0 = row / FRAME_ATLAS_ROWS + pad;
  const u1 = (col + 1) / FRAME_ATLAS_COLS - pad;
  const v1 = (row + 1) / FRAME_ATLAS_ROWS - pad;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}

function glowCellUV(cell) {
  const u0 = cell.col / WINDOW_GLOW_ATLAS_COLS;
  const v0 = cell.row / WINDOW_GLOW_ATLAS_ROWS;
  const u1 = u0 + 1 / WINDOW_GLOW_ATLAS_COLS;
  const v1 = v0 + 1 / WINDOW_GLOW_ATLAS_ROWS;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}

/**
 * Ячейка палитры для окна квартиры: веса 55/25/12/8 (2700K/4000K/6000K/ТВ)
 * и один из 4 уровней яркости 0.5–1.4.
 */
function apartmentGlowCell(prep, mod) {
  const id = prep.feature?.id || '';
  const palette = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 131);
  let col;
  if (palette < 0.55) col = 0;
  else if (palette < 0.80) col = 1;
  else if (palette < 0.92) col = 2;
  else col = 3;
  const bridge = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 241);
  const row = Math.min(3, Math.floor(bridge * 4));
  return { col, row };
}

/** Подъездное окно/фрамуга: колонка 4 (тусклый желтовато-зелёный), 85% включения. */
function stairGlowCell(prep, mod) {
  const id = prep.feature?.id || '';
  const t = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 331);
  return { col: 4, row: t < 0.5 ? 1 : 2 };
}

/**
 * План светящихся окон дома.
 * Квартиры группируются по 2–3 окна со сдвигом по этажам:
 * aptSize = 2 + (floor % 2); aptId = floor((bay + floor % 3) / aptSize).
 * Шанс квартиры = aptHash*0.75 + roomHash*0.25; доля lit по дому случайна
 * в диапазоне 30–50%. Входные фрамуги считаются отдельно (~85%, тусклый свет).
 * Возвращает Map ключ модуля -> { col, row } ячейки атласа.
 */
export function buildWindowGlowPlan(prep, plan) {
  const id = prep.feature?.id || '';
  const cands = [];
  for (const edgePlan of plan.edges) {
    for (const mod of edgePlan.modules) {
      if (mod.type === 'blank') continue;
      if (mod.openingT1 - mod.openingT0 < 0.1 || mod.y1 - mod.y0 < 0.1) continue;
      cands.push(mod);
    }
  }
  const result = new Map();
  if (!cands.length) return result;
  const modKey = (m) => `${m.edgeIndex}|${m.bay}|${m.floor}`;

  const entrances = cands.filter((m) => m.type === 'entranceDoor');
  const apartments = cands.filter((m) => m.type !== 'entranceDoor');

  for (const mod of entrances) {
    const h = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 311);
    if (h < 0.85) result.set(modKey(mod), stairGlowCell(prep, mod));
  }

  const total = apartments.length;
  if (!total) return result;
  const fraction = 0.30 + seriesHash01(id, 0, 0, 777) * 0.20;
  const rawTarget = Math.round(total * fraction);
  const minLit = Math.ceil(total * 0.30);
  const maxAllowed = Math.min(total, Math.max(minLit, Math.floor(total * 0.50)));
  const target = Math.max(minLit, Math.min(maxAllowed, rawTarget));

  const scored = apartments
    .map((mod) => {
      const aptSize = 2 + (mod.floor % 2);
      const aptId = Math.floor((mod.bay + (mod.floor % 3)) / aptSize);
      const aptHash = seriesHash01(id, mod.edgeIndex, aptId + 17, mod.floor + 53);
      const roomHash = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 91);
      return { mod, score: aptHash * 0.75 + roomHash * 0.25 };
    })
    .sort((a, b) => (a.score - b.score) || modKey(a.mod).localeCompare(modKey(b.mod)));

  for (let i = 0; i < target && i < scored.length; i++) {
    const mod = scored[i].mod;
    result.set(modKey(mod), apartmentGlowCell(prep, mod));
  }
  return result;
}

function windowGlowMeta(prep, mod) {
  const id = prep.feature?.id || '';
  const phase = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 401);
  const period = 24 + seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 409) * 52;
  const duty = 0.78 + seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 419) * 0.17;
  const seed = seriesHash01(id, mod.edgeIndex, mod.bay, mod.floor + 431);
  return [phase, period, duty, seed];
}

function addWindowGlow(buffer, frame, edge, t0, t1, y0, y1, n, cell, meta) {
  if (t1 - t0 < 0.08 || y1 - y0 < 0.08) return;
  const P = (tt, yy) => framePoint(frame, tt, n, yy);
  buffer.addQuad(
    'windowGlow',
    P(t0, y0), P(t1, y0), P(t1, y1), P(t0, y1),
    edge.nx, 0, edge.nz, glowCellUV(cell), meta
  );
}

function addOpenings(buffer, prep, mode, plan) {
  const template = prep.template || {};
  const wcfg = template.windows || {};
  const frameMat = wcfg.frameMaterial || 'frameSolid';
  const ft = wcfg.frameThickness ?? 0.07;
  const mt = wcfg.mullionThickness ?? 0.045;
  const glassInset = wcfg.glassInset ?? 0.12;
  const frameN = -Math.min(0.06, glassInset * 0.45);
  const glowPlan = buildWindowGlowPlan(prep, plan);
  const glowKey = (mod) => `${mod.edgeIndex}|${mod.bay}|${mod.floor}`;

  for (const edgePlan of plan.edges) {
    const edge = edgePlan.edge;
    if (!edgePlan.modules.length) continue;
    const frame = facadeFrame(edge);
    const frameCfg = { frameThickness: ft };
    for (const mod of edgePlan.modules) {
      if (mod.type === 'blank') continue;
      const t0 = mod.openingT0, t1 = mod.openingT1;
      const y0 = mod.y0, y1 = mod.y1;
      if (t1 - t0 < 0.1 || y1 - y0 < 0.1) continue;
      const width = t1 - t0, height = y1 - y0;

      if (mod.type === 'entranceDoor') {
        // Тёмное дверное полотно + рама.
        flatQuad(buffer, 'doorDark', frame, t0 + 0.02, t1 - 0.02, y0 + 0.02, y1 - 0.02,
          frameN - 0.02, edge.nx, 0, edge.nz);
        addFrameRect(buffer, frame, edge, t0, t1, y0, y1, ft, frameN, frameMat);
        // Небольшая остеклённая фрамуга сверху.
        const transomY = y1 - Math.min(0.55, height * 0.22);
        flatQuad(buffer, frameMat, frame, t0 + ft, t1 - ft, transomY - mt / 2, transomY + mt / 2,
          frameN, edge.nx, 0, edge.nz);
        flatQuad(buffer, 'glass', frame, t0 + ft, t1 - ft, transomY + mt / 2, y1 - ft,
          -glassInset, edge.nx, 0, edge.nz);
        const glowCell = glowPlan.get(glowKey(mod));
        if (glowCell !== undefined) {
          addWindowGlow(
            buffer, frame, edge,
            t0 + ft, t1 - ft, transomY + mt / 2, y1 - ft,
            -glassInset + 0.004, glowCell, windowGlowMeta(prep, mod)
          );
        }
        continue;
      }

      // Рама/переплёты — один квад с генеративного alpha-атласа (1 ячейка на стиль).
      const cell = frameCellFor(mod.type, wcfg);
      const uv = frameCellUV(cell);
      const PFR = (tt, yy) => framePoint(frame, tt, frameN, yy);
      buffer.addQuad('windowFrame',
        PFR(t0, y0), PFR(t1, y0), PFR(t1, y1), PFR(t0, y1),
        edge.nx, 0, edge.nz, uv);

      if (mod.type === 'balconyDoor') {
        // Нижняя часть дверного полотна — тёмная панель.
        const split = t0 + width * 0.36;
        const kickH = Math.min(0.45, height * 0.2);
        flatQuad(buffer, 'doorDark', frame, t0 + 0.04, split - 0.02,
          y0 + 0.04, y0 + 0.04 + kickH, frameN - 0.015, edge.nx, 0, edge.nz);
      }
      // Полупрозрачное стекло.
      flatQuad(buffer, 'glass', frame, t0 + 0.01, t1 - 0.01, y0 + 0.01, y1 - 0.01,
        -glassInset, edge.nx, 0, edge.nz);
      const glowCell = glowPlan.get(glowKey(mod));
      if (glowCell !== undefined) {
        addWindowGlow(
          buffer, frame, edge,
          t0 + 0.01, t1 - 0.01, y0 + 0.01, y1 - 0.01,
          -glassInset + 0.004, glowCell, windowGlowMeta(prep, mod)
        );
      }
    }
  }
}

// --- Технический этаж под кровлей ---

function addTechnicalFloorDetails(buffer, prep, plan) {
  const { template, floors, floorHeight, height, baseElevation, technicalHeight } = prep;
  const tcfg = prep.technicalFloor || template?.technicalFloor;
  if (!tcfg || tcfg.enabled === false || !(technicalHeight > 0.5)) return;
  if (!plan?.edges?.length) return;

  const topY = baseElevation + height;
  const residentialTop = baseElevation + floors * floorHeight;
  const techBottom = Math.max(residentialTop, topY - technicalHeight);
  const techTop = topY;
  if (techTop - techBottom < 0.5) return;

  const ventMaterial = tcfg.ventMaterial || 'concreteDark';
  const slatMaterial = tcfg.slatMaterial || 'metalDark';
  const protrude = Number.isFinite(tcfg.protrude) ? tcfg.protrude : 0.045;
  const corniceH = Number(template?.cornice?.height) || 0;
  const ventTopLimit = techTop - Math.max(0.06, corniceH + 0.05);
  const ventBottomLimit = techBottom + Math.max(0.1, (techTop - techBottom) * 0.1);
  const availH = Math.max(0.25, ventTopLimit - ventBottomLimit);
  const vh = Math.min(
    availH * 0.9,
    Math.max(0.42, (techTop - techBottom) * (tcfg.ventHeightRatio ?? 0.55))
  );
  const vy0 = ventBottomLimit + (availH - vh) / 2;
  const vy1 = vy0 + vh;
  const spacing = Math.max(1, Math.round(Number(tcfg.ventSpacingBays) || 3));
  const widthRatio = Number(tcfg.ventWidthRatio) > 0 ? Number(tcfg.ventWidthRatio) : 0.24;

  for (const edgePlan of plan.edges) {
    const edge = edgePlan?.edge;
    if (!edge || edge.length < 0.4) continue;
    const frame = facadeFrame(edge);
    // Техэтаж остаётся частью основной стены с её текстурой/цветом:
    // поверх стены добавляем только вентрешётки и небольшие козырьки.
    const bays = Math.max(0, Number(edgePlan.bays) || 0);
    const bayW = bays > 0 && edgePlan.bayWidth > 0 ? edgePlan.bayWidth : edge.length / Math.max(1, bays);
    const ventSpecs = [];
    if (bays > 0) {
      for (let b = 0; b < bays; b += spacing) {
        ventSpecs.push({
          t: (b + 0.5) * bayW,
          vw: Math.max(0.32, Math.min(1.1, bayW * widthRatio)),
        });
      }
    } else if (edge.length >= 1.0) {
      ventSpecs.push({ t: edge.length / 2, vw: Math.min(0.9, edge.length * 0.45) });
    }

    for (const { t, vw } of ventSpecs) {
      const t0 = Math.max(0.12, t - vw / 2);
      const t1 = Math.min(edge.length - 0.12, t + vw / 2);
      if (t1 - t0 < 0.24) continue;
      const n = 0.012;
      const P = (tt, yy) => framePoint(frame, tt, n, yy);
      buffer.addQuad(ventMaterial, P(t0, vy0), P(t1, vy0), P(t1, vy1), P(t0, vy1), edge.nx, 0, edge.nz);
      // Жалюзи вентиляционного проёма.
      for (let s = 0; s < 2; s++) {
        const yy = vy0 + vh * ((s + 0.5) / 2);
        const sh = Math.max(0.035, vh * 0.05);
        const nn = n + 0.007;
        const PS = (tt, y2) => framePoint(frame, tt, nn, y2);
        buffer.addQuad(
          slatMaterial,
          PS(t0, yy - sh / 2), PS(t1, yy - sh / 2), PS(t1, yy + sh / 2), PS(t0, yy + sh / 2),
          edge.nx, 0, edge.nz
        );
      }
      // Козырёк над проёмом.
      const nnC = Math.max(0.03, protrude);
      const canopyY = Math.min(techTop - 0.08, vy1 + 0.04);
      const PC = (tt, yy) => framePoint(frame, tt, nnC, yy);
      buffer.addQuad(
        slatMaterial,
        PC(t0 - 0.04, canopyY), PC(t1 + 0.04, canopyY),
        PC(t1 + 0.04, canopyY + 0.05), PC(t0 - 0.04, canopyY + 0.05),
        edge.nx, 0, edge.nz
      );
    }
  }
}

// --- Минимальные интерьеры ---

function buildSlabTriangles(pointsXZ, holesXZ) {
  const flat = [];
  for (const p of pointsXZ) flat.push(p.x, p.z);
  const holeIdx = [];
  for (const h of holesXZ) {
    holeIdx.push(flat.length / 2);
    for (const p of h) flat.push(p.x, p.z);
  }
  const tris = earcut(flat, holeIdx, 2);
  const out = [];
  for (let i = 0; i < tris.length; i += 3) {
    const pts = [tris[i], tris[i + 1], tris[i + 2]].map((k) => ({
      x: flat[k * 2], y: 0, z: flat[k * 2 + 1],
    }));
    out.push(pts);
  }
  return out;
}

function pointInRing2D(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z;
    const xj = ring[j].x, zj = ring[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isInsideFootprint2D(x, z, outer, holes) {
  if (!pointInRing2D(x, z, outer)) return false;
  for (const hole of holes) {
    if (pointInRing2D(x, z, hole)) return false;
  }
  return true;
}

/** Отрезки линии (t=const или n=const) внутри контура с дырками, в локальном фрейме. */
function clipPartitionLine(fixed, axis, outerLocal, holesLocal) {
  const rings = [outerLocal, ...holesLocal];
  const values = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const p1 = ring[j], p2 = ring[i];
      const a = axis === 't' ? p1.x : p1.z;
      const b = axis === 't' ? p2.x : p2.z;
      if ((a <= fixed && b > fixed) || (b <= fixed && a > fixed)) {
        const va = axis === 't' ? p1.z : p1.x;
        const vb = axis === 't' ? p2.z : p2.x;
        const s = (fixed - a) / (b - a);
        values.push(va + s * (vb - va));
      }
    }
  }
  values.sort((a, b) => a - b);
  const segments = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    const v0 = values[i], v1 = values[i + 1];
    if (v1 - v0 < 0.35) continue;
    const mid = (v0 + v1) / 2;
    const tx = axis === 't' ? fixed : mid;
    const nz = axis === 't' ? mid : fixed;
    if (!isInsideFootprint2D(tx, nz, outerLocal, holesLocal)) continue;
    segments.push([v0, v1]);
  }
  return segments;
}

function addClippedPartitionWalls(buffer, bf, feature, template, floors, floorHeight, baseElevation, wallT, icfg, W, D) {
  const toXZ = (pts) => (pts || []).map((p) => ({
    x: Number(p.x), z: Number.isFinite(Number(p.z)) ? Number(p.z) : Number(p.y),
  }));
  const outerWorld = toXZ(feature.footprint);
  const holesWorld = (feature.holes || []).map(toXZ).filter((h) => h.length >= 3);
  if (outerWorld.length < 3) return;

  // Локальные координаты (x = t вдоль главной оси, z = n поперёк) — в них
  // линии перегородок обрезаются по контуру и дворам.
  const toLocal = (ring) => ring.map((p) => {
    const dx = p.x - bf.a.x;
    const dz = p.z - bf.a.z;
    return {
      x: dx * bf.ux + dz * bf.uz,
      z: dx * bf.nx + dz * bf.nz,
    };
  });
  const outerLocal = toLocal(outerWorld);
  const holesLocal = holesWorld.map(toLocal);
  const BP = (t, n, y) => framePoint(bf, t, n, y);

  const slabT = icfg.slabThickness ?? 0.18;
  const corridorW = Math.min(Math.max(1.2, icfg.corridorWidth ?? 1.8), Math.max(1.2, D - 1.6));
  const sectionBays = Math.max(1, Number(icfg.sectionBays) || 2);
  const bayW = Number(template.bayWidthMeters) || 3;
  const spacing = Math.max(2.4, bayW * sectionBays);
  const halfW = Math.max(1, W / 2 - wallT * 0.5);

  for (let f = 0; f < floors; f++) {
    const y0 = baseElevation + f * floorHeight + 0.03;
    const y1 = baseElevation + (f + 1) * floorHeight - slabT - 0.02;
    if (y1 - y0 < 0.3) continue;

    // Продольные стены коридора (обрезка по контуру и дворам).
    for (const side of [-1, 1]) {
      const n = side * corridorW / 2;
      const nx = bf.nx * side, nz = bf.nz * side;
      for (const [t0, t1] of clipPartitionLine(n, 'n', outerLocal, holesLocal)) {
        buffer.addQuad('interiorWall',
          BP(t0, n, y0), BP(t1, n, y0), BP(t1, n, y1), BP(t0, n, y1),
          nx, 0, nz);
      }
    }
    // Поперечные перегородки с шагом по секциям, обрезанные по футпринту.
    for (let t = -halfW + spacing; t < halfW - 0.4; t += spacing) {
      const nx = t >= 0 ? bf.ux : -bf.ux;
      const nz = t >= 0 ? bf.uz : -bf.uz;
      for (const [n0, n1] of clipPartitionLine(t, 't', outerLocal, holesLocal)) {
        buffer.addQuad('interiorWall',
          BP(t, n0, y0), BP(t, n1, y0), BP(t, n1, y1), BP(t, n0, y1),
          nx, 0, nz);
      }
    }
  }
}

function addInteriors(buffer, prep, mode, plan) {
  if (mode !== 'full' || !prep.template) return;
  const { feature, template, layout, floors, floorHeight, height, baseElevation } = prep;
  const wcfg = template.windows || {};
  const icfg = template.interiors || {};
  const wallT = wcfg.wallThickness ?? 0.32;
  const slabT = icfg.slabThickness ?? 0.18;
  const baseY = baseElevation;
  const topY = baseElevation + height;

  // Наружные стены делаются двусторонними (материал series wall), поэтому
  // отдельные внутренние грани/откосы не нужны — помещения замкнуты стенами,
  // перекрытиями, перегородками и шахтами.

  // Перекрытия/потолки по футпринту (с дырками).
  const toXZ = (pts) => (pts || []).map((p) => ({
    x: Number(p.x), z: Number.isFinite(Number(p.z)) ? Number(p.z) : Number(p.y),
  }));
  const outer = toXZ(feature.footprint);
  const holes = (feature.holes || []).map(toXZ).filter((h) => h.length >= 3);
  const slabTris = outer.length >= 3 ? buildSlabTriangles(outer, holes) : [];
  for (let f = 0; f <= floors; f++) {
    const isRoofSlab = f === floors;
    const levelY = isRoofSlab ? topY : baseY + f * floorHeight;
    for (const tri of slabTris) {
      const top = tri.map((p) => ({ x: p.x, y: levelY, z: p.z }));
      const bot = tri.map((p) => ({ x: p.x, y: levelY - slabT, z: p.z }));
      // У верхнего (чердачного) перекрытия не рисуем верхнюю грань на topY:
      // она совпадает с плоскостью кровли и даёт z-fighting/мерцание крыш.
      if (!isRoofSlab) {
        buffer.addTriangle('interiorFloor', top[0], top[1], top[2], 0, 1, 0);
      }
      buffer.addTriangle('interiorFloor', bot[0], bot[1], bot[2], 0, -1, 0);
    }
  }
  // Перекрытие между верхним жилым и техническим этажом.
  const technicalHeight = Number(prep.technicalHeight) || 0;
  if (technicalHeight > 0.5) {
    const techY = baseY + floors * floorHeight;
    for (const tri of slabTris) {
      const top = tri.map((p) => ({ x: p.x, y: techY, z: p.z }));
      const bot = tri.map((p) => ({ x: p.x, y: techY - slabT, z: p.z }));
      buffer.addTriangle('interiorFloor', top[0], top[1], top[2], 0, 1, 0);
      buffer.addTriangle('interiorFloor', bot[0], bot[1], bot[2], 0, -1, 0);
    }
  }

  if (!layout?.frame) return;
  const fr = layout.frame;
  const bf = {
    a: { x: fr.cx, z: fr.cz },
    ux: fr.ax, uz: fr.az,
    nx: fr.az, nz: -fr.ax,
  };
  const W = fr.W, D = fr.D;
  if (W < 4 || D < 4) return;
  if (!plan.simple) {
    addClippedPartitionWalls(
      buffer, bf, feature, template, floors, floorHeight, baseElevation, wallT, icfg, W, D
    );
    return;
  }
  const BP = (t, n, y) => framePoint(bf, t, n, y);
  const halfW = Math.max(1, W / 2 - wallT * 0.5);
  const halfD = Math.max(1, D / 2 - wallT * 0.5);

  // Перегородки: продольные стены коридора + поперечные по секциям.
  const corridorW = Math.min(Math.max(1.2, icfg.corridorWidth ?? 1.8), Math.max(1.2, D - 1.6));
  const sectionBays = Math.max(1, Number(icfg.sectionBays) || 2);
  const bayW = Number(template.bayWidthMeters) || 3;
  const spacing = bayW * sectionBays;
  for (let f = 0; f < floors; f++) {
    const y0 = baseY + f * floorHeight + 0.03;
    const y1 = baseY + (f + 1) * floorHeight - slabT - 0.02;
    if (y1 - y0 < 0.3) continue;
    // Продольные стены коридора.
    for (const side of [-1, 1]) {
      const n = side * corridorW / 2;
      const nx = bf.nx * side, nz = bf.nz * side;
      buffer.addQuad('interiorWall',
        BP(-halfW + 0.25, n, y0), BP(halfW - 0.25, n, y0),
        BP(halfW - 0.25, n, y1), BP(-halfW + 0.25, n, y1),
        nx, 0, nz);
    }
    // Поперечные перегородки.
    for (let t = -halfW + spacing; t < halfW - 0.4; t += spacing) {
      const nx = t >= 0 ? bf.ux : -bf.ux;
      const nz = t >= 0 ? bf.uz : -bf.uz;
      buffer.addQuad('interiorWall',
        BP(t, -halfD, y0), BP(t, halfD, y0),
        BP(t, halfD, y1), BP(t, -halfD, y1),
        nx, 0, nz);
    }
  }

  // Лестничные клетки (при входных байках) и лифтовые шахты (9+ эт.).
  const wallT2 = wallT + 0.12;
  const needLift = Boolean(icfg.liftShaft) && floors >= 7;
  for (const edgePlan of plan.edges) {
    if (!edgePlan.entranceBays?.size) continue;
    const edge = edgePlan.edge;
    const ef = facadeFrame(edge);
    const EP = (t, n, y) => framePoint(ef, t, n, y);
    for (const bay of edgePlan.entranceBays) {
      const tCenter = (bay + 0.5) * edgePlan.bayWidth;
      const coreW = Math.min(2.6, edgePlan.bayWidth * 0.85);
      const coreD = Math.min(3.2, Math.max(1.8, D * 0.32));
      const nFront = -wallT2;
      const nBack = nFront - coreD;
      const t0 = tCenter - coreW / 2, t1 = tCenter + coreW / 2;
      let y0 = baseY + slabT;
      const y1 = topY - slabT;
      if (y1 - y0 < 1) continue;
      // Стены шахты (4 плоскости).
      buffer.addQuad('interiorWall', EP(t0, nBack, y0), EP(t1, nBack, y0), EP(t1, nBack, y1), EP(t0, nBack, y1),
        ef.nx, 0, ef.nz);
      for (const ts of [t0, t1]) {
        const nx = ts === t0 ? -ef.ux : ef.ux;
        const nz = ts === t0 ? -ef.uz : ef.uz;
        buffer.addQuad('interiorWall', EP(ts, nFront, y0), EP(ts, nBack, y0), EP(ts, nBack, y1), EP(ts, nFront, y1),
          nx, 0, nz);
      }
      // Простые лестничные марши (наклонные плоскости) между этажами.
      const nMid = (nFront + nBack) / 2;
      for (let f = 0; f < floors - 1; f++) {
        const ya = baseY + f * floorHeight + 0.18;
        const yb = baseY + (f + 1) * floorHeight - 0.16;
        const dir = f % 2 === 0 ? 1 : -1;
        const ta = tCenter - dir * (coreW * 0.3);
        const tb = tCenter + dir * (coreW * 0.3);
        const halfStairW = Math.min(0.45, coreD * 0.22);
        for (const off of [-halfStairW, halfStairW]) {
          const nx = 0, ny = 0.8, nz = 0;
          buffer.addQuad('concreteLight',
            EP(ta, nMid + off, ya), EP(tb, nMid + off, yb),
            EP(tb, nMid + off + 0.04, yb), EP(ta, nMid + off + 0.04, ya),
            ef.nx, 0, ef.nz);
        }
      }
      if (needLift) {
        const liftT0 = t1 + 0.35;
        const liftT1 = liftT0 + 1.7;
        const liftN0 = nFront;
        const liftN1 = nBack + 0.5;
        if (liftT1 < edge.length - 0.3) {
          buffer.addBoxLocal('interiorWall', ef, {
            t: (liftT0 + liftT1) / 2,
            n: (liftN0 + liftN1) / 2,
            y: (y0 + y1) / 2,
          }, { t: liftT1 - liftT0, n: Math.abs(liftN1 - liftN0), y: y1 - y0 });
        }
      }
    }
  }
}

// --- Кровля ---

function addRoofDetails(buffer, prep, mode) {
  const { feature, layout, template, floors, height, baseElevation } = prep;
  if (mode === 'off' || !layout?.ring || !template) return;
  const rcfg = template.roof;
  if (!rcfg) return;
  const eaveY = baseElevation + height;
  const roofRecord = {
    id: feature.id,
    recognizedRoofMaterial: feature.recognizedRoofMaterial || null,
    type: feature.buildingType || feature.tags?.building || 'yes',
    area: Number(feature.area) || 0,
    floors,
    height,
  };
  const pitched = isPitchedRoofRecord(roofRecord, template);

  if (pitched) {
    const specs = computeHipRoofSpecsForRing(layout.ring, eaveY, {
      pitchRatio: template?.roof?.pitchRatio || 0.32,
    });
    if (!specs.length) return;
    if (!layout.eligible && !template.complexDetails) return;
    if (mode !== 'full') return;
    const countWanted = rcfg.chimneys
      ? Number(rcfg.chimneysCount) || 0
      : (rcfg.vents ? Number(rcfg.ventsCount) || 0 : 0);
    if (countWanted <= 0) return;
    const count = Math.min(16, Math.max(1, countWanted));
    const ridgeLen = (spec) => {
      if (spec.apex) return 0;
      return Math.hypot(spec.ridgeB.x - spec.ridgeA.x, spec.ridgeB.z - spec.ridgeA.z);
    };
    const totalRidge = specs.reduce((s, spec) => s + ridgeLen(spec), 0);
    for (const spec of specs) {
      const share = specs.length === 1
        ? 1 : (totalRidge > 0 ? ridgeLen(spec) / totalRidge : 1 / specs.length);
      const countHere = specs.length === 1 ? count : Math.max(2, Math.round(count * share));
      const topY = eaveY + spec.roofHeight;
      if (spec.apex) {
        const cx = spec.ridgeA.x, cz = spec.ridgeA.z;
        const half = Math.min(spec.L, spec.W) * 0.22;
        for (let i = 0; i < countHere; i++) {
          const f = countHere === 1 ? 0 : (i / (countHere - 1) - 0.5) * 2 * half;
          buffer.addBoxWorld('roofEquip', {
            x: cx + f, y: topY + 0.25, z: cz, w: 0.55, h: 1.4, d: 0.55,
          });
        }
      } else {
        const dx = spec.ridgeB.x - spec.ridgeA.x;
        const dz = spec.ridgeB.z - spec.ridgeA.z;
        const len = Math.hypot(dx, dz) || 1;
        for (let i = 0; i < countHere; i++) {
          const t = (i + 1) / (countHere + 1);
          buffer.addBoxOriented('roofEquip', {
            x: spec.ridgeA.x + dx * t,
            y: topY + 0.25,
            z: spec.ridgeA.z + dz * t,
          }, { t: 0.55, n: 0.55, y: 1.4 }, dx / len, dz / len);
        }
      }
    }
    return;
  }

  // Плоская кровля: парапет/ограждения/шахты только для простых прямоугольных контуров.
  if (!layout.eligible) return;

  const pHeight = rcfg.parapetHeight ?? 0.72;
  const pThick = rcfg.parapetThickness ?? 0.2;
  if (rcfg.parapet) {
    for (const edge of layout.edges) {
      const frame = facadeFrame(edge);
      buffer.addBand(rcfg.parapetMaterial || 'concreteLight', frame, edge.length, {
        n0: -pThick, n1: 0, y0: eaveY, y1: eaveY + pHeight,
        outer: true, inner: true, top: true, bottom: false,
      });
    }
  }
  if (mode !== 'full') return;

  if (rcfg.railing) {
    const railY = eaveY + pHeight + 0.45;
    for (const edge of layout.edges) {
      const frame = facadeFrame(edge);
      buffer.addBoxLocal('metalDark', frame, {
        t: edge.length / 2, n: -pThick / 2, y: railY,
      }, { t: edge.length * 0.98, n: 0.05, y: 0.05 });
    }
  }

  const fr = layout.frame;
  const roofFrame = {
    a: { x: fr.cx, z: fr.cz },
    ux: fr.ax, uz: fr.az,
    nx: fr.az, nz: -fr.ax,
  };
  const W = Math.max(2, fr.W), D = Math.max(2, fr.D);

  if (rcfg.vents && Number(rcfg.ventsCount) > 0) {
    const rows = Math.max(1, Math.min(2, Number(rcfg.ventsRows) || 1));
    const vs = rcfg.ventSize || null;
    const count = Math.min(Number(rcfg.ventsMax) > 0 ? Number(rcfg.ventsMax) : 4, Number(rcfg.ventsCount));
    const vt = Number(vs?.t) > 0 ? Number(vs.t) : 0.8;
    const vn = Number(vs?.n) > 0 ? Number(vs.n) : 0.8;
    const vh = Number(vs?.y) > 0 ? Number(vs.y) : 1.1;
    const perRow = Math.max(1, Math.ceil(count / rows));
    for (let r = 0; r < rows; r++) {
      const nOff = rows === 1
        ? Math.min(D * 0.25, D / 2 - 1.0)
        : (r === 0 ? -1 : 1) * Math.min(D * 0.24, D / 2 - 0.9);
      for (let i = 0; i < perRow; i++) {
        const idx = r * perRow + i;
        if (idx >= count) break;
        const t = rows === 1 && !vs
          ? (count === 1 ? 0 : (-0.35 + 0.7 * (i / (count - 1))) * W)
          : (perRow === 1 ? 0 : (-0.4 + 0.8 * (i / (perRow - 1))) * W);
        const baseY = eaveY + (rows === 1 && !vs ? 0.55 : vh / 2 + 0.02);
        buffer.addBoxLocal('roofEquip', roofFrame, {
          t, n: nOff, y: baseY,
        }, { t: vt, n: vn, y: vh });
        if (rcfg.ventLid) {
          // Крышка с небольшим выносом (люки 111-90).
          const top = rows === 1 && !vs ? eaveY + 0.55 + vh / 2 : eaveY + vh + 0.02;
          buffer.addBoxLocal('roofEquip', roofFrame, {
            t, n: nOff, y: top + 0.045,
          }, { t: vt + 0.16, n: vn + 0.16, y: 0.09 });
        }
      }
    }
  }
  if (rcfg.chimneys && Number(rcfg.chimneysCount) > 0) {
    const count = Math.min(4, Number(rcfg.chimneysCount));
    const nOff = -Math.min(D * 0.25, D / 2 - 1.0);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (-0.3 + 0.6 * (i / (count - 1))) * W;
      buffer.addBoxLocal('roofEquip', roofFrame, {
        t, n: nOff, y: eaveY + 0.7,
      }, { t: 0.6, n: 0.6, y: 1.4 });
    }
  }
  if (rcfg.liftRooms && Number(rcfg.liftRoomsCount) > 0) {
    const count = Math.min(3, Number(rcfg.liftRoomsCount));
    const w = Math.min(4.2, Math.max(2.4, W * 0.18));
    const d = Math.min(3.4, Math.max(2.0, D * 0.35));
    const h = 2.6;
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : ((-0.25 + 0.5 * (i / (count - 1))) * W);
      buffer.addBoxLocal('roofEquip', roofFrame, {
        t, n: 0, y: eaveY + h / 2,
      }, { t: w, n: d, y: h });
    }
  }
}

/**
 * Генерирует буфер деталей для одной подготовленной фичи.
 */
export function generateDetailsForPrep(prep, options = {}) {
  const mode = options.mode || 'full';
  const buffer = new DetailBuffer();
  if (mode === 'off' || !prep) return buffer;
  const plan = buildFacadePlan(prep);
  addFacadeDetails(buffer, prep, mode, plan);
  addOpenings(buffer, prep, mode, plan);
  addTechnicalFloorDetails(buffer, prep, plan);
  if (mode === 'full') addInteriors(buffer, prep, mode, plan);
  addRoofDetails(buffer, prep, mode);
  return buffer;
}

/**
 * Сливает детали набора preps в батчи по (groupKey, класс материала).
 */
export function buildSeriesDetailBatches(scene, preps, options = {}) {
  const mode = options.mode || 'full';
  if (mode === 'off') return [];
  const groupKeyFn = options.groupKey || (() => '');
  const groups = new Map();

  for (const prep of preps) {
    const buffer = generateDetailsForPrep(prep, { mode });
    for (const classKey of buffer.classKeys()) {
      if (options.onlyClass && classKey !== options.onlyClass) continue;
      const data = buffer.byClass.get(classKey);
      const triangles = data.indices.length / 3;
      if (triangles <= 0) continue;
      const groupKey = String(groupKeyFn(prep.feature));
      const key = `${groupKey}|${classKey}`;
      let group = groups.get(key);
      if (!group) {
        group = { groupKey, detailClass: classKey, entries: [] };
        groups.set(key, group);
      }
      group.entries.push({ featureId: prep.feature.id, data, triangles });
    }
  }

  const results = [];
  for (const group of groups.values()) {
    const merged = { positions: [], normals: [], uvs: [], windowMeta: [], indices: [] };
    const starts = new Uint32Array(group.entries.length);
    let acc = 0;
    for (let i = 0; i < group.entries.length; i++) {
      const entry = group.entries[i];
      starts[i] = acc;
      acc += entry.triangles;
      const base = merged.positions.length / 3;
      const src = entry.data;
      for (let k = 0; k < src.positions.length; k++) merged.positions.push(src.positions[k]);
      for (let k = 0; k < src.normals.length; k++) merged.normals.push(src.normals[k]);
      for (let k = 0; k < src.uvs.length; k++) merged.uvs.push(src.uvs[k]);
      if (src.windowMeta) {
        for (let k = 0; k < src.windowMeta.length; k++) merged.windowMeta.push(src.windowMeta[k]);
      }
      for (let k = 0; k < src.indices.length; k++) merged.indices.push(src.indices[k] + base);
    }
    const mesh = createDetailMesh(
      `series_detail_${group.groupKey || 'all'}_${group.detailClass}`,
      scene,
      merged,
      getDetailMaterial(scene, group.detailClass)
    );
    results.push({
      detailClass: group.detailClass,
      groupKey: group.groupKey,
      mesh,
      starts,
      featureIds: group.entries.map((e) => e.featureId),
    });
  }
  return results;
}

/**
 * Меши деталей для одного редактируемого здания (мировые или центрированные координаты).
 */
export function buildSeriesDetailMeshes(scene, prep, { mode = 'full', center = null } = {}) {
  const buffer = generateDetailsForPrep(prep, { mode });
  const out = [];
  for (const detailClass of buffer.classKeys()) {
    let data = buffer.byClass.get(detailClass);
    const triangles = data.indices.length / 3;
    if (triangles <= 0) continue;
    if (center) data = offsetData(data, -center.x, 0, -center.z);
    const mesh = createDetailMesh(
      `series_detail_${prep.feature.id}_${detailClass}`,
      scene,
      data,
      getDetailMaterial(scene, detailClass)
    );
    out.push({ detailClass, mesh, triangles });
  }
  return out;
}
