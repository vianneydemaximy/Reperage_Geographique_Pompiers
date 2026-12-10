import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyHomography,
  attachLabelsToRooms,
  buildJsonSchema,
  createAutoElement,
  createBuilding,
  createLevel,
  createManualElement,
  defaultEntranceHeading,
  distanceToElement,
  entranceViewRotation,
  guessLevelOrder,
  invertMatrix3,
  jsonSchemaFileName,
  levelToGeoJSON,
  levelToSvg,
  parseBuildingJson,
  pointInPolygon,
  rescaleLevel,
  rotationForEntrance,
  rotationForHeading,
  searchBuilding,
  syncReferenceEntrance,
  validateBuilding,
  type Building,
  type Level,
} from "../src";

function sampleBuilding(): Building {
  const b = createBuilding("Bureaux Saint-Loubès", new Date("2026-11-15T10:00:00Z"));
  const level: Level = {
    ...createLevel("1er étage", 1),
    elements: [
      createManualElement({
        kind: "wall",
        points: [
          [0, 0],
          [10, 0],
        ],
        thickness: 0.2,
      }),
      createManualElement({
        kind: "room",
        polygon: [
          [0, 0],
          [4, 0],
          [4, 3],
          [0, 3],
        ],
      }),
      createManualElement({ kind: "label", position: [2, 1.5], text: "BUREAU DIRECTION" }),
      createManualElement({
        kind: "door",
        position: [5, 0],
        width: 0.9,
        angle: 0,
        swing: "unknown",
      }),
      createManualElement({ kind: "emergencyExit", position: [10, 5], angle: 0, isFinal: true }),
      createAutoElement(
        { kind: "equipment", equipmentType: "fireExtinguisher", position: [6, 1], isoCode: "F001" },
        0.7,
      ),
      createAutoElement(
        {
          kind: "evacuationRoute",
          polygon: [
            [4, 1],
            [9, 1],
            [9, 2],
            [4, 2],
          ],
          alternate: false,
        },
        0.8,
      ),
    ],
  };
  return { ...b, levels: [level] };
}

describe("validation", () => {
  it("migre un plan 0.1.0 en retirant « Vous êtes ici »", () => {
    const old = structuredClone(sampleBuilding()) as unknown as {
      schemaVersion: string;
      levels: { elements: unknown[] }[];
    };
    const count = old.levels[0]!.elements.length;
    old.schemaVersion = "0.1.0";
    old.levels[0]!.elements.push({ kind: "youAreHere", position: [5, 1] });
    const res = validateBuilding(old);
    expect(res.ok && res.value.levels[0]!.elements.length).toBe(count);
  });

  it("accepte un bâtiment complet", () => {
    const res = validateBuilding(sampleBuilding());
    expect(res.ok).toBe(true);
  });

  it("refuse une version de schéma inconnue", () => {
    const res = validateBuilding({ ...sampleBuilding(), schemaVersion: "9.9.9" });
    expect(res.ok).toBe(false);
  });

  it("refuse un élément invalide avec un message lisible", () => {
    const b = sampleBuilding();
    const bad = { ...b, levels: [{ ...b.levels[0], elements: [{ kind: "wall", id: "x" }] }] };
    const res = validateBuilding(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.join("\n")).toContain("levels.0.elements.0");
  });

  it("aller-retour JSON sans perte", () => {
    const b = sampleBuilding();
    const res = parseBuildingJson(JSON.stringify(b));
    expect(res.ok && res.value).toEqual(b);
  });

  it("le JSON Schema versionné est à jour (pnpm generate-schema)", () => {
    const file = new URL(`../schema/${jsonSchemaFileName()}`, import.meta.url);
    const onDisk = JSON.parse(readFileSync(file, "utf8"));
    expect(onDisk).toEqual(JSON.parse(JSON.stringify(buildJsonSchema())));
  });
});

