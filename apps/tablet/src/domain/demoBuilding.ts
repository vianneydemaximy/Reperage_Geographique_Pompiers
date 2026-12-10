/**
 * Plan de démonstration du mode Suivi : bâtiment de 24 × 16 m dessiné à partir de
 * `DEMO_LAYOUT` (paquet `@reperage/tracking`), sur lequel les scénarios du simulateur sont
 * écrits. Il remplace le plan de l'école tant que ses photos ne sont pas disponibles.
 * Plan synthétique : géométrie exacte en mètres, sans photo.
 */
import {
  createBuilding,
  createLevel,
  createManualElement,
  type Building,
  type PlanElement,
  type Point,
} from "@reperage/plan-schema";
import { DEMO_LAYOUT, type DemoDoor } from "@reperage/tracking";

/** Identifiant fixe : rouvrir la démo remplace le plan de démo précédent. */
export const DEMO_BUILDING_ID = "demo-suivi";
export const DEMO_BUILDING_NAME = "Démo suivi — bâtiment 24 × 16 m";

const WALL_THICKNESS = 0.2;

/** Murs du bâtiment de démo (segments pleins, avant découpe des portes). */
function rawWalls(): [Point, Point][] {
  const [x0, y0, x1, y1] = DEMO_LAYOUT.outline;
  return [
    [
      [x0, y0],
      [x1, y0],
    ],
    [
      [x1, y0],
      [x1, y1],
    ],
    [
      [x1, y1],
      [x0, y1],
    ],
    [
      [x0, y1],
      [x0, y0],
    ],
    // Cloisons du couloir.
    [
      [10.5, y0],
      [10.5, y1],
    ],
    [
      [13.5, y0],
      [13.5, y1],
    ],
    // Cloisons entre pièces.
    [
      [x0, 8],
      [10.5, 8],
    ],
    [
      [13.5, 9],
      [x1, 9],
    ],
    [
      [13.5, 12],
      [x1, 12],
    ],
  ];
}

/** Découpe un segment axial aux baies de porte qui sont dessus. */
export function cutDoors(seg: [Point, Point], doors: readonly DemoDoor[]): [Point, Point][] {
  const [a, b] = seg;
  const vertical = a[0] === b[0];
  const fixed = vertical ? a[0] : a[1];
  const lo = Math.min(vertical ? a[1] : a[0], vertical ? b[1] : b[0]);
  const hi = Math.max(vertical ? a[1] : a[0], vertical ? b[1] : b[0]);
  const gaps = doors
    .filter((d) => (d.wall === "vertical") === vertical)
    .filter((d) => Math.abs((vertical ? d.center[0] : d.center[1]) - fixed) < 1e-6)
    .map((d) => {
      const c = vertical ? d.center[1] : d.center[0];
      return [c - d.width / 2, c + d.width / 2] as const;
    })
    .filter(([g0, g1]) => g1 > lo && g0 < hi)
    .sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  let start = lo;
  for (const [g0, g1] of gaps) {
    if (g0 > start) spans.push([start, g0]);
    start = Math.max(start, g1);
  }
  if (hi > start) spans.push([start, hi]);
  return spans.map(([s, e]): [Point, Point] =>
    vertical
      ? [
          [fixed, s],
          [fixed, e],
        ]
      : [
          [s, fixed],
          [e, fixed],
        ],
  );
}

/** Bâtiment de démo validé, échelle fixée, entrée de référence + direction d'entrée. */
export function createDemoBuilding(now: Date = new Date()): Building {
  // Identifiant fixe : rouvrir la démo garde le même repère de suivi.
  const level = { ...createLevel("RDC", 0), id: `${DEMO_BUILDING_ID}-rdc` };
  // Géométrie en mètres : l'échelle n'a pas d'image à convertir (pas de photo).
  level.scale = { metersPerPixel: 0.02, method: "manual", uncertainty: 0.01 };
  const walls: PlanElement[] = rawWalls()
    .flatMap((w) => cutDoors(w, DEMO_LAYOUT.doors))
    .map((points) =>
      createManualElement({ kind: "wall", points: [...points], thickness: WALL_THICKNESS }),
    );
  const rooms: PlanElement[] = DEMO_LAYOUT.rooms.map((r) => {
    const [x0, y0, x1, y1] = r.rect;
    return createManualElement({
      kind: "room",
      name: r.name,
      polygon: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
    });
  });
  const labels: PlanElement[] = DEMO_LAYOUT.rooms.map((r) => {
    const [x0, y0, x1, y1] = r.rect;
    return createManualElement({
      kind: "label",
      text: r.name.toUpperCase(),
      position: [(x0 + x1) / 2, (y0 + y1) / 2],
    });
  });
  let entranceDoorId = "";
  const doors: PlanElement[] = DEMO_LAYOUT.doors.map((d) => {
    const el = createManualElement({
      kind: "door",
      position: [d.center[0], d.center[1]],
      width: d.width,
      angle: d.wall === "vertical" ? Math.PI / 2 : 0,
      swing: "unknown",
    });
    if (d.name === "Entrée") entranceDoorId = el.id;
    return el;
  });
  const exit = createManualElement({
    kind: "emergencyExit",
    position: [DEMO_LAYOUT.entrance[0] + 1.5, DEMO_LAYOUT.entrance[1]],
    angle: Math.PI / 2,
    isFinal: true,
  });
  level.elements = [...rooms, ...walls, ...doors, exit, ...labels];

  const b = createBuilding(DEMO_BUILDING_NAME, now);
  const iso = now.toISOString();
  return {
    ...b,
    id: DEMO_BUILDING_ID,
    address: "Plan synthétique (simulateur)",
    levels: [level],
    referenceEntrance: {
      levelId: level.id,
      elementId: entranceDoorId,
      position: [DEMO_LAYOUT.entrance[0], DEMO_LAYOUT.entrance[1]],
      heading: DEMO_LAYOUT.entranceHeadingRad,
    },
    metadata: { ...b.metadata, version: 1, status: "validated", validatedAt: iso },
  };
}
