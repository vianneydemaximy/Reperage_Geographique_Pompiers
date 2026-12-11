import { describe, expect, it } from "vitest";
import {
  classifyBlob,
  pickMarker,
  cleanOcrText,
  findLevelLabel,
  mergeCollinear,
  MockPlanSource,
  ocrLinesToLabels,
  orderQuad,
  PlanSourceRegistry,
  rectifiedSize,
  whiteBalance,
} from "../src";

describe("géométrie", () => {
  it("ordonne les coins quel que soit l'ordre d'entrée", () => {
    expect(
      orderQuad([
        [100, 90],
        [0, 0],
        [0, 100],
        [110, 5],
      ]),
    ).toEqual([
      [0, 0],
      [110, 5],
      [100, 90],
      [0, 100],
    ]);
  });

  it("taille redressée plafonnée en conservant les proportions", () => {
    const s = rectifiedSize(
      [
        [0, 0],
        [4000, 0],
        [4000, 2000],
        [0, 2000],
      ],
      2000,
    );
    expect(s).toEqual({ width: 2000, height: 1000 });
  });
});

describe("murs : fusion des segments", () => {
  it("fusionne deux segments horizontaux alignés et proches", () => {
    const merged = mergeCollinear(
      [
        { a: [0, 10], b: [50, 10], thickness: 3, confidence: 0.5 },
        { a: [52, 11], b: [100, 11], thickness: 4, confidence: 0.7 },
        { a: [0, 80], b: [100, 80], thickness: 3, confidence: 0.5 },
      ].map((s) => ({ ...s, a: s.a as [number, number], b: s.b as [number, number] })),
      5,
    );
    // Les deux premiers (y = 10 et 11, écart 2 px) fusionnent : 2 murs attendus.
    expect(merged).toHaveLength(2);
    const top = merged.find((m) => m.a[1] < 50)!;
    expect(top.a[0]).toBe(0);
    expect(top.b[0]).toBe(100);
    expect(top.thickness).toBe(4);
  });
});

describe("couleurs : classification des blobs", () => {
  const blob = (w: number, h: number, fill = 0.9, touchesBorder = false) => ({
    x: 10,
    y: 10,
    w,
    h,
    area: w * h * fill,
    polygon: [],
    touchesBorder,
  });
  it("pictogramme vert compact → issue de secours", () => {
    expect(classifyBlob("green", blob(30, 20), 2000).kind).toBe("exit");
  });
  it("bande verte allongée → cheminement", () => {
    expect(classifyBlob("green", blob(600, 40, 0.8), 2000).kind).toBe("route");
  });
  it("bandeau vert de titre touchant le bord → ignoré", () => {
    expect(classifyBlob("green", blob(1900, 300, 1, true), 2000).kind).toBe("ignore");
  });
  it("pictogramme rouge compact → équipement", () => {
    expect(classifyBlob("red", blob(25, 25), 2000).kind).toBe("equipment");
  });
  it("grand aplat rouge → ignoré", () => {
    expect(classifyBlob("red", blob(800, 100), 2000).kind).toBe("ignore");
  });
});

describe("OCR : post-traitement", () => {
  it("nettoie et filtre le bruit", () => {
    expect(cleanOcrText("  BUREAU   DIRECTION ")).toBe("BUREAU DIRECTION");
    expect(cleanOcrText("|~ ;")).toBeNull();
    expect(cleanOcrText("a")).toBeNull();
    expect(cleanOcrText("Plan")).toBeNull();
    expect(cleanOcrText("2104")).toBe("2104");
  });

  it("convertit les lignes en étiquettes à l'échelle", () => {
    const labels = ocrLinesToLabels(
      [
        { text: "OPEN SPACE", confidence: 90, bbox: { x0: 100, y0: 50, x1: 300, y1: 70 } },
        { text: "x#", confidence: 20, bbox: { x0: 0, y0: 0, x1: 5, y1: 5 } },
      ],
      { scale: 0.5 },
    );
    expect(labels).toHaveLength(1);
    const l = labels[0]!;
    expect(l.kind === "label" && l.position).toEqual([100, 30]);
    expect(l.kind === "label" && l.height).toBe(10);
  });

  it("fusionne un nom de pièce écrit sur deux lignes et filtre les fragments", () => {
    const labels = ocrLinesToLabels([
      { text: "BUREAU", confidence: 96, bbox: { x0: 100, y0: 100, x1: 160, y1: 112 } },
      { text: "DIRECTION", confidence: 96, bbox: { x0: 90, y0: 116, x1: 172, y1: 128 } },
      { text: "OPEN SPACE", confidence: 95, bbox: { x0: 400, y0: 100, x1: 500, y1: 112 } },
      { text: "WE", confidence: 67, bbox: { x0: 600, y0: 300, x1: 620, y1: 310 } },
    ]);
    expect(labels.map((l) => (l.kind === "label" ? l.text : ""))).toEqual([
      "BUREAU DIRECTION",
      "OPEN SPACE",
    ]);
  });

  it("trouve le libellé du niveau", () => {
    const res = findLevelLabel([
      { text: "BUREAU", confidence: 90, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } },
      { text: "1ER ETAGE", confidence: 90, bbox: { x0: 0, y0: 0, x1: 10, y1: 14 } },
    ]);
    expect(res).toEqual({ label: "1ER ETAGE", order: 1 });
  });
});

describe("prétraitement pur JS", () => {
  it("balance des blancs : un papier jaunâtre redevient blanc", () => {
    const n = 100;
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) data.set([230, 220, 160, 255], i * 4);
    const out = whiteBalance({ width: 10, height: 10, data });
    expect(Array.from(out.data.slice(0, 3))).toEqual([255, 255, 255]);
  });
});

describe("PlanSource", () => {
  it("source factice disponible et emprise renvoyée", async () => {
    const reg = new PlanSourceRegistry();
    reg.register(new MockPlanSource());
    const [src] = await reg.available();
    expect(src?.id).toBe("mock");
    const fp = await src!.getFootprint({ address: "6 rue Gutenberg" });
    expect(fp?.footprint).toHaveLength(4);
  });
});

describe("pastille « Vous êtes ici »", () => {
  it("garde la plus grande forme bleue si elle domine les autres", () => {
    expect(pickMarker([{ area: 900 }, { area: 200 }, { area: 180 }])).toEqual({ area: 900 });
    expect(pickMarker([{ area: 400 }])).toEqual({ area: 400 });
  });
  it("aucune pastille si des pictogrammes bleus sont de même taille", () => {
    expect(pickMarker([{ area: 400 }, { area: 380 }, { area: 350 }])).toBeNull();
    expect(pickMarker([])).toBeNull();
  });
});
