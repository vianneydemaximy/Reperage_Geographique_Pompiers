/**
 * Portes : recherche pure des ouvertures entre murs colinéaires, puis
 * vérification sur une image synthétique (OpenCV).
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { CV } from "../src/cv/opencv";
import { analyze, loadOpenCv, type RasterImage } from "../src/node";
import {
  darkFraction,
  defaultDoorBounds,
  detectDoors,
  doorConfidence,
  findDoorGaps,
  MAX_DOOR_CONFIDENCE,
  type WallSegment,
} from "../src/steps/doors";
import { detectWalls } from "../src/steps/walls";

const seg = (ax: number, ay: number, bx: number, by: number, thickness = 4): WallSegment => ({
  a: [ax, ay],
  b: [bx, by],
  thickness,
});
const OPTS = { minWidth: 10, maxWidth: 40 };

describe("portes : ouvertures entre murs colinéaires (pur)", () => {
  it("ouverture de taille porte dans un mur horizontal → 1 porte (centre, largeur, angle)", () => {
    const gaps = findDoorGaps([seg(0, 100, 200, 100), seg(230, 101, 400, 101)], OPTS);
    expect(gaps).toHaveLength(1);
    const [g] = gaps;
    expect(g!.width).toBe(30);
    expect(g!.center[0]).toBeCloseTo(215);
    expect(g!.center[1]).toBeCloseTo(100.5);
    expect(g!.angle).toBe(0);
    expect(g!.axis).toBe("h");
  });

  it("mur vertical → angle PI/2", () => {
    const gaps = findDoorGaps([seg(50, 0, 50, 150), seg(50, 175, 50, 300)], OPTS);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.angle).toBeCloseTo(Math.PI / 2);
    expect(gaps[0]!.center).toEqual([50, 162.5]);
    expect(gaps[0]!.width).toBe(25);
  });

  it("ouverture minuscule → 0", () => {
    expect(findDoorGaps([seg(0, 100, 200, 100), seg(204, 100, 400, 100)], OPTS)).toHaveLength(0);
  });

  it("ouverture plus petite que 2 × l'épaisseur du mur → 0", () => {
    const thick = [seg(0, 100, 200, 100, 8), seg(214, 100, 400, 100, 8)];
    expect(findDoorGaps(thick, OPTS)).toHaveLength(0);
  });

  it("ouverture beaucoup plus longue qu'une porte → 0", () => {
    expect(findDoorGaps([seg(0, 100, 200, 100), seg(320, 100, 500, 100)], OPTS)).toHaveLength(0);
  });

  it("segments parallèles mais non colinéaires → 0", () => {
    expect(findDoorGaps([seg(0, 100, 200, 100), seg(230, 130, 400, 130)], OPTS)).toHaveLength(0);
  });

  it("segments perpendiculaires → 0", () => {
    expect(findDoorGaps([seg(0, 100, 200, 100), seg(230, 100, 230, 300)], OPTS)).toHaveLength(0);
  });

  it("mur perpendiculaire qui aboutit au milieu de l'ouverture (jonction) → 0", () => {
    const walls = [seg(0, 100, 200, 100), seg(230, 100, 400, 100), seg(215, 100, 215, 300)];
    expect(findDoorGaps(walls, OPTS)).toHaveLength(0);
  });

  it("mur perpendiculaire au bord de l'ouverture (porte près d'un angle) → conservée", () => {
    const walls = [seg(0, 100, 200, 100), seg(230, 100, 400, 100), seg(200, 100, 200, 300)];
    expect(findDoorGaps(walls, OPTS)).toHaveLength(1);
  });

  it("ouverture recouverte par un autre segment de la même ligne → 0", () => {
    const walls = [seg(0, 100, 200, 100), seg(230, 100, 400, 100), seg(190, 100, 240, 100)];
    expect(findDoorGaps(walls, OPTS)).toHaveLength(0);
  });

  it("murs encadrants trop courts (texte, mobilier) → 0", () => {
    expect(findDoorGaps([seg(0, 100, 8, 100), seg(38, 100, 400, 100)], OPTS)).toHaveLength(0);
  });

  it("mur en double trait : la baie présente dans les deux traits ne compte qu'une fois", () => {
    const walls = [
      seg(0, 100, 200, 100, 2),
      seg(230, 100, 400, 100, 2),
      seg(0, 108, 201, 108, 2),
      seg(229, 108, 400, 108, 2),
    ];
    const gaps = findDoorGaps(walls, OPTS);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.center[1]).toBeCloseTo(104);
  });

  it("ouverture trop près du bord de l'image → 0", () => {
    const walls = [seg(5, 0, 5, 150), seg(5, 175, 5, 300)];
    const opts = { ...OPTS, imageSize: { width: 500, height: 400 }, borderMargin: 10 };
    expect(findDoorGaps(walls, opts)).toHaveLength(0);
  });

  it("bornes par défaut relatives au côté de l'image", () => {
    expect(defaultDoorBounds(2000)).toEqual({ minWidth: 16, maxWidth: 70 });
    expect(defaultDoorBounds(500).minWidth).toBe(6);
  });

  it("confiance plafonnée à 0,6 (toujours « à vérifier »)", () => {
    const [g] = findDoorGaps([seg(0, 100, 200, 100), seg(230, 100, 400, 100)], OPTS);
    expect(doorConfidence(g!, 0)).toBeLessThanOrEqual(MAX_DOOR_CONFIDENCE);
    expect(doorConfidence(g!, 0)).toBeGreaterThan(doorConfidence(g!, 0.3));
  });

  it("fraction sombre : bande claire → 0, bande noire → 1", () => {
    const [g] = findDoorGaps([seg(0, 10, 20, 10), seg(32, 10, 60, 10)], OPTS);
    const cols = 64;
    const rows = 20;
    const white = { data: new Uint8Array(cols * rows), cols, rows };
    expect(darkFraction(white, g!)).toBe(0);
    const black = { data: new Uint8Array(cols * rows).fill(255), cols, rows };
    expect(darkFraction(black, g!)).toBe(1);
  });
});

let cv: CV;
beforeAll(async () => {
  cv = (await loadOpenCv()).cv;
}, 60_000);

/** Pièce 800 × 600 coupée par une cloison horizontale, avec ou sans baie de 20 px. */
function planWithPartition(withGap: boolean): RasterImage {
  const w = 800;
  const h = 600;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, v = 20) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) data.set([v, v, v, 255], (y * w + x) * 4);
  };
  fill(100, 100, 700, 106); // haut
  fill(100, 494, 700, 500); // bas
  fill(100, 100, 106, 500); // gauche
  fill(694, 100, 700, 500); // droite
  fill(250, 100, 256, 300); // cloison verticale (n'atteint pas la baie)
  fill(100, 300, 700, 306); // cloison horizontale
  if (withGap) fill(390, 300, 410, 306, 255); // baie blanche de 20 px
  return { width: w, height: h, data };
}