describe("géométrie", () => {
  it("point dans polygone", () => {
    const sq: [number, number][] = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ];
    expect(pointInPolygon([1, 1], sq)).toBe(true);
    expect(pointInPolygon([3, 1], sq)).toBe(false);
  });

  it("homographie et inverse", () => {
    const h = [2, 0.1, 5, 0.2, 1.5, -3, 0.001, 0.002, 1];
    const p = applyHomography(h, [10, 20]);
    const back = applyHomography(invertMatrix3(h), p);
    expect(back[0]).toBeCloseTo(10, 6);
    expect(back[1]).toBeCloseTo(20, 6);
  });

  it("changement d'échelle : les longueurs sont multipliées", () => {
    const level = sampleBuilding().levels[0]!;
    const rescaled = rescaleLevel(level, {
      metersPerPixel: 0.04,
      method: "manual",
      uncertainty: 0.05,
    });
    const wall = rescaled.elements.find((e) => e.kind === "wall");
    expect(wall?.kind === "wall" && wall.points[1]).toEqual([20, 0]);
    expect(wall?.kind === "wall" && wall.thickness).toBeCloseTo(0.4);
  });

  it("distance à un mur tient compte de l'épaisseur", () => {
    const wall = createManualElement({
      kind: "wall",
      points: [
        [0, 0],
        [10, 0],
      ],
      thickness: 0.2,
    });
    expect(distanceToElement([5, 1], wall)).toBeCloseTo(0.9);
  });

  it("orientation : l'entrée de référence passe en bas", () => {
    const level = { ...createLevel("RDC", 0), elements: [] };
    level.source = undefined;
    // Sans image, l'étendue par défaut est 10×10 → centre (5, 5). Entrée en haut.
    const angle = rotationForEntrance(level, [5, 0]);
    expect(Math.abs(angle)).toBeCloseTo(Math.PI);
  });
});

describe("texte et recherche", () => {
  it("rattache les étiquettes aux pièces et nomme la pièce", () => {
    const level = attachLabelsToRooms(sampleBuilding().levels[0]!);
    const room = level.elements.find((e) => e.kind === "room");
    expect(room?.kind === "room" && room.name).toBe("BUREAU DIRECTION");
  });

  it("recherche insensible à la casse et aux accents", () => {
    const b = sampleBuilding();
    b.levels[0] = attachLabelsToRooms(b.levels[0]!);
    const hits = searchBuilding(b, "bureau");
    expect(hits[0]?.element.kind).toBe("room");
    expect(searchBuilding(b, "Diréction").length).toBeGreaterThan(0);
    expect(searchBuilding(b, "cuisine")).toHaveLength(0);
  });

  it.each([
    ["RDC", 0],
    ["Rez-de-chaussée", 0],
    ["R+1", 1],
    ["R-2", -2],
    ["+1", 1],
    ["Niveau -1", -1],
    ["1ER ETAGE", 1],
    ["PREMIER ÉTAGE", 1],
    ["3ème étage", 3],
    ["Piano seminterrato", -1],
    ["Toit", null],
  ])("ordre du niveau « %s » → %s", (label, order) => {
    expect(guessLevelOrder(label)).toBe(order);
  });
});

describe("exports", () => {
  it("SVG bien formé avec tous les éléments", () => {
    const b = sampleBuilding();
    const svg = levelToSvg(b, b.levels[0]!);
    expect(svg).toContain("<svg");
    expect(svg).toContain("BUREAU DIRECTION");
    expect(svg.match(/<polyline/g)?.length).toBe(1);
  });

  it("GeoJSON avec y inversé et étiquettes OSM", () => {
    const b = sampleBuilding();
    const fc = levelToGeoJSON(b, b.levels[0]!);
    expect(fc.features).toHaveLength(7);
    const exit = fc.features.find((f) => f.properties.kind === "emergencyExit");
    expect(exit?.geometry).toEqual({ type: "Point", coordinates: [10, -5] });
    expect(exit?.properties.entrance).toBe("emergency");
  });
});

