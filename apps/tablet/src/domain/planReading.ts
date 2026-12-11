/**
 * Lecture du plan par un modèle de vision en ligne (ADR 0029) : partie pure, sans réseau.
 *
 * Le modèle reçoit la photo réduite et renvoie le rectangle du dessin du bâtiment
 * (sans le titre, la légende, les consignes ni les logos). On le ramène dans l'image
 * de travail sous forme de quadrilatère, comme `CornerDetection.drawing`.
 */
import type { Quad } from "@reperage/plan-engine";

/** Côté max de l'image envoyée : reste sous la limite de redimensionnement de l'API. */
export const READ_MAX_SIDE = 1568;

/** Réponse attendue du modèle, en pixels de l'image envoyée. */
export type ZoneAnswer = {
  found: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export const ZONE_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    x0: { type: "integer" },
    y0: { type: "integer" },
    x1: { type: "integer" },
    y1: { type: "integer" },
  },
  required: ["found", "x0", "y0", "x1", "y1"],
  additionalProperties: false,
} as const;

export const zonePrompt = (width: number, height: number) =>
  [
    `Cette photo (${width} × ${height} px) montre un plan d'évacuation affiché dans un bâtiment.`,
    "Donne le rectangle qui contient uniquement le dessin du bâtiment (murs, pièces, couloirs,",
    "escaliers, flèches d'évacuation dessinées sur le plan).",
    "Exclus le titre, la légende, les encadrés de consignes, les logos, l'adresse et le cadre du panneau.",
    "Si plusieurs niveaux sont dessinés côte à côte, prends le rectangle qui les contient tous.",
    "Coordonnées en pixels de cette image, origine en haut à gauche : x0, y0 (coin haut gauche),",
    "x1, y1 (coin bas droit). Si tu ne vois pas de plan de bâtiment, found = false.",
  ].join(" ");

/** Facteur de réduction de l'image de travail vers l'image envoyée (≤ 1). */
export const readScale = (width: number, height: number) =>
  Math.min(1, READ_MAX_SIDE / Math.max(width, height));

/**
 * Valide la réponse et la convertit en quadrilatère dans l'image de travail.
 * `null` si la réponse est absente, hors de l'image ou invraisemblable
 * (moins de 4 % ou plus de 95 % de l'image).
 */
export function answerToDrawing(
  answer: ZoneAnswer | null | undefined,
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
