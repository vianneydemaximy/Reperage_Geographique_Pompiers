import { describe, expect, it } from "vitest";
import {
  dihedral,
  groupSymbols,
  patchSimilarity,
  symbolBox,
  symbolPatch,
} from "../src/steps/symbols";
import type { Point } from "@reperage/plan-schema";
import type { RasterImage } from "../src/types";

/** Image blanche avec des pictogrammes rouges dessinés à la main. */
function canvas(w: number, h: number): RasterImage {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
}
function px(img: RasterImage, x: number, y: number, [r, g, b]: [number, number, number]) {
  const k = (y * img.width + x) * 4;
  img.data[k] = r;
  img.data[k + 1] = g;
  img.data[k + 2] = b;
}
const RED: [number, number, number] = [200, 30, 40];
const WHITE: [number, number, number] = [250, 250, 250];

/** « Porte » : carré rouge, barre blanche à gauche (ou à droite si `mirror`). */
function door(img: RasterImage, cx: number, cy: number, mirror = false) {
  for (let y = -10; y < 10; y++)
    for (let x = -10; x < 10; x++) {
      const bar = (mirror ? x > 2 && x < 7 : x > -7 && x < -2) && y > -7 && y < 7;
      px(img, cx + x, cy + y, bar ? WHITE : RED);
    }
}
/** « Baie » : carré rouge, disque blanc au centre. */
function bay(img: RasterImage, cx: number, cy: number) {
  for (let y = -10; y < 10; y++)
    for (let x = -10; x < 10; x++) px(img, cx + x, cy + y, x * x + y * y < 64 ? WHITE : RED);
}

describe("regroupement des pictogrammes", () => {
  it("le cadre suit le pictogramme coloré", () => {
    const img = canvas(80, 80);
    door(img, 40, 40);
    const b = symbolBox(img, [41, 39], 20);
    expect(b.w).toBeGreaterThan(19);
    expect(b.w).toBeLessThan(25);
    expect(b.x + b.w / 2).toBeCloseTo(40, 0);
  });

  it("un pictogramme ressemble à sa version miroir grâce aux symétries", () => {
    const img = canvas(120, 60);
    door(img, 30, 30);
    door(img, 90, 30, true);
    const a = symbolPatch(img, symbolBox(img, [30, 30], 20));
    const b = symbolPatch(img, symbolBox(img, [90, 30], 20));
    expect(patchSimilarity(a, b)).toBeLessThan(0.5);
    expect(patchSimilarity(a, dihedral(b))).toBeGreaterThan(0.8);
  });

  it("portes (dont une retournée) et baies forment deux groupes", () => {
    const img = canvas(400, 80);
    const centers: Point[] = [];
    [40, 100, 160].forEach((x, i) => {
      door(img, x, 40, i === 1);
      centers.push([x, 40]);
    });
    [240, 320].forEach((x) => {
      bay(img, x, 40);
      centers.push([x, 40]);
    });
    expect(groupSymbols(img, centers, 20)).toEqual([
      [0, 1, 2],
      [3, 4],
    ]);
  });
});
