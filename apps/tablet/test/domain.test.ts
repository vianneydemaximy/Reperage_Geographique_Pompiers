import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createBuilding,
  createLevel,
  createManualElement,
  type Level,
} from "@reperage/plan-schema";
import {
  applyDoorScaleEstimate,
  buildElement,
  calibrateBuildingLevel,
  calibrateFromDoor,
  calibrateLevel,
  estimateScaleFromDoors,
  replaceRescaledLevel,
  rescaleElementsBetween,
  DEFAULT_TOOL_OPTIONS,
  hitTest,
  DETECTED_KINDS,
  mergeDetections,
  moveElement,
  reviewQueue,
} from "../src/domain/editing";
import { fitView, rotateAt, screenToWorld, worldToScreen, zoomAt } from "../src/domain/view";

describe("transformation de vue", () => {
  const v = { scale: 20, rotation: 0.7, tx: 100, ty: 50 };

  it("monde → écran → monde", () => {
    const p = screenToWorld(v, worldToScreen(v, [3.5, -2]));
    expect(p[0]).toBeCloseTo(3.5);
    expect(p[1]).toBeCloseTo(-2);
  });

  it("le zoom et la rotation gardent le point d'ancrage fixe", () => {
    const anchor: [number, number] = [300, 200];
    const world = screenToWorld(v, anchor);
    for (const next of [zoomAt(v, 2.5, anchor), rotateAt(v, 1.1, anchor)]) {
      const s = worldToScreen(next, world);
      expect(s[0]).toBeCloseTo(anchor[0]);
      expect(s[1]).toBeCloseTo(anchor[1]);
    }
  });

  it("fitView fait tenir l'étendue dans l'écran", () => {
    const view = fitView({ minX: 0, minY: 0, maxX: 40, maxY: 20 }, 1000, 600, 0, 0);
    expect(view.scale).toBeCloseTo(25);
    expect(worldToScreen(view, [20, 10])).toEqual([500, 300]);
  });
});

describe("édition", () => {
  it("porte construite à partir de ses deux montants", () => {
    const door = buildElement(
      "door",
      [
        [0, 0],
        [0.9, 0],
      ],
      DEFAULT_TOOL_OPTIONS,
    );
    expect(door?.kind).toBe("door");
    if (door?.kind === "door") {
      expect(door.width).toBeCloseTo(0.9);
      expect(door.position).toEqual([0.45, 0]);
      expect(door.status).toBe("manual");
    }
  });

  it("une pièce demande au moins 3 points", () => {
    expect(
      buildElement(
        "room",
        [
          [0, 0],
          [1, 0],
        ],
        DEFAULT_TOOL_OPTIONS,
      ),
    ).toBeNull();
    expect(
      buildElement(
        "room",
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        DEFAULT_TOOL_OPTIONS,
        "Bureau",
      )?.kind,
    ).toBe("room");
  });

  it("la sélection privilégie les symboles sur les surfaces", () => {
    const room = createManualElement({
      kind: "room",
      polygon: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
    });
    const ext = createManualElement({
      kind: "equipment",
      equipmentType: "fireExtinguisher",
      position: [5, 5],
    });
    expect(hitTest([room, ext], [5.1, 5], 0.5)?.id).toBe(ext.id);
    expect(hitTest([room, ext], [2, 2], 0.5)?.id).toBe(room.id);
  });

  it("déplacer une détection auto la confirme", () => {
    const el = createAutoElement(
      { kind: "emergencyExit", position: [1, 1], angle: 0, isFinal: false },
      0.4,
    );
    const moved = moveElement(el, 1, 2);
    expect(moved.status).toBe("confirmed");
    expect(moved.kind === "emergencyExit" && moved.position).toEqual([2, 3]);
  });

  it("étalonnage : 100 px = 5 m → 5 cm/px, géométrie mise à l'échelle", () => {
    const level: Level = {
      ...createLevel("RDC", 0),
      elements: [
        createManualElement({
          kind: "wall",
          points: [
            [0, 0],
            [2, 0],
          ],
          thickness: 0.2,
        }),
      ],
    };
    // Échelle provisoire 0,02 m/px : 2 m = 100 px.
    const out = calibrateLevel(level, [0, 0], [2, 0], 5);
    expect(out.scale.metersPerPixel).toBeCloseTo(0.05);
    expect(out.scale.method).toBe("manual");
    const wall = out.elements[0]!;
    expect(wall.kind === "wall" && wall.points[1]![0]).toBeCloseTo(5);
  });

  it("nouvelle analyse : remplace l'auto, garde le manuel et le confirmé", () => {
    const manual = createManualElement({
      kind: "wall",
      points: [
        [0, 0],
        [1, 0],
      ],
      thickness: 0.2,
    });
    const auto = createAutoElement(
      {
        kind: "wall",
        points: [
          [0, 1],
          [1, 1],
        ],
        thickness: 0.2,
      },
      0.5,
    );
    const confirmed = {
      ...createAutoElement(
        {
          kind: "wall",
          points: [
            [0, 2],
            [1, 2],
          ],
          thickness: 0.2,
        },
        0.5,
      ),
      status: "confirmed" as const,
    };
    const fresh = createAutoElement(
      {
        kind: "wall",
        points: [
          [0, 3],
          [1, 3],
        ],
        thickness: 0.2,
      },
      0.6,
    );
    const level = { ...createLevel("RDC", 0), elements: [manual, auto, confirmed] };
    const ids = mergeDetections(level, [fresh]).elements.map((e) => e.id);
    expect(ids).toEqual([manual.id, confirmed.id, fresh.id]);
    expect(reviewQueue([manual, auto, confirmed, fresh]).map((e) => e.id)).toEqual([
      auto.id,
      fresh.id,
    ]);
  });
});

