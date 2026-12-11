/**
 * Lecture du plan par des modèles de vision en ligne (ADR 0029) : partie pure, sans réseau.
 *
 * Deux passes :
 * 1. un petit modèle reçoit la photo réduite et renvoie le rectangle du dessin du bâtiment
 *    (sans titre, légende, consignes ni logos) ;
 * 2. un grand modèle reçoit ce rectangle recadré en pleine résolution (≈ 2× plus de détail
 *    que la photo entière) et renvoie les murs, en segments droits.
 * On ramène tout dans l'image de travail, puis dans l'image redressée. Les portes restent
 * détectées localement : on ouvre les murs du modèle à leur emplacement.
 */
import type { Quad } from "@reperage/plan-engine";
import type { Point } from "@reperage/plan-schema";

/** Côté max d'une image envoyée : reste sous la limite de redimensionnement de l'API. */
export const READ_MAX_SIDE = 1568;
/** Agrandissement max du recadrage (au-delà, on n'ajoute que du flou). */
const MAX_UPSCALE = 2;

/** Partie d'image envoyée : `scale` px envoyés par px de travail, `offset` en px de travail. */
export type SentImage = { width: number; height: number; scale: number; offset: Point };

export type ZoneAnswer = { found: boolean; x0: number; y0: number; x1: number; y1: number };
export type WallAnswer = { x1: number; y1: number; x2: number; y2: number; kind: string };
export type DoorAnswer = { x1: number; y1: number; x2: number; y2: number };
export type WallsAnswer = { walls: WallAnswer[]; doors?: DoorAnswer[] };

const int = { type: "integer" } as const;

export const ZONE_SCHEMA = {
  type: "object",
  properties: { found: { type: "boolean" }, x0: int, y0: int, x1: int, y1: int },
  required: ["found", "x0", "y0", "x1", "y1"],
  additionalProperties: false,
} as const;

export const WALLS_SCHEMA = {
  type: "object",
  properties: {
    walls: {
      type: "array",
      items: {
        type: "object",
        properties: {
          x1: int,
          y1: int,
          x2: int,
          y2: int,
          kind: { type: "string", enum: ["exterieur", "cloison"] },
        },
        required: ["x1", "y1", "x2", "y2", "kind"],
        additionalProperties: false,
      },
    },
    doors: {
      type: "array",
      items: {
        type: "object",
        properties: { x1: int, y1: int, x2: int, y2: int },
        required: ["x1", "y1", "x2", "y2"],
        additionalProperties: false,
      },
    },
  },
  required: ["walls", "doors"],
  additionalProperties: false,
} as const;

export const zonePrompt = (width: number, height: number) =>
  [
    `Photo d'un plan d'évacuation incendie affiché dans un bâtiment (${width} × ${height} px).`,
    "Donne x0, y0 (coin haut gauche) et x1, y1 (coin bas droit), en pixels de cette image,",
    "du rectangle qui contient uniquement le dessin du bâtiment, serré au plus près des murs",
    "extérieurs. Exclus le titre, la légende, les encadrés de consignes, les logos, l'adresse",
    "et le cadre du panneau. Si plusieurs niveaux sont dessinés côte à côte, prends le",
    "rectangle qui les contient tous. Si tu ne vois pas de plan, found = false.",
  ].join("\n");

export const wallsPrompt = (width: number, height: number) =>
  [
    `Extrait d'une photo de plan d'évacuation incendie (${width} × ${height} px), recadré sur`,
    "le dessin du bâtiment. Trace TOUS les murs, en segments droits, en pixels de cette image",
    "(origine en haut à gauche).",
    '- "exterieur" : façades (traits épais ou pointillés épais : un pointillé = UN seul',
    "segment continu).",
    '- "cloison" : murs fins entre pièces et le long des couloirs. Suis exactement le dessin :',
    "n'invente pas de grille régulière.",
    "- Laisse un trou à chaque porte ou passage.",
    "- Ignore texte, pictogrammes, flèches, zones vertes, mobilier, escaliers, et ce qui",
    "dépasse du dessin.",
    "Chaque segment doit être posé exactement sur le trait noir du mur.",
    "Portes : donne TOUTES les portes et passages (arc de porte, ou ouverture entre deux murs",
    "par où l'on peut passer d'une pièce ou d'un couloir à l'autre). Pour chacune, x1, y1 et",
    "x2, y2 sont les deux montants de la baie, posés sur l'axe du mur.",
  ].join("\n");

/** Photo entière réduite, pour la passe « zone ». */
export function wholeImage(width: number, height: number): SentImage {
  const scale = Math.min(1, READ_MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
    offset: [0, 0],
  };
}

/**
 * Recadrage de la zone (px de travail), avec une marge de 4 %, pour la passe « murs ».
 */
