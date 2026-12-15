import { createBuilding, createLevel, validateBuilding, type Site } from "@reperage/plan-schema";
import { describe, expect, it } from "vitest";
import {
  buildingFacts,
  correctFact,
  defaultFootprint,
  findPlanAtAddress,
  footprintArea,
  hasDrawing,
  imageryBounds,
  mergeFacts,
  parseFootprints,
  parseSuggestions,
  type GeoPoint,
} from "../src/domain/site";

const LAT = 45.767808;
const LON = 4.835757;
/** Carré d'environ `meters` de côté, décalé de `east` mètres. */
const square = (meters: number, east = 0) => {
  const dLat = meters / 2 / 111_320;
  const dLon = dLat / Math.cos((LAT * Math.PI) / 180);
  const x = LON + east / 111_320 / Math.cos((LAT * Math.PI) / 180);
  return [
    [x - dLon, LAT - dLat, 170],
    [x + dLon, LAT - dLat, 170],
    [x + dLon, LAT + dLat, 170],
    [x - dLon, LAT + dLat, 170],
  ];
};
const feature = (id: string, ring: number[][], properties: object = {}) => ({
  geometry: { type: "MultiPolygon", coordinates: [[ring]] },
  properties: { cleabs: id, ...properties },
});
const footprints = parseFootprints({
  features: [
    feature("voisin", square(10, 40)),
    feature("vise", square(20), {
      hauteur: 25.6,
      nombre_d_etages: 1,
      usage_1: "Commercial et services",
    }),
  ],
});

describe("lieu : lecture des réponses", () => {
  it("lit les propositions d'adresses et ignore les entrées incomplètes", () => {
    const json = {
      features: [
        { properties: { id: "69381_1", label: "1 Place" }, geometry: { coordinates: [LON, LAT] } },
        { properties: { label: "sans position" }, geometry: {} },
      ],
    };
    expect(parseSuggestions(json)).toEqual([
      { banId: "69381_1", label: "1 Place", location: [LON, LAT] },
    ]);
  });

  it("garde les contours en 2D et mesure leur surface", () => {
    expect(footprints[1]!.rings[0]![0]).toHaveLength(2);
    expect(footprintArea(footprints[1]!)).toBeCloseTo(400, -1);
  });

  it("propose le bâtiment qui contient l'adresse, sinon le plus proche", () => {
    expect(defaultFootprint(footprints, [LON, LAT])!.id).toBe("vise");
    const street: GeoPoint = [LON + 0.0006, LAT];
    expect(defaultFootprint(footprints, street)!.id).toBe("voisin");
  });

  it("mesure la distance aux côtés du contour, pas seulement aux angles", () => {
    // Long bâtiment dont un côté longe l'adresse, et petit bâtiment aux angles plus proches.
    const long = feature("long", [
      [LON, LAT - 0.001],
      [LON + 0.0001, LAT - 0.001],
      [LON + 0.0001, LAT + 0.001],
      [LON, LAT + 0.001],
    ]);
    const list = parseFootprints({ features: [long, feature("petit", square(10, -20))] });
    expect(defaultFootprint(list, [LON - 0.00002, LAT])!.id).toBe("long");
  });

  it("élargit les images pour un grand bâtiment", () => {
    const small = imageryBounds([LON, LAT], footprints);
    const large = imageryBounds(
      [LON, LAT],
      parseFootprints({ features: [feature("x", square(600))] }),
    );
    expect(large[2] - large[0]).toBeGreaterThan(small[2] - small[0]);
  });
});

describe("lieu : fiche bâtiment", () => {
  const facts = buildingFacts([footprints[1]!], {
    nb_niveau: 6,
    nb_log: 0,
    mat_mur_txt: "INDETERMINE",
    mat_toit_txt: "TUILES",
    type_isolation_mur_exterieur: "ITE",
  });
  const value = (key: string) => facts.find((f) => f.key === key);

  it("signale le désaccord entre les deux bases sur le nombre de niveaux", () => {
    expect(value("floors")).toMatchObject({
      value: "6 (BD TOPO : 1)",
      source: "BDNB, sources en désaccord",
    });
  });

  it("n'affiche pas les informations vides ou indéterminées", () => {
    expect(value("walls")).toBeUndefined();
    expect(value("dwellings")).toBeUndefined();
    expect(value("roof")!.value).toBe("Tuiles");
    expect(value("insulation")!.value).toBe("Par l'extérieur");
    expect(value("height")!.value).toBe("26 m");
  });

  it("conserve les corrections manuelles quand la sélection change", () => {
    const site: Site = {
      location: [LON, LAT],
      fetchedAt: "2026-12-13T10:00:00Z",
      footprints: [footprints[1]!],
      facts,
    };
    const corrected = correctFact(site, "floors", "5");
    const merged = mergeFacts(buildingFacts([], null), corrected.facts);
    expect(merged).toEqual([
      { key: "floors", label: "Niveaux", value: "5", source: "Saisie manuelle" },
    ]);
  });
});

describe("lieu : plans enregistrés", () => {
  const b = createBuilding("Mairie");
  b.site = {
    banId: "69381_1",
    location: [LON, LAT],
    fetchedAt: b.metadata.createdAt,
    footprints,
    facts: [],
  };
  b.levels.push(createLevel("RDC", 0));

  it("reste valide avec un lieu et sans plan", () => {
    expect(validateBuilding(b).ok).toBe(true);
    expect(hasDrawing(b)).toBe(false);
  });

  it("retrouve une adresse déjà enregistrée", () => {
    expect(findPlanAtAddress([b], "69381_1", [0, 0])?.name).toBe("Mairie");
    expect(findPlanAtAddress([b], "autre", [LON, LAT + 0.00005])?.name).toBe("Mairie");
    expect(findPlanAtAddress([b], "autre", [LON, LAT + 0.01])).toBeUndefined();
  });
});
