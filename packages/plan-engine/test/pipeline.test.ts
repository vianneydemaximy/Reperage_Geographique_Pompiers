/**
 * Tests OpenCV : image synthétique + non-régression sur les photos réelles de plans/.
 * Les seuils sont volontairement prudents : ils détectent les régressions
 * grossières, la qualité fine est mesurée par ml/eval.
 */
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { analyze, loadOpenCv, runFullPipeline, type RasterImage } from "../src/node";
import type { CV } from "../src/cv/opencv";
import { decodeWithSharp } from "../scripts/run-plans-lib";

let cv: CV;
beforeAll(async () => {
  cv = (await loadOpenCv()).cv;
}, 60_000);

/** Image blanche avec un rectangle noir (murs), un carré vert et un carré rouge. */
function syntheticPlan(): RasterImage {
  const w = 800;
  const h = 600;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) data.set([...rgb, 255], (y * w + x) * 4);
  };
  const black: [number, number, number] = [20, 20, 20];
  fill(100, 100, 700, 106, black); // haut
  fill(100, 494, 700, 500, black); // bas
  fill(100, 100, 106, 500, black); // gauche
  fill(694, 100, 700, 500, black); // droite
  fill(400, 100, 406, 300, black); // cloison
  fill(200, 300, 230, 320, [0, 150, 70]); // pictogramme sortie (vert)
  fill(500, 200, 520, 220, [210, 20, 30]); // extincteur (rouge)
  return { width: w, height: h, data };
}

describe("pipeline sur image synthétique", () => {
  it("trouve murs, issue et équipement", () => {
    const res = analyze(cv, syntheticPlan());
    const count = (k: string) => res.elements.filter((e) => e.kind === k).length;
    expect(count("wall")).toBeGreaterThanOrEqual(5);
    expect(count("wall")).toBeLessThanOrEqual(8);
    expect(count("emergencyExit")).toBe(1);
    expect(count("equipment")).toBe(1);
    expect(count("door")).toBe(0);
    expect(res.timings.map((t) => t.step)).toEqual(["walls", "doors", "colors", "zone"]);
  });
});

const plan = (f: string) => fileURLToPath(new URL(`../../../plans/${f}`, import.meta.url));

describe.skipIf(!existsSync(plan("R.jpg")))("non-régression sur plans/", () => {
  it("R.jpg (Costco) : issues, matériel, « Vous êtes ici », < 10 s", async () => {
    const res = runFullPipeline(cv, await decodeWithSharp(plan("R.jpg")));
    const count = (k: string) => res.elements.filter((e) => e.kind === k).length;
    expect(res.cornerConfidence).toBeGreaterThan(0.5);
    expect(count("emergencyExit")).toBeGreaterThanOrEqual(15);
    expect(count("equipment")).toBeGreaterThanOrEqual(30);
    expect(count("youAreHere")).toBe(1);
    expect(count("wall")).toBeGreaterThan(100);
    // Garde-fou contre l'explosion des faux positifs (15 portes mesurées au 4 déc.).
    expect(count("door")).toBeLessThanOrEqual(30);
    expect(res.elements.filter((e) => e.kind === "door").every((e) => e.confidence <= 0.6)).toBe(
      true,
    );
    expect(res.totalMs).toBeLessThan(10_000);
  }, 60_000);

  it("plan-evacuation-incendie-2.jpg : cheminement vert et matériel rouge", async () => {
    const res = runFullPipeline(cv, await decodeWithSharp(plan("plan-evacuation-incendie-2.jpg")));
    const count = (k: string) => res.elements.filter((e) => e.kind === k).length;
    expect(count("evacuationRoute")).toBeGreaterThanOrEqual(1);
    expect(count("equipment")).toBeGreaterThanOrEqual(3);
    expect(count("wall")).toBeGreaterThan(20);
  }, 60_000);

  it("Building-graphics (Belgique) : coins du cadre détectés", async () => {
    const img = await decodeWithSharp(
      plan("Building-graphics-Signaletique-Securite-Plan-Secours-08.jpg"),
    );
    const res = runFullPipeline(cv, img);
    expect(res.cornerConfidence).toBeGreaterThan(0.6);
    // Le cadre n'occupe pas toute la photo : les coins doivent être à l'intérieur.
    const [tl, , br] = res.corners;
    expect(tl[0]).toBeGreaterThan(30);
    expect(br[1]).toBeLessThan(img.height - 100);
  }, 60_000);
});

// Jeu de test de l'école (PRD A4, ADR 0008) : ignoré tant que plans-ece/ ne contient pas de photo.
const eceDir = fileURLToPath(new URL("../../../plans-ece/", import.meta.url));
const ecePhotos = existsSync(eceDir)
  ? readdirSync(eceDir).filter((f) => /^ece-.*\.(jpe?g|png|webp)$/i.test(f))
  : [];

describe.skipIf(ecePhotos.length === 0)("jeu de test ECE (T-01, ENF-2)", () => {
  it.each(ecePhotos)(
    "%s : premier plan en moins de 10 s",
    async (f) => {
      const res = runFullPipeline(cv, await decodeWithSharp(`${eceDir}${f}`));
      expect(res.totalMs).toBeLessThan(10_000);
      expect(res.elements.length).toBeGreaterThan(0);
    },
    60_000,
  );
});
