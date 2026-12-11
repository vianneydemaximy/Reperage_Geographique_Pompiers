import { createAutoElement, type Point } from "@reperage/plan-schema";
import { describe, expect, it } from "vitest";
import { focusOnRoutes } from "../src/steps/focus";
import { isSignPanel } from "../src/steps/colors";
import { mainClusters } from "../src/steps/routes";

const wall = (a: Point, b: Point) =>
  createAutoElement({ kind: "wall", points: [a, b], thickness: 4 }, 0.9);
const SIZE = { width: 1000, height: 800 };
/** Couloir horizontal au milieu de l'image. */
const corridor: Point[] = Array.from({ length: 20 }, (_, i) => [300 + i * 20, 400]);

/** Séparateur entre la colonne des consignes et le dessin. */
const column = wall([240, 20], [240, 780]);

describe("recentrage sur les cheminements", () => {
  it("garde les murs du couloir et ceux qui s'y raccordent, pas la légende", () => {
    const along = wall([300, 420], [700, 420]);
    const wing = wall([700, 420], [700, 650]); // loin du couloir mais raccordé
    const legend = wall([60, 80], [200, 80]);
    expect(focusOnRoutes([column, along, wing, legend], corridor, SIZE)).toEqual([along, wing]);
  });

  it("écarte le cadre du panneau et garde une façade en biais", () => {
    const along = wall([300, 420], [700, 420]);
    const frame = wall([20, 430], [980, 430]);
    const roof = wall([720, 330], [790, 290]);
    expect(focusOnRoutes([column, along, frame, roof], corridor, SIZE)).toEqual([along, roof]);
  });

  it("ne filtre rien si presque aucun mur n'est près des cheminements", () => {
    const walls = [wall([10, 10], [100, 10]), wall([10, 60], [100, 60])];
    expect(focusOnRoutes([column, ...walls], corridor, SIZE)).toEqual([column, ...walls]);
  });

  it("ne filtre rien sur un plan sans colonnes (recadré, ou affiche à plusieurs étages)", () => {
    const walls = [wall([300, 420], [700, 420]), wall([60, 80], [200, 80])];
    expect(focusOnRoutes(walls, corridor, SIZE)).toEqual(walls);
  });

  it("ne retient que les amas d'une taille suffisante", () => {
    expect(mainClusters([...corridor, [50, 50]], 30, 0.2)).toEqual(corridor);
  });
});

describe("panneau ou flèche", () => {
  const W = 20;
  const box = { x: 0, y: 0, w: W, h: W };
  const mask = (on: (x: number, y: number) => boolean) =>
    Uint8Array.from({ length: W * W }, (_, p) => (on(p % W, Math.floor(p / W)) ? 255 : 0));

  it("un carré au dessin central est un panneau", () => {
    const sign = mask((x, y) => !(x > 6 && x < 13 && y > 4 && y < 15));
    expect(isSignPanel(sign, W, box)).toBe(true);
  });

  it("une flèche laisse les coins de son cadre vides", () => {
    const arrow = mask((x, y) => (y < 10 ? Math.abs(x - 9.5) <= y : Math.abs(x - 9.5) < 4));
    expect(isSignPanel(arrow, W, box)).toBe(false);
  });
});
