/**
 * Bâtiment de démonstration sur lequel les scénarios du simulateur sont dessinés. Le plan de
 * démo de l'application (mode Suivi) doit reprendre exactement cette géométrie.
 *
 * Repère du plan : mètres, x vers la droite, y vers le BAS, 24 × 16 m. La bande y ∈ [0, 2] est
 * hors bâtiment (inutilisée). Entrée de référence en (12, 16), au milieu du mur bas : le pompier
 * entre vers le haut du plan. Donc repère pompier → plan : planX = 12 + x, planY = 16 − y.
 *
 *   x→ 0              10.5     13.5               24
 *  y 2 ┌────────────────┬────────┬─────────────────┐
 *  ↓   │                │        │                 │
 *    5 │ Bureau         ▯        ▯ (5.5) Open space│
 *      │ direction      │        │                 │
 *    8 ├────────────────┤        │                 │
 *    9 │                │Couloir ├─────────────────┤
 *      │ Salle de       │        ▯ (10.5) Local    │
 *   12 │ réunion        ▯        ├──── serveur ────┤
 *      │                │        ▯ (14)  Cuisine   │
 *   16 └────────────────┴───▯────┴─────────────────┘
 *                         entrée (12, 16)        ▯ = porte
 */

export type Rect = readonly [minX: number, minY: number, maxX: number, maxY: number];

export interface DemoRoom {
  name: string;
  /** Rectangle aligné sur les axes, mètres du plan. */
  rect: Rect;
}

export interface DemoDoor {
  /** Pièce desservie (ou « Entrée »). */
  name: string;
  /** Centre de la porte, mètres du plan. */
  center: readonly [number, number];
  /** Largeur (m). */
  width: number;
  /** Mur porteur : vertical (x constant) ou horizontal (y constant). */
  wall: "vertical" | "horizontal";
}

export interface DemoLayout {
  /** Taille du plan (m). */
  width: number;
  height: number;
  /** Contour extérieur du bâtiment [minX, minY, maxX, maxY]. */
  outline: Rect;
  /** Point d'entrée de référence (plan, m). */
  entrance: readonly [number, number];
  /** Direction d'entrée dans le repère du plan (radians, y vers le bas) : −π/2 = vers le haut. */
  entranceHeadingRad: number;
  rooms: readonly DemoRoom[];
  doors: readonly DemoDoor[];
}

export const DEMO_LAYOUT: DemoLayout = {
  width: 24,
  height: 16,
  outline: [0, 2, 24, 16],
  entrance: [12, 16],
  entranceHeadingRad: -Math.PI / 2,
  rooms: [
    { name: "Couloir", rect: [10.5, 2, 13.5, 16] },
    { name: "Bureau direction", rect: [0, 2, 10.5, 8] },
    { name: "Salle de réunion", rect: [0, 8, 10.5, 16] },
    { name: "Open space", rect: [13.5, 2, 24, 9] },
    { name: "Local serveur", rect: [13.5, 9, 24, 12] },
    { name: "Cuisine", rect: [13.5, 12, 24, 16] },
  ],
  doors: [
    { name: "Bureau direction", center: [10.5, 5], width: 0.9, wall: "vertical" },
    { name: "Salle de réunion", center: [10.5, 12], width: 0.9, wall: "vertical" },
    { name: "Open space", center: [13.5, 5.5], width: 0.9, wall: "vertical" },
    { name: "Local serveur", center: [13.5, 10.5], width: 0.9, wall: "vertical" },
    { name: "Cuisine", center: [13.5, 14], width: 0.9, wall: "vertical" },
    { name: "Entrée", center: [12, 16], width: 1.4, wall: "horizontal" },
  ],
};

/**
 * Repère pompier (x à droite, y devant, origine au point d'entrée) → repère du plan de démo
 * (mètres, y vers le bas). Réservé aux tests et aux données de démo : l'application utilise
 * la transformation générale fondée sur `referenceEntrance` (PRD §B2).
 */
export function demoToPlan(x: number, y: number): [number, number] {
  return [DEMO_LAYOUT.entrance[0] + x, DEMO_LAYOUT.entrance[1] - y];
}

/** Nom de la pièce de démo qui contient strictement le point (plan, m), sinon null. */
export function demoRoomAt(planX: number, planY: number): string | null {
  for (const room of DEMO_LAYOUT.rooms) {
    const [x0, y0, x1, y1] = room.rect;
    if (planX > x0 && planX < x1 && planY > y0 && planY < y1) return room.name;
  }
  return null;
}