export function zoneCrop(zone: Quad, width: number, height: number): SentImage {
  const xs = zone.map((p) => p[0]);
  const ys = zone.map((p) => p[1]);
  const margin =
    0.04 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - margin));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - margin));
  const x1 = Math.min(width, Math.ceil(Math.max(...xs) + margin));
  const y1 = Math.min(height, Math.ceil(Math.max(...ys) + margin));
  const scale = Math.min(MAX_UPSCALE, READ_MAX_SIDE / Math.max(x1 - x0, y1 - y0));
  return {
    width: Math.max(1, Math.round((x1 - x0) * scale)),
    height: Math.max(1, Math.round((y1 - y0) * scale)),
    scale,
    offset: [x0, y0],
  };
}

/** Px de l'image envoyée → px de l'image de travail. */
const toWork = (sent: SentImage, x: number, y: number): Point => [
  sent.offset[0] + x / sent.scale,
  sent.offset[1] + y / sent.scale,
];

/**
 * Valide la zone et la convertit en quadrilatère dans l'image de travail.
 * `null` si la réponse est absente, hors de l'image ou invraisemblable
 * (moins de 4 % ou plus de 95 % de l'image).
 */
export function answerToDrawing(
  answer: ZoneAnswer | null | undefined,
  sent: SentImage,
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
  return [toWork(sent, x0, y0), toWork(sent, x1, y0), toWork(sent, x1, y1), toWork(sent, x0, y1)];
}

/** Mur lu par le modèle, en px de l'image de travail (puis redressée). */
export type ReadWall = { a: Point; b: Point; exterior: boolean };

/** Murs du modèle dans l'image de travail ; écarte les segments hors image ou trop courts. */
export function answerToWalls(answer: WallsAnswer | null | undefined, sent: SentImage): ReadWall[] {
  if (!answer?.walls) return [];
  const inside = (x: number, y: number) =>
    x >= -2 && y >= -2 && x <= sent.width + 2 && y <= sent.height + 2;
  const minLength = Math.max(sent.width, sent.height) * 0.006;
  return answer.walls
    .filter(
      (w) =>
        inside(w.x1, w.y1) &&
        inside(w.x2, w.y2) &&
        Math.hypot(w.x2 - w.x1, w.y2 - w.y1) >= minLength,
    )
    .map((w) => ({
      a: toWork(sent, w.x1, w.y1),
      b: toWork(sent, w.x2, w.y2),
      exterior: w.kind === "exterieur",
    }));
}

/** Porte lue par le modèle : les deux montants de la baie, en px de l'image de travail. */
export type ReadDoor = { a: Point; b: Point };

/** Ce que l'IA a lu du plan, à la place des murs (et en plus des portes) détectés localement. */
export type ReadGeometry = { walls: ReadWall[]; doors: ReadDoor[] };

/**
 * Portes du modèle dans l'image de travail ; écarte les baies hors image et celles de
 * largeur invraisemblable (moins de 0,4 % ou plus de 6 % du côté du recadrage).
 */
export function answerToDoors(answer: WallsAnswer | null | undefined, sent: SentImage): ReadDoor[] {
  if (!answer?.doors) return [];
  const side = Math.max(sent.width, sent.height);
  const inside = (x: number, y: number) =>
    x >= -2 && y >= -2 && x <= sent.width + 2 && y <= sent.height + 2;
  return answer.doors
    .filter((d) => {
      const width = Math.hypot(d.x2 - d.x1, d.y2 - d.y1);
      return (
        inside(d.x1, d.y1) && inside(d.x2, d.y2) && width >= side * 0.004 && width <= side * 0.06
      );
    })
    .map((d) => ({ a: toWork(sent, d.x1, d.y1), b: toWork(sent, d.x2, d.y2) }));
}

/** Baie (centre, largeur, orientation) d'une porte lue, en px. */
export function doorGap(door: ReadDoor): DoorGapPx {
  return {
    position: [(door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2],
    width: Math.hypot(door.b[0] - door.a[0], door.b[1] - door.a[1]),
    angle: Math.atan2(door.b[1] - door.a[1], door.b[0] - door.a[0]),
  };
}

/**
 * Portes à garder : toutes celles du modèle, plus les portes locales qui ne doublent pas
 * une porte du modèle (centre à moins d'une largeur de porte).
 */
export function mergeDoors(read: DoorGapPx[], local: DoorGapPx[]): DoorGapPx[] {
  const extra = local.filter(
    (l) =>
      !read.some(
        (r) =>
          Math.hypot(r.position[0] - l.position[0], r.position[1] - l.position[1]) <
          Math.max(r.width, l.width),
      ),
  );
  return [...read, ...extra];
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