describe("échelle par porte (EF-P5)", () => {
  const door = (width: number, x = 0) =>
    createAutoElement({ kind: "door", position: [x, 0], width, angle: 0, swing: "unknown" }, 0.5);
  const confirmed = (width: number, x = 0) => ({ ...door(width, x), status: "confirmed" as const });

  it("deux touchers sur les montants : 0,90 m / distance en px, méthode doorWidth, ±10 %", () => {
    const level = createLevel("RDC", 0); // provisoire : 0,02 m/px
    // 1,2 m à l'échelle provisoire = 60 px → 0,90 / 60 = 0,015 m/px.
    const out = calibrateFromDoor(level, [1, 1], [2.2, 1]);
    expect(out.scale.metersPerPixel).toBeCloseTo(0.015);
    expect(out.scale.method).toBe("doorWidth");
    expect(out.scale.uncertainty).toBeCloseTo(0.1);
    expect(out.scale.calibration?.distanceMeters).toBeCloseTo(0.9);
    expect(out.scale.calibration?.p1).toEqual([50, 50]);
  });

  it("largeur modifiable (porte de 0,80 m) et incertitude de pointage si la porte est petite", () => {
    const level = createLevel("RDC", 0);
    // 0,2 m = 10 px : ±2 px de pointage aux deux bouts → 4/10 + 1 % = 41 %.
    const out = calibrateFromDoor(level, [0, 0], [0.2, 0], 0.8);
    expect(out.scale.metersPerPixel).toBeCloseTo(0.08);
    expect(out.scale.uncertainty).toBeCloseTo(0.41);
  });

  it("refuse deux points confondus", () => {
    expect(() => calibrateFromDoor(createLevel("RDC", 0), [1, 1], [1, 1])).toThrow();
  });

  it("estimation automatique : médiane des largeurs de portes en px", () => {
    // Échelle provisoire 0,02 m/px : largeurs 1,0 / 1,2 / 1,4 / 6 m = 50 / 60 / 70 / 300 px.
    const level = {
      ...createLevel("RDC", 0),
      elements: [confirmed(1.0), confirmed(1.2, 5), confirmed(1.4, 10), confirmed(6, 20)],
    };
    const est = estimateScaleFromDoors(level)!;
    expect(est.doorCount).toBe(4);
    expect(est.unverifiedCount).toBe(0);
    expect(est.medianPixels).toBeCloseTo(65); // (60 + 70) / 2 : la fausse porte de 300 px ne pèse pas
    expect(est.metersPerPixel).toBeCloseTo(0.9 / 65);
    expect(est.uncertainty).toBeCloseTo(0.1);
    const out = applyDoorScaleEstimate(level, est);
    expect(out.scale.method).toBe("doorWidth");
    const d = out.elements[1]!;
    expect(d.kind === "door" && d.width).toBeCloseTo((60 * 0.9) / 65);
  });

  it("estimation : ±20 % sous 3 portes confirmées, ±30 % avec des portes non vérifiées", () => {
    expect(estimateScaleFromDoors(createLevel("RDC", 0))).toBeNull();
    const one = { ...createLevel("RDC", 0), elements: [confirmed(1.8)] };
    const est = estimateScaleFromDoors(one)!;
    expect(est.medianPixels).toBeCloseTo(90);
    expect(est.uncertainty).toBeCloseTo(0.2);
    // 3 détections non vérifiées (précision mesurée ≈ 15 %) : jamais ±10 %.
    const raw = { ...createLevel("RDC", 0), elements: [door(1), door(1.2, 5), door(1.4, 9)] };
    const r = estimateScaleFromDoors(raw)!;
    expect(r.unverifiedCount).toBe(3);
    expect(r.uncertainty).toBeCloseTo(0.3);
    // 3 confirmées + 2 fausses non vérifiées : seules les confirmées comptent.
    const mixed = {
      ...createLevel("RDC", 0),
      elements: [confirmed(1), confirmed(1, 3), confirmed(1, 6), door(5, 9), door(5, 12)],
    };
    const m = estimateScaleFromDoors(mixed)!;
    expect(m.doorCount).toBe(3);
    expect(m.medianPixels).toBeCloseTo(50);
    expect(m.uncertainty).toBeCloseTo(0.1);
  });

  it("une nouvelle analyse remplace les portes auto sans toucher aux confirmées", () => {
    const keep = confirmed(1, 3);
    const level = { ...createLevel("RDC", 0), elements: [door(1), keep] };
    const once = mergeDetections(level, [door(1.1)], DETECTED_KINDS);
    const twice = mergeDetections(once, [door(1.1)], DETECTED_KINDS);
    expect(twice.elements.filter((e) => e.kind === "door")).toHaveLength(2);
    expect(twice.elements).toContainEqual(keep);
  });

  it("l'entrée de référence suit le changement d'échelle de son niveau", () => {
    const level = createLevel("RDC", 0);
    const other = createLevel("R+1", 1);
    const b = {
      ...createBuilding("Test"),
      levels: [level, other],
      referenceEntrance: { levelId: level.id, position: [2, 4] as [number, number] },
    };
    const scaled = calibrateFromDoor(level, [0, 0], [1.2, 0]); // 60 px → 0,015 m/px, facteur 0,75
    const out = replaceRescaledLevel(b, scaled);
    expect(out.referenceEntrance?.position[0]).toBeCloseTo(1.5);
    expect(out.referenceEntrance?.position[1]).toBeCloseTo(3);
    // Un autre niveau ré-échelonné ne déplace pas l'entrée.
    const out2 = replaceRescaledLevel(b, calibrateFromDoor(other, [0, 0], [1.2, 0]));
    expect(out2.referenceEntrance?.position).toEqual([2, 4]);
  });

  it("l'estimation ignore les portes tracées à la main (largeur bornée à 0,30 m)", () => {
    const manual = createManualElement({
      kind: "door",
      position: [0, 0],
      width: 0.3,
      angle: 0,
      swing: "unknown",
    });
    expect(estimateScaleFromDoors({ ...createLevel("RDC", 0), elements: [manual] })).toBeNull();
  });

  it("l'étalonnage s'applique au niveau à jour (OCR arrivé pendant la saisie conservé)", () => {
    const level = createLevel("RDC", 0);
    const b = { ...createBuilding("Test"), levels: [level] };
    // Points touchés (en px), puis l'OCR ajoute une étiquette avant la validation.
    const label = createAutoElement({ kind: "label", text: "BUREAU", position: [2, 2] }, 0.8);
    const withOcr = { ...b, levels: [{ ...level, elements: [label] }] };
    const out = calibrateBuildingLevel(withOcr, level.id, [0, 0], [60, 0], 0.9, true);
    const l = out.levels[0]!;
    expect(l.scale.method).toBe("doorWidth");
    expect(l.scale.metersPerPixel).toBeCloseTo(0.015);
    expect(l.elements).toHaveLength(1);
    const lab = l.elements[0]!;
    expect(lab.kind === "label" && lab.position[0]).toBeCloseTo(1.5); // 100 px × 0,015
  });

  it("étiquettes OCR calculées avant un étalonnage : remises à la nouvelle échelle", () => {
    const label = createAutoElement({ kind: "label", text: "A", position: [2, 4] }, 0.8);
    const [out] = rescaleElementsBetween([label], 0.02, 0.015);
    expect(out!.kind === "label" && out!.position).toEqual([1.5, 3]);
    expect(rescaleElementsBetween([label], 0.02, 0.02)[0]).toBe(label);
  });
});
