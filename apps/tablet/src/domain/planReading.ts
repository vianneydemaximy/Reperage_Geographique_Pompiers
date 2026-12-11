/**
 * Lecture du plan par un modèle de vision en ligne (ADR 0029) : partie pure, sans réseau.
 *
 * Le modèle reçoit la photo réduite et renvoie, en pixels de l'image envoyée :
 * - le rectangle du dessin du bâtiment (sans titre, légende, consignes ni logos) ;
 * - les murs, en segments droits (façades et cloisons).
 * On les ramène dans l'image de travail, puis dans l'image redressée. Les portes restent
 * détectées localement : on ouvre les murs du modèle à leur emplacement.
 */
import type { Quad } from "@reperage/plan-engine";
import type { Point } from "@reperage/plan-schema";

/** Côté max de l'image envoyée : reste sous la limite de redimensionnement de l'API. */
export const READ_MAX_SIDE = 1568;

export type WallAnswer = { x1: number; y1: number; x2: number; y2: number; kind: string };

/** Réponse attendue du modèle, en pixels de l'image envoyée. */
export type PlanAnswer = {
  found: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  walls?: WallAnswer[];
};

export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    x0: { type: "integer" },
    y0: { type: "integer" },
    x1: { type: "integer" },
    y1: { type: "integer" },
    walls: {
      type: "array",
      items: {
        type: "object",
        properties: {
          x1: { type: "integer" },
          y1: { type: "integer" },
          x2: { type: "integer" },
          y2: { type: "integer" },
          kind: { type: "string", enum: ["exterieur", "cloison"] },
        },
        required: ["x1", "y1", "x2", "y2", "kind"],
        additionalProperties: false,
      },
    },
  },
  required: ["found", "x0", "y0", "x1", "y1", "walls"],
  additionalProperties: false,
} as const;

export const planPrompt = (width: number, height: number) =>
  [
    `Photo d'un plan d'évacuation incendie affiché dans un bâtiment (${width} × ${height} px).`,
    "Coordonnées en pixels de cette image, origine en haut à gauche.",
    "1. Zone : x0, y0 (coin haut gauche), x1, y1 (coin bas droit) du rectangle qui contient",
    "uniquement le dessin du bâtiment. Exclus le titre, la légende, les encadrés de consignes,",
    "les logos, l'adresse et le cadre du panneau. Si plusieurs niveaux sont dessinés côte à côte,",
    "prends le rectangle qui les contient tous. Si tu ne vois pas de plan, found = false et walls = [].",
    "2. Murs : trace TOUS les murs du bâtiment dessiné, en segments droits.",
    '- "exterieur" : façades et murs porteurs (souvent traits épais ou pointillés épais :',
    "un pointillé = UN seul segment continu).",
    '- "cloison" : murs fins entre pièces et le long des couloirs.',
    "- Laisse un trou à chaque porte ou passage.",
    "- Ignore tout le reste : texte, pictogrammes, flèches et zones vertes d'évacuation,",
    "mobilier, escaliers, légende, cadre de l'affiche.",
    "Sois précis au pixel : chaque segment doit être posé exactement sur le trait du mur.",
  ].join("\n");

/** Facteur de réduction de l'image de travail vers l'image envoyée (≤ 1). */
export const readScale = (width: number, height: number) =>
  Math.min(1, READ_MAX_SIDE / Math.max(width, height));

/**
 * Valide la zone et la convertit en quadrilatère dans l'image de travail.
 * `null` si la réponse est absente, hors de l'image ou invraisemblable
 * (moins de 4 % ou plus de 95 % de l'image).
 */
export function answerToDrawing(
  answer: PlanAnswer | null | undefined,
  sent: { width: number; height: number },
  scale: number,
): Quad | null {
  if (!answer?.found) return null;
  const { width, height } = sent;
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const x0 = clamp(Math.min(answer.x0, answer.x1), width);
  const x1 = clamp(Math.max(answer.x0, answer.x1), width);
  const y0 = clamp(Math.min(answer.y0, answer.y1), height);
  const y1 = clamp(Math.max(answer.y0, answer.y1), height);
  const share = ((x1 - x0) * (y1 - y0)) / (width * height);
  if (!(share >= 0.04 && share <= 0.95)) return null;
  const k = 1 / scale;
  return [
    [x0 * k, y0 * k],
    [x1 * k, y0 * k],
    [x1 * k, y1 * k],
    [x0 * k, y1 * k],
  ];
}

/** Mur lu par le modèle, en px de l'image de travail (puis redressée). */
export type ReadWall = { a: Point; b: Point; exterior: boolean };

/** Murs du modèle dans l'image de travail ; écarte les segments hors image ou trop courts. */
export function answerToWalls(
  answer: PlanAnswer | null | undefined,
  sent: { width: number; height: number },
  scale: number,
): ReadWall[] {
  if (!answer?.found || !answer.walls) return [];
  const inside = (x: number, y: number) =>
    x >= -2 && y >= -2 && x <= sent.width + 2 && y <= sent.height + 2;
  const minLength = Math.max(sent.width, sent.height) * 0.006;
  const k = 1 / scale;
  return answer.walls
    .filter(
      (w) =>
        inside(w.x1, w.y1) &&
        inside(w.x2, w.y2) &&
        Math.hypot(w.x2 - w.x1, w.y2 - w.y1) >= minLength,
    )
    .map((w) => ({
      a: [w.x1 * k, w.y1 * k] as Point,
      b: [w.x2 * k, w.y2 * k] as Point,
      exterior: w.kind === "exterieur",
    }));
}

/** Applique une homographie 3×3 (ligne par ligne) à un point. */
export function applyHomography(h: ArrayLike<number>, [x, y]: Point): Point {
  const d = h[6]! * x + h[7]! * y + h[8]!;
  return [(h[0]! * x + h[1]! * y + h[2]!) / d, (h[3]! * x + h[4]! * y + h[5]!) / d];
}

/** Porte détectée localement, en px : centre, largeur et orientation de la baie. */
export type DoorGapPx = { position: Point; width: number; angle: number };

/**
 * Ouvre les murs aux portes : le modèle ferme souvent les pièces, ce qui bloquerait
 * le recalage et les trajets. Une porte coupe un mur si elle est posée dessus
 * (distance ≤ `tolerance` px) et à peu près dans son axe (≤ 25°).
 */
export function cutWallsAtDoors(
  walls: ReadWall[],
  doors: DoorGapPx[],
  tolerance: number,
): ReadWall[] {
  let current = walls;
  for (const door of doors) {
    const next: ReadWall[] = [];
    for (const w of current) {
      const dx = w.b[0] - w.a[0];
      const dy = w.b[1] - w.a[1];
      const length = Math.hypot(dx, dy);
      const ux = dx / length;
      const uy = dy / length;
      const px = door.position[0] - w.a[0];
      const py = door.position[1] - w.a[1];
      const along = px * ux + py * uy;
      const across = Math.abs(px * uy - py * ux);
      const diff = Math.abs(Math.atan2(uy, ux) - door.angle) % Math.PI;
      const aligned = Math.min(diff, Math.PI - diff) <= (25 * Math.PI) / 180;
      const half = door.width / 2;
      if (!aligned || across > tolerance || along < -half || along > length + half) {
        next.push(w);
        continue;
      }
      const at = (t: number): Point => [w.a[0] + ux * t, w.a[1] + uy * t];
      if (along - half > tolerance) next.push({ ...w, b: at(along - half) });
      if (length - (along + half) > tolerance) next.push({ ...w, a: at(along + half) });
    }
    current = next;
  }
  return current;
}
