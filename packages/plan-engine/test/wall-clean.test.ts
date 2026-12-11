import { describe, expect, it } from "vitest";
import type { Point } from "@reperage/plan-schema";
import {
  cleanWalls,
  dominantThickness,
  findCombs,
  flankDensity,
  leaderLines,
  type BinaryMask,
  type WallSegment,
} from "../src/steps/wall-clean";

/** Masque vide W×H ; `fill` noircit un rectangle (traits sombres = 255). */
function mask(
  w: number,
  h: number,
): BinaryMask & { fill(x: number, y: number, rw: number, rh: number): void } {
  const data = new Uint8Array(w * h);
  return {
    width: w,
    height: h,
    data,
    fill(x, y, rw, rh) {
      for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) data[j * w + i] = 255;
    },
  };
}
const seg = (a: Point, b: Point, thickness = 4): WallSegment => ({
  a,
  b,
  thickness,
  confidence: 0.8,
});

describe("nettoyage des murs", () => {
  it("un mur seul a du blanc des deux côtés", () => {
    const m = mask(200, 100);
    m.fill(20, 48, 160, 4);
    const [d1, d2] = flankDensity(m, seg([20, 50], [180, 50]), 4);
    expect(Math.max(d1, d2)).toBe(0);
  });

  it("un trait qui barre du texte est encombré des deux côtés", () => {
    const m = mask(200, 100);
    m.fill(20, 49, 100, 2); // le trait
    for (let x = 22; x < 120; x += 5) m.fill(x, 42, 2, 16); // « lettres » qui le traversent
    const [d1, d2] = flankDensity(m, seg([20, 50], [120, 50], 2), 4);
    expect(Math.min(d1, d2)).toBeGreaterThan(0.3);
  });

  it("une ligne parallèle voisine (mur doublé) ne compte pas comme encombrement", () => {
    const m = mask(200, 100);
    m.fill(20, 48, 160, 4);
    m.fill(20, 56, 160, 2); // second trait, parallèle, d'un côté
    for (let x = 22; x < 180; x += 5) m.fill(x, 40, 2, 7); // hachures de l'autre côté
    const s = seg([20, 50], [180, 50]);
    expect(Math.min(...flankDensity(m, s, 4))).toBeLessThan(0.1);
    expect(Math.min(...flankDensity(m, s, 4, false))).toBeGreaterThan(0.3);
  });

  it("épaisseur dominante = médiane pondérée par la longueur", () => {
    expect(dominantThickness([seg([0, 0], [100, 0], 5), seg([0, 10], [10, 10], 2)])).toBe(5);
  });

  it("des traits courts, parallèles et réguliers forment un peigne ; des murs espacés non", () => {
    const L = 20;
    const stalls = [0, 1, 2, 3].map((k) => seg([100 + k * 18, 50], [100 + k * 18, 80], 3));
    const rooms = [0, 1, 2].map((k) => seg([300 + k * 60, 0], [300 + k * 60, 30], 3));
    expect([...findCombs([...stalls, ...rooms], L)].sort()).toEqual([0, 1, 2, 3]);
  });

  it("des bureaux aussi larges que profonds ne sont pas un peigne, même serrés", () => {
    const L = 40;
    // Cloisons de 36 px espacées de 34 px (< 1 L) : bureaux sur une affiche où le plan est petit.
    const offices = [0, 1, 2, 3].map((k) => seg([100 + 34 * k, 0], [100 + 34 * k, 36]));
    expect(findCombs(offices, L).size).toBe(0);
    // Marches : mêmes traits, mais serrés par rapport à leur longueur.
    const steps = [0, 1, 2, 3].map((k) => seg([100 + 10 * k, 0], [100 + 10 * k, 36]));
    expect(findCombs(steps, L).size).toBe(4);
  });

  it("un trait incliné n'est pas jugé encombré par sa propre pente", () => {
    // Façade inclinée de 8 px sur 160 : décrite comme horizontale, elle occupe 12 px en travers.
    const m = mask(200, 100);
    for (let x = 20; x < 180; x++) {
      const y = 44 + Math.round(((x - 20) * 8) / 160);
      m.fill(x, y, 1, 4);
    }
    const s = seg([20, 50], [180, 50], 4);
    const without = flankDensity(m, s, 6);
    const withSpan = flankDensity(m, { ...s, span: 4 + 8 }, 6);
    expect(Math.max(...without)).toBeGreaterThan(0.1);
    expect(Math.max(...withSpan)).toBe(0);
  });

  it("garde un long mur même encombré, écarte un trait fin et court", () => {
    const m = mask(400, 100);
    m.fill(10, 48, 380, 4);
    for (let x = 12; x < 390; x += 5) m.fill(x, 40, 2, 20); // escalier des deux côtés
    m.fill(50, 80, 30, 1);
    const L = 20;
    const long = seg([10, 50], [390, 50]);
    const thin = seg([50, 80], [80, 80], 1);
    const { kept, rejected } = cleanWalls([long, thin, seg([10, 10], [200, 10])], m, {
      minLength: L,
    });
    expect(kept).toContain(long);
    expect(rejected.find((r) => r.seg === thin)?.reason).toBe("thinShort");
  });

  it("le trait fin qui aboutit au « Vous êtes ici » est repéré, pas un mur épais", () => {
    const walls = [
      seg([100, 0], [100, 90], 2),
      seg([0, 100], [300, 100], 5),
      seg([0, 0], [300, 0], 5),
    ];
    expect([...leaderLines(walls, [100, 95], 20)]).toEqual([0]);
  });

  it("rend une cloison fine accrochée à un mur gardé ; un meuble fin qui flotte reste écarté", () => {
    const m = mask(400, 200);
    m.fill(10, 18, 380, 4); // façade épaisse
    m.fill(100, 22, 1, 60); // cloison fine accrochée à la façade
    m.fill(300, 120, 1, 30); // meuble fin, isolé dans la pièce
    const L = 20;
    const facade = seg([10, 20], [390, 20], 4);
    const wall2 = seg([10, 190], [390, 190], 4);
    const partition = seg([100, 22], [100, 82], 1);
    const furniture = seg([300, 120], [300, 150], 1);
    const { kept, rejected } = cleanWalls([facade, wall2, partition, furniture], m, {
      minLength: L,
    });
    expect(kept).toContain(partition);
    expect(rejected.find((r) => r.seg === furniture)?.reason).toBe("thinShort");
  });

  it("des cloisons de bureaux espacées d'une pièce ne sont pas un peigne", () => {
    const L = 20;
    const offices = [0, 1, 2, 3].map((k) => seg([100 + k * 22, 50], [100 + k * 22, 80], 2));
    expect(findCombs(offices, L).size).toBe(0);
  });
});
