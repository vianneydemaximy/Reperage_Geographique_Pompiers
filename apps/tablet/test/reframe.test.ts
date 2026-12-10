import {
  createLevel,
  createManualElement,
  type Level,
  type Matrix3,
  type SourceImage,
} from "@reperage/plan-schema";
import { describe, expect, it } from "vitest";
import { mergeDetections } from "../src/domain/editing";
import { reframeLevel, withDefaultScale } from "../src/domain/reframe";

/** Cadrage sans perspective : décalage (dx, dy) puis agrandissement `k`. */
const source = (dx: number, dy: number, k: number, imageId = "photo"): SourceImage => ({
  imageId,
  width: 2000,
  height: 1500,
  homography: [k, 0, -k * dx, 0, k, -k * dy, 0, 0, 1] as Matrix3,
  rectifiedImageId: "r",
  rectifiedWidth: 1000 * k,
  rectifiedHeight: 800 * k,
});

function levelWithExtinguisher(): Level {
  const level = createLevel("RDC", 0);
  level.source = source(100, 100, 1);
  level.scale = { metersPerPixel: 0.05, method: "manual", uncertainty: 0.05 };
  level.elements = [
    // Pixel (200, 100) du premier cadrage, soit le pixel (300, 200) de la photo.
    createManualElement({
      kind: "equipment",
      equipmentType: "fireExtinguisher",
      position: [10, 5],
    }),
  ];
  return level;
}

describe("recadrage", () => {
  it("même photo : les corrections restent au même endroit et à la même échelle réelle", () => {
    const { level, move } = reframeLevel(levelWithExtinguisher(), source(0, 0, 2));
    // Pixel (300, 200) de la photo, agrandi 2 fois : (600, 400) à 2,5 cm/px.
    expect(level.scale.metersPerPixel).toBeCloseTo(0.025);
    const el = level.elements[0]!;
    expect(el.kind === "equipment" && el.position[0]).toBeCloseTo(15);
    expect(el.kind === "equipment" && el.position[1]).toBeCloseTo(10);
    expect(move!([10, 5])[0]).toBeCloseTo(15);
  });

  it("autre photo : on repart sans corrections ni échelle", () => {
    const { level, move } = reframeLevel(levelWithExtinguisher(), source(0, 0, 1, "autre"));
    expect(move).toBeNull();
    expect(level.elements).toHaveLength(0);
    expect(level.scale.method).toBe("provisional");
  });
});

describe("échelle par défaut", () => {
  it("sans portes : le dessin est supposé mesurer 45 m dans sa plus grande longueur", () => {
    const level = createLevel("RDC", 0);
    level.source = { ...source(0, 0, 1), preprocessing: { drawingZone: [200, 0, 900, 700] } };
    const scaled = withDefaultScale(level);
    expect(scaled.scale.metersPerPixel).toBeCloseTo(45 / 900);
    expect(scaled.scale.method).toBe("provisional");
  });

  it("une échelle déjà réglée n'est pas touchée", () => {
    const level = levelWithExtinguisher();
    expect(withDefaultScale(level)).toBe(level);
  });
});

describe("nouvelle analyse", () => {
  it("ne redétecte pas par-dessus un élément déjà vérifié", () => {
    const level = levelWithExtinguisher();
    const again = createManualElement({
      kind: "equipment",
      equipmentType: "unknownFire",
      position: [10.2, 5],
      status: "auto",
    });
    expect(mergeDetections(level, [again], ["equipment"]).elements).toHaveLength(1);
  });
});
