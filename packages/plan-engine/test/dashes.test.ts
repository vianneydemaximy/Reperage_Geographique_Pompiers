import { describe, expect, it } from "vitest";
import { dashesFromLabels, drawLinks, linkDashes, mergeDashes } from "../src/steps/dashes";

/** Image d'étiquettes W×H ; `rect` pose une composante. */
function labels(w: number, h: number) {
  const data = new Int32Array(w * h);
  let n = 1;
  return {
    data,
    get n() {
      return n;
    },
    rect(x: number, y: number, rw: number, rh: number) {
      for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) data[j * w + i] = n;
      n++;
    },
  };
}

describe("murs en tirets", () => {
  it("une rangée de tirets alignés est raccordée en trait continu", () => {
    const W = 300;
    const H = 60;
    const lab = labels(W, H);
    for (let k = 0; k < 6; k++) lab.rect(20 + k * 40, 28, 20, 6); // tirets 20×6, intervalle 20
    const dashes = dashesFromLabels(lab.data, W, lab.n, () => true, 4);
    expect(dashes).toHaveLength(6);
    const links = linkDashes(dashes);
    expect(links).toHaveLength(5);
    const mask = new Uint8Array(W * H);
    drawLinks(mask, W, H, links);
    // L'intervalle entre deux tirets est comblé sur l'axe.
    for (let x = 45; x < 55; x++) expect(mask[31 * W + x]).toBe(255);
  });

  it("deux tirets seuls ne font pas un mur", () => {
    const lab = labels(200, 60);
    lab.rect(20, 28, 20, 6);
    lab.rect(60, 28, 20, 6);
    expect(linkDashes(dashesFromLabels(lab.data, 200, lab.n, () => true, 4))).toHaveLength(0);
  });

  it("deux tirets vus par les deux passes ne font toujours pas un mur", () => {
    const lab = labels(200, 60);
    lab.rect(20, 28, 20, 6);
    lab.rect(60, 28, 20, 6);
    const dashes = dashesFromLabels(lab.data, 200, lab.n, () => true, 4);
    const merged = mergeDashes(dashes, dashes);
    expect(merged).toHaveLength(2);
    expect(linkDashes(merged)).toHaveLength(0);
  });

  it("un tiret vu seulement par la seconde passe complète la chaîne", () => {
    const lab = labels(200, 60);
    for (let k = 0; k < 3; k++) lab.rect(20 + k * 40, 28, 20, 6);
    const [a, b, c] = dashesFromLabels(lab.data, 200, lab.n, () => true, 4);
    expect(linkDashes(mergeDashes([a!, b!], [b!, c!]))).toHaveLength(2);
  });

  it("des lettres décalées ou de tailles variées ne sont pas reliées", () => {
    const lab = labels(300, 80);
    lab.rect(20, 20, 20, 6);
    lab.rect(60, 34, 20, 6); // décalé latéralement
    lab.rect(100, 20, 6, 20); // perpendiculaire
    lab.rect(140, 20, 50, 6); // bien plus long
    expect(linkDashes(dashesFromLabels(lab.data, 300, lab.n, () => true, 4))).toHaveLength(0);
  });
});