describe("portes : image synthétique (OpenCV)", () => {
  it("baie blanche dans une cloison → exactement 1 porte près de la baie", () => {
    const img = planWithPartition(true);
    const walls = detectWalls(cv, img);
    const doors = detectDoors(cv, img, walls);
    expect(doors).toHaveLength(1);
    const d = doors[0]!;
    if (d.kind !== "door") throw new Error("type inattendu");
    expect(Math.abs(d.position[0] - 400)).toBeLessThan(4);
    expect(Math.abs(d.position[1] - 303)).toBeLessThan(4);
    expect(Math.abs(d.width - 20)).toBeLessThan(4);
    expect(d.angle).toBe(0);
    expect(d.swing).toBe("unknown");
    expect(d.status).toBe("auto");
    expect(d.confidence).toBeLessThanOrEqual(0.6);
  });

  it("même plan sans baie → 0 porte", () => {
    const img = planWithPartition(false);
    expect(detectDoors(cv, img, detectWalls(cv, img))).toHaveLength(0);
  });

  it("baie bouchée par un trait sombre non détecté comme mur → rejetée par l'image", () => {
    const img = planWithPartition(true);
    const walls = detectWalls(cv, img);
    // Trait sombre fin dans la baie, ajouté APRÈS la détection des murs.
    for (let y = 302; y < 304; y++)
      for (let x = 390; x < 410; x++) img.data.set([20, 20, 20, 255], (y * img.width + x) * 4);
    expect(detectDoors(cv, img, walls)).toHaveLength(0);
  });

  it("analyze() chronomètre l'étape « doors » et peut la désactiver", () => {
    const img = planWithPartition(true);
    const on = analyze(cv, img);
    expect(on.timings.map((t) => t.step)).toEqual(["walls", "doors", "colors", "zone"]);
    expect(on.elements.filter((e) => e.kind === "door")).toHaveLength(1);
    const off = analyze(cv, img, { walls: true, doors: false, colors: false });
    expect(off.elements.some((e) => e.kind === "door")).toBe(false);
    expect(off.timings.map((t) => t.step)).toEqual(["walls", "zone"]);
  });
});
