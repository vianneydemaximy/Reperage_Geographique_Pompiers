import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createBuilding,
  createLevel,
  createManualElement,
} from "@reperage/plan-schema";
import {
  WIZARD_STEPS,
  groupUnidentified,
  isUnidentified,
  landmarks,
  legendRows,
  stepIndex,
  unidentifiedQueue,
  wizardStep,
} from "../src/domain/wizard";

describe("parcours de numérisation", () => {
  it("toujours les cinq mêmes étapes, dans le même ordre", () => {
    expect(WIZARD_STEPS.map((s) => s.label)).toEqual([
      "Photo",
      "Cadrage",
      "Vérification",
      "Repères",
      "Prêt",
    ]);
    expect(stepIndex("review")).toBe(2);
  });

  it("étape courante : photo tant qu'il n'y a pas de plan, cadrage pendant les coins", () => {
    expect(wizardStep(false, undefined, "review")).toBe("photo");
    expect(wizardStep(false, "corners", "review")).toBe("frame");
    expect(wizardStep(true, "corners", "done")).toBe("frame");
    expect(wizardStep(true, "photo", "landmarks")).toBe("photo");
    expect(wizardStep(true, "ready", "landmarks")).toBe("landmarks");
    expect(wizardStep(true, undefined, "review")).toBe("review");
  });
});

describe("vérification", () => {
  const level = createLevel("RDC", 0);
  const unknownLow = createAutoElement(
    { kind: "equipment", equipmentType: "unknownFire", position: [5, 9] },
    0.4,
  );
  const unknownHigh = createAutoElement(
    { kind: "equipment", equipmentType: "unknownSafety", position: [8, 2] },
    0.4,
  );
  const extinguisher = createAutoElement(
    { kind: "equipment", equipmentType: "fireExtinguisher", position: [1, 1] },
    0.9,
  );
  const wall = createAutoElement(
    {
      kind: "wall",
      points: [
        [0, 0],
        [4, 0],
      ],
      thickness: 0.2,
    },
    0.8,
  );
  const door = createManualElement({
    kind: "door",
    position: [1.5, 0],
    width: 0.9,
    angle: 0,
    swing: "unknown",
  });
  level.elements.push(unknownLow, unknownHigh, extinguisher, wall, door);

  it("les symboles « ? » sont à identifier, pas les équipements reconnus", () => {
    expect(isUnidentified(unknownLow)).toBe(true);
    expect(isUnidentified(extinguisher)).toBe(false);
    expect(isUnidentified(wall)).toBe(false);
  });

  it("file des symboles à identifier dans l'ordre de lecture (haut → bas)", () => {
    expect(unidentifiedQueue(level).map((e) => e.id)).toEqual([unknownHigh.id, unknownLow.id]);
  });

  it("sans photo en mémoire (plan rouvert), une question par symbole", () => {
    expect(groupUnidentified(level)).toEqual([[unknownHigh.id], [unknownLow.id]]);
  });

  it("deux pictogrammes identiques sur la photo : une seule question", () => {
    // Photo 200 × 200 px pour 20 m (0,1 m/px) : deux carrés rouges identiques.
    const W = 200;
    const data = new Uint8ClampedArray(W * W * 4).fill(255);
    const centers: [number, number][] = [
      [80, 20],
      [50, 90],
    ];
    for (const [cx, cy] of centers)
      for (let y = -8; y < 8; y++)
        for (let x = -8; x < 8; x++) {
          const k = ((cy + y) * W + cx + x) * 4;
          const bar = x > -5 && x < -1 && y > -5 && y < 5;
          data.set(bar ? [250, 250, 250] : [200, 30, 40], k);
        }
    const l = { ...level, scale: { ...level.scale, metersPerPixel: 0.1 }, source: undefined };
    expect(groupUnidentified(l, { width: W, height: W, data })).toEqual([
      [unknownHigh.id, unknownLow.id],
    ]);
  });

  it("légende : comptes par catégorie, symboles « ? » à part, catégories vides omises", () => {
    expect(legendRows(level)).toEqual([
      { kind: "wall", count: 1, unverified: 1 },
      { kind: "door", count: 1, unverified: 0 },
      { kind: "equipment", count: 1, unverified: 1 },
    ]);
  });

  it("repères : échelle et entrée détectées sur le niveau", () => {
    const b = createBuilding("Test");
    b.levels.push(level);
    expect(landmarks(b, level)).toEqual({ scale: false, entrance: false });
    b.referenceEntrance = { levelId: level.id, position: [1, 1] };
    expect(landmarks(b, level).entrance).toBe(true);
  });
});
