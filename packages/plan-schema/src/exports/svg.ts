/** Export SVG d'un niveau (impression, partage). Coordonnées en mètres, 1 unité = 1 m. */
import { levelExtent } from "../geometry";
import { EQUIPMENT_SHORT, PLAN_COLORS, isSafetyGreen } from "../style";
import type { Building, Level, PlanElement, Point } from "../types";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r = (n: number) => Math.round(n * 1000) / 1000;
const pts = (p: Point[]) => p.map(([x, y]) => `${r(x)},${r(y)}`).join(" ");

export type SvgExportOptions = {
  /** Taille d'un symbole ponctuel en mètres. */
  symbolSize?: number;
  /** Image de fond (data URL) à inclure sous le plan vectoriel. */
  backgroundHref?: string;
  backgroundOpacity?: number;
};

/** Taille de symbole par défaut, proportionnelle à l'étendue du niveau. */
export function defaultSymbolSize(level: Level): number {
  const ext = levelExtent(level);
  return Math.max(0.3, Math.min(ext.maxX - ext.minX, ext.maxY - ext.minY) / 40);
}

export function elementToSvg(el: PlanElement, symbol: number): string {
  const c = PLAN_COLORS;
  switch (el.kind) {
    case "wall":
      return `<polyline points="${pts(el.points)}" fill="none" stroke="${c.wall}" stroke-width="${r(el.thickness)}" stroke-linecap="square"/>`;
    case "room":
      return `<polygon points="${pts(el.polygon)}" fill="${c.room}" fill-opacity="0.35" stroke="none"/>`;
    case "stair":
    case "elevator":
      return `<polygon points="${pts(el.polygon)}" fill="${c[el.kind]}" fill-opacity="0.25" stroke="${c[el.kind]}" stroke-width="${r(symbol / 10)}"/>`;
    case "evacuationRoute": {
      const dash = el.alternate ? ` stroke-dasharray="${r(symbol / 2)}"` : "";
      if (el.polygon)
        return `<polygon points="${pts(el.polygon)}" fill="${c.evacuationRoute}" fill-opacity="0.45"${dash}/>`;
      return `<polyline points="${pts(el.path ?? [])}" fill="none" stroke="${c.evacuationRoute}" stroke-width="${r(symbol / 4)}"${dash}/>`;
    }
    case "door": {
      const [x, y] = el.position;
      const dx = (Math.cos(el.angle) * el.width) / 2;
      const dy = (Math.sin(el.angle) * el.width) / 2;
      return `<line x1="${r(x - dx)}" y1="${r(y - dy)}" x2="${r(x + dx)}" y2="${r(y + dy)}" stroke="${c.door}" stroke-width="${r(symbol / 5)}"/>`;
    }
    case "emergencyExit": {
      const [x, y] = el.position;
      const s = symbol;
      const deg = r((el.angle * 180) / Math.PI);
      return `<g transform="translate(${r(x)} ${r(y)})"><rect x="${r(-s / 2)}" y="${r(-s / 2)}" width="${r(s)}" height="${r(s)}" fill="${c.emergencyExit}"/><path d="M${r(-s / 4)} 0 L${r(s / 4)} 0 M${r(s / 8)} ${r(-s / 8)} L${r(s / 4)} 0 L${r(s / 8)} ${r(s / 8)}" stroke="#fff" stroke-width="${r(s / 10)}" fill="none" transform="rotate(${deg})"/></g>`;
    }
    case "equipment": {
      const [x, y] = el.position;
      const s = symbol * 0.8;
      const fill = isSafetyGreen(el.equipmentType) ? c.emergencyExit : c.equipment;
      return `<g transform="translate(${r(x)} ${r(y)})"><rect x="${r(-s / 2)}" y="${r(-s / 2)}" width="${r(s)}" height="${r(s)}" fill="${fill}"/><text font-size="${r(s * 0.45)}" fill="#fff" text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${esc(EQUIPMENT_SHORT[el.equipmentType])}</text></g>`;
    }
    case "label": {
      const [x, y] = el.position;
      const h = el.height ?? symbol * 0.6;
      return `<text x="${r(x)}" y="${r(y)}" font-size="${r(h)}" fill="${c.label}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${esc(el.text)}</text>`;
    }
  }
}

/** Ordre de dessin : surfaces d'abord, symboles et textes ensuite. */
export const DRAW_ORDER: PlanElement["kind"][] = [
  "room",
  "evacuationRoute",
  "stair",
  "elevator",
  "wall",
  "door",
  "emergencyExit",
  "equipment",
  "label",
];

export function levelToSvg(building: Building, level: Level, opts: SvgExportOptions = {}): string {
  const ext = levelExtent(level);
  const w = ext.maxX - ext.minX;
  const h = ext.maxY - ext.minY;
  const symbol = opts.symbolSize ?? defaultSymbolSize(level);
  const body = DRAW_ORDER.flatMap((k) =>
    level.elements.filter((e) => e.kind === k).map((e) => elementToSvg(e, symbol)),
  ).join("\n    ");
  const bg = opts.backgroundHref
    ? `<image href="${esc(opts.backgroundHref)}" x="0" y="0" width="${r(w)}" height="${r(h)}" opacity="${opts.backgroundOpacity ?? 0.5}" preserveAspectRatio="none"/>`
    : "";
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r(ext.minX)} ${r(ext.minY)} ${r(w)} ${r(h)}" width="${r(w * 20)}" height="${r(h * 20)}">`,
    `  <title>${esc(building.name)} — ${esc(level.label)}</title>`,
    `  <desc>Échelle : ${level.scale.metersPerPixel.toFixed(4)} m/px (${level.scale.method}). Unités en mètres.</desc>`,
    `  <rect x="${r(ext.minX)}" y="${r(ext.minY)}" width="${r(w)}" height="${r(h)}" fill="#fff"/>`,
    `  ${bg}`,
    `  <g id="plan">`,
    `    ${body}`,
    `  </g>`,
    `</svg>`,
    ``,
  ].join("\n");
}
