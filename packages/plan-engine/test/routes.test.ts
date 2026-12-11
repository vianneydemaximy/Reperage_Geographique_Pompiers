import { describe, expect, it } from "vitest";
import { routeCoverage } from "../src/steps/routes";
import type { RasterImage } from "../src/types";

/** Image papier gris clair ; `paint` colore un rectangle. */
function image(w: number, h: number) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([235, 233, 230, 255], i * 4);
  const img: RasterImage = { width: w, height: h, data };
  return {
    img,
    paint(x: number, y: number, rw: number, rh: number, rgb: [number, number, number]) {
      for (let j = y; j < y + rh; j++)
        for (let i = x; i < x + rw; i++) data.set([...rgb, 255], (j * w + i) * 4);
    },
  };
}

const PALE_GREEN: [number, number, number] = [196, 222, 200];
const DARK_GREEN: [number, number, number] = [20, 110, 50];

describe("cheminements", () => {
  it("la zone qui contient les couloirs vert pâle les couvre, la légende non", () => {
    const { img, paint } = image(400, 300);
    paint(60, 140, 200, 20, PALE_GREEN); // couloir
    paint(150, 60, 20, 180, PALE_GREEN); // couloir
    paint(320, 50, 30, 30, DARK_GREEN); // pictogramme de la légende
    const cover = routeCoverage(img)!;
    expect(cover).toBeDefined();
    expect(cover([40, 40, 240, 220])).toBeGreaterThan(0.95);
    expect(cover([300, 20, 90, 120])).toBe(0);
  });

  it("pas de cheminement, ou seulement un bandeau de titre : pas de contrôle", () => {
    const blank = image(400, 300);
    expect(routeCoverage(blank.img)).toBeUndefined();
    const banner = image(400, 300);
    banner.paint(0, 10, 400, 30, PALE_GREEN);
    expect(routeCoverage(banner.img)).toBeUndefined();
  });
});
