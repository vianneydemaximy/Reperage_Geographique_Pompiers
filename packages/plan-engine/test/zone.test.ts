/**
 * Zone du dessin : un panneau synthétique (cadre + légende + plan) doit être
 * resserré sur le plan ; un plan déjà seul ne doit pas être recadré.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOpenCv, runFullPipeline, type Quad, type RasterImage } from "../src/node";
import { decodeWithSharp } from "../scripts/run-plans-lib";
import type { CV } from "../src/cv/opencv";
import { detectDrawingZone, refineToDrawing } from "../src/steps/zone";

let cv: CV;
beforeAll(async () => {
  cv = (await loadOpenCv()).cv;
}, 60_000);

const W = 640;
const H = 480;
const DARK: [number, number, number] = [30, 30, 30];

function canvas() {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, rgb = DARK) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(W, x1); x++)
        data.set([...rgb, 255], (y * W + x) * 4);
  };
  const box = (x0: number, y0: number, x1: number, y1: number, t: number) => {
    fill(x0, y0, x1, y0 + t);
    fill(x0, y1 - t, x1, y1);
    fill(x0, y0, x0 + t, y1);
    fill(x1 - t, y0, x1, y1);
  };
  return { img: { width: W, height: H, data } as RasterImage, fill, box };
}

/** Le plan : contour épais et cloisons, de (260,80) à (580,400). */
function drawPlan(c: ReturnType<typeof canvas>) {
  c.box(260, 80, 580, 400, 7);
  c.fill(366, 80, 372, 400);
  c.fill(472, 80, 478, 400);
  c.fill(260, 240, 580, 246);
}

describe("zone du dessin", () => {
  it("écarte le cadre et la légende, garde tout le plan", () => {
    const c = canvas();
    c.box(0, 0, W, H, 16); // cadre du panneau, collé aux bords
    for (const y of [50, 160, 270]) c.box(40, y, 200, y + 90, 3); // encadrés de la légende
    drawPlan(c);

    const zone = detectDrawingZone(cv, c.img);
    expect(zone).not.toBeNull();
    const [x, y, w, h] = zone!.rect;
    expect(x).toBeGreaterThan(215); // la légende (x ≤ 200) est dehors
    expect(x).toBeLessThanOrEqual(260);
    expect(y).toBeLessThanOrEqual(80);
    expect(x + w).toBeGreaterThanOrEqual(580);
    expect(y + h).toBeGreaterThanOrEqual(400);
    expect(x + w).toBeLessThan(W - 16); // le cadre est dehors
  });

  it("ne recadre pas un plan déjà seul dans l'image", () => {
    const c = canvas();
    c.box(8, 8, W - 8, H - 8, 7);
    c.fill(W / 2, 8, W / 2 + 6, H - 8);
    expect(detectDrawingZone(cv, c.img)).toBeNull();
  });

  it("renvoie les coins du dessin dans l'image d'origine", () => {
    const c = canvas();
    c.box(0, 0, W, H, 16);
    for (const y of [50, 160, 270]) c.box(40, y, 200, y + 90, 3);
    drawPlan(c);
    const panel: Quad = [
      [0, 0],
      [W - 1, 0],
      [W - 1, H - 1],
      [0, H - 1],
    ];
    const quad = refineToDrawing(cv, c.img, panel);
    expect(quad).not.toBeNull();
    const [tl, tr, br, bl] = quad!;
    expect(tl[0]).toBeGreaterThan(215);
    expect(tl[0]).toBeLessThanOrEqual(262);
    expect(tr[0]).toBeGreaterThanOrEqual(578);
    expect(br[1]).toBeGreaterThanOrEqual(398);
    expect(bl[1]).toBeGreaterThanOrEqual(398);
  });
});

/**
 * Photos de l'école où le panneau entier est détecté (cadre, titre, légende) :
 * avant le recadrage sur le dessin, la légende ajoutait 7 à 10 « équipements »
 * (13 à 22 au lieu de 5 à 12).
 */
describe("jeu de test ECE : la légende n'est plus analysée", () => {
  const dir = fileURLToPath(new URL("../../../plans-ece/", import.meta.url));
  for (const n of ["02", "03", "09", "11", "16", "21"]) {
    const file = `${dir}E3-sous-sol/ece-eiffel3-n1-photo${n}.jpg`;
    it.skipIf(!existsSync(file))(`photo ${n} : au plus 13 équipements`, async () => {
      const res = runFullPipeline(cv, await decodeWithSharp(file));
      const equipment = res.elements.filter((e) => e.kind === "equipment").length;
      expect(equipment).toBeLessThanOrEqual(13);
    });
  }
});
