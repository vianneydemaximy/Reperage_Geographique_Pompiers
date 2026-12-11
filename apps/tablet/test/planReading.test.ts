import { describe, expect, it } from "vitest";
import {
  READ_MAX_SIDE,
  answerToDrawing,
  answerToWalls,
  applyHomography,
  answerToDoors,
  cutWallsAtDoors,
  doorGap,
  mergeDoors,
  wholeImage,
  zoneCrop,
  type ReadWall,
  type SentImage,
} from "../src/domain/planReading";

const plain = (width: number, height: number, scale = 1): SentImage => ({
  width,
  height,
  scale,
  offset: [0, 0],
});

describe("lecture du plan en ligne (ADR 0029)", () => {
  it("réduit la photo entière sous la limite de l'API", () => {
    const sent = wholeImage(3000, 2250);
    expect(sent.width).toBe(READ_MAX_SIDE);
    expect(sent.scale * 3000).toBeCloseTo(READ_MAX_SIDE);
    expect(wholeImage(1000, 800).scale).toBe(1);
  });

  it("recadre la zone avec une marge, agrandie au plus 2 fois", () => {
    const crop = zoneCrop(
      [
        [1000, 500],
        [1500, 500],
        [1500, 1500],
        [1000, 1500],
      ],
      3000,
      2250,
    );
    expect(crop.offset).toEqual([960, 460]);
    expect(crop.scale).toBeCloseTo(READ_MAX_SIDE / 1080);
    expect(crop.height).toBe(READ_MAX_SIDE);
    const tiny = zoneCrop(
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ],
      3000,
      2250,
    );
    expect(tiny.scale).toBe(2);
  });

  it("ramène le rectangle dans l'image de travail", () => {
    const sent = wholeImage(3000, 2250);
    const quad = answerToDrawing({ found: true, x0: 400, y0: 200, x1: 1200, y1: 900 }, sent);
    expect(quad).not.toBeNull();
    const [[x0, y0], , [x1, y1]] = quad!;
    expect(x0).toBeCloseTo(400 / sent.scale);
    expect(y0).toBeCloseTo(200 / sent.scale);
    expect(x1).toBeCloseTo(1200 / sent.scale);
    expect(y1).toBeCloseTo(900 / sent.scale);
  });

  it("remet dans l'ordre et borne les coordonnées", () => {
    const quad = answerToDrawing(
      { found: true, x0: 1300, y0: 900, x1: -20, y1: 100 },
      plain(1000, 800),
    );
    expect(quad).toEqual([
      [0, 100],
      [1000, 100],
      [1000, 800],
      [0, 800],
    ]);
  });

  it("refuse une réponse absente ou invraisemblable", () => {
    const sent = plain(1000, 800);
    expect(answerToDrawing(null, sent)).toBeNull();
    expect(answerToDrawing({ found: false, x0: 0, y0: 0, x1: 500, y1: 500 }, sent)).toBeNull();
    // Trop petit (< 4 %) puis toute l'image (> 95 %).
    expect(answerToDrawing({ found: true, x0: 0, y0: 0, x1: 100, y1: 100 }, sent)).toBeNull();
    expect(answerToDrawing({ found: true, x0: 0, y0: 0, x1: 1000, y1: 800 }, sent)).toBeNull();
  });

  it("ramène les murs du recadrage dans l'image de travail et écarte les aberrants", () => {
    const sent: SentImage = { width: 1000, height: 800, scale: 2, offset: [300, 100] };
    const walls = answerToWalls(
      {
        walls: [
          { x1: 100, y1: 100, x2: 600, y2: 100, kind: "exterieur" },
          { x1: 200, y1: 100, x2: 200, y2: 400, kind: "cloison" },
          { x1: 300, y1: 300, x2: 302, y2: 301, kind: "cloison" }, // trop court
          { x1: 900, y1: 100, x2: 1400, y2: 100, kind: "cloison" }, // hors image
        ],
      },
      sent,
    );
    expect(walls).toEqual([
      { a: [350, 150], b: [600, 150], exterior: true },
      { a: [400, 150], b: [400, 300], exterior: false },
    ]);
    expect(answerToWalls({ walls: [] }, sent)).toEqual([]);
    expect(answerToWalls(null, sent)).toEqual([]);
  });

  it("applique l'homographie (identité et translation)", () => {
    expect(applyHomography([1, 0, 0, 0, 1, 0, 0, 0, 1], [3, 4])).toEqual([3, 4]);
    expect(applyHomography([1, 0, 10, 0, 1, -5, 0, 0, 1], [3, 4])).toEqual([13, -1]);
  });

  it("ouvre un mur fermé là où une porte est détectée", () => {
    const wall: ReadWall = { a: [0, 0], b: [100, 0], exterior: false };
    const cut = cutWallsAtDoors([wall], [{ position: [50, 2], width: 20, angle: 0 }], 6);
    expect(cut).toEqual([
      { a: [0, 0], b: [40, 0], exterior: false },
      { a: [60, 0], b: [100, 0], exterior: false },
    ]);
    // Porte perpendiculaire ou loin du mur : le mur reste entier.
    expect(
      cutWallsAtDoors([wall], [{ position: [50, 0], width: 20, angle: Math.PI / 2 }], 6),
    ).toEqual([wall]);
    expect(cutWallsAtDoors([wall], [{ position: [50, 30], width: 20, angle: 0 }], 6)).toEqual([
      wall,
    ]);
  });
  it("lit les portes du recadrage et écarte les baies invraisemblables", () => {
    const sent: SentImage = { width: 1000, height: 800, scale: 2, offset: [300, 100] };
    const doors = answerToDoors(
      {
        walls: [],
        doors: [
          { x1: 100, y1: 100, x2: 120, y2: 100 },
          { x1: 100, y1: 100, x2: 101, y2: 100 }, // trop étroite
          { x1: 100, y1: 100, x2: 300, y2: 100 }, // trop large
        ],
      },
      sent,
    );
    expect(doors).toEqual([{ a: [350, 150], b: [360, 150] }]);
    const gap = doorGap(doors[0]!);
    expect(gap.position).toEqual([355, 150]);
    expect(gap.width).toBe(10);
    expect(gap.angle).toBe(0);
  });

  it("garde les portes lues et les portes locales qui ne les doublent pas", () => {
    const read = [{ position: [100, 100] as [number, number], width: 20, angle: 0 }];
    const near = { position: [110, 100] as [number, number], width: 18, angle: 0 };
    const far = { position: [400, 100] as [number, number], width: 18, angle: 0 };
    expect(mergeDoors(read, [near, far])).toEqual([...read, far]);
  });
});