describe("entrée de référence : direction d'entrée (A3)", () => {
  const square = (): Level => ({
    ...createLevel("RDC", 0),
    // Étendue 0..20 × 0..10 (centre 10, 5).
    elements: [
      createManualElement({
        kind: "wall",
        points: [
          [0, 0],
          [20, 0],
          [20, 10],
          [0, 10],
          [0, 0],
        ],
        thickness: 0.2,
      }),
    ],
  });

  it("le champ heading est optionnel, validé et exporté dans le JSON Schema", () => {
    const b = { ...sampleBuilding() };
    const levelId = b.levels[0]!.id;
    b.referenceEntrance = { levelId, position: [5, 10], heading: -Math.PI / 2 };
    const res = validateBuilding(JSON.parse(JSON.stringify(b)));
    expect(res.ok && res.value.referenceEntrance?.heading).toBeCloseTo(-Math.PI / 2);
    b.referenceEntrance = { levelId, position: [5, 10] };
    expect(validateBuilding(b).ok).toBe(true);
    const json = JSON.stringify(buildJsonSchema());
    expect(json).toContain("Direction d'entrée en radians");
  });

  it("par défaut, la direction pointe vers l'intérieur (porte : perpendiculaire à la baie)", () => {
    const level = square();
    // Porte horizontale dans le mur du bas (y = 10) : on entre vers le haut (−y).
    const door = createManualElement({
      kind: "door",
      position: [10, 10],
      width: 0.9,
      angle: 0,
      swing: "unknown",
    });
    expect(defaultEntranceHeading(level, [10, 10], door)).toBeCloseTo(-Math.PI / 2);
    // Porte verticale dans le mur de droite : on entre vers la gauche (π).
    const side = { ...door, position: [20, 5] as [number, number], angle: Math.PI / 2 };
    expect(Math.abs(defaultEntranceHeading(level, [20, 5], side))).toBeCloseTo(Math.PI);
    // Point libre près du mur de gauche, un peu bas : quart de tour le plus proche = +x.
    expect(defaultEntranceHeading(level, [0.5, 6])).toBeCloseTo(0);
  });

  it("vue : la direction d'entrée pointe vers le haut de l'écran", () => {
    // Entrer vers −y (haut du plan) : aucune rotation.
    expect(rotationForHeading(-Math.PI / 2)).toBeCloseTo(0);
    // Entrer vers +x : rotation de −π/2 (le +x du plan passe en haut).
    const r = rotationForHeading(0);
    expect(r).toBeCloseTo(-Math.PI / 2);
    // Vecteur (1, 0) tourné de r en repère écran (y vers le bas) → (0, −1) = haut.
    expect(Math.cos(r)).toBeCloseTo(0);
    expect(Math.sin(r)).toBeCloseTo(-1);
    // Sans direction : repli sur la position de l'entrée.
    const level = square();
    expect(entranceViewRotation(level, { position: [10, 10] })).toBeCloseTo(
      rotationForEntrance(level, [10, 10]),
    );
  });

  it("l'entrée suit la porte désignée si elle bouge, et survit à sa suppression", () => {
    const b = sampleBuilding();
    const level = b.levels[0]!;
    const door = createManualElement({
      kind: "door",
      position: [3, 0],
      width: 0.9,
      angle: 0,
      swing: "unknown",
    });
    level.elements.push(door);
    b.referenceEntrance = { levelId: level.id, elementId: door.id, position: [3, 0], heading: 1 };
    expect(syncReferenceEntrance(b)).toBe(b);
    if (door.kind === "door") door.position = [4, 0];
    expect(syncReferenceEntrance(b).referenceEntrance?.position).toEqual([4, 0]);
    level.elements = level.elements.filter((e) => e.id !== door.id);
    const out = syncReferenceEntrance(b).referenceEntrance!;
    expect(out.elementId).toBeUndefined();
    expect(out.position).toEqual([3, 0]);
    expect(out.heading).toBe(1);
  });
});
