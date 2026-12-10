/**
 * Diagnostic du regroupement des pictogrammes : planche contact des groupes trouvés.
 * Usage : npx tsx scripts/symbols-diag.ts <photo> <sortie.png> [seuil]
 * Chaque ligne = un groupe ; chaque vignette = un pictogramme « à préciser » agrandi.
 */
import sharp from "sharp";
import { loadOpenCv } from "../src/node";
import { runFullPipeline } from "../src/pipeline";
import { groupSymbols, symbolBox, SAME_SYMBOL } from "../src/steps/symbols";
import type { Point } from "@reperage/plan-schema";
import { decodeWithSharp } from "./run-plans-lib";

const [file, out, th] = process.argv.slice(2);
if (!file || !out) throw new Error("usage : symbols-diag <photo> <sortie.png> [seuil]");
const { cv } = await loadOpenCv();
const img = await decodeWithSharp(file);
const res = runFullPipeline(cv, img, { maxSide: 2000 });
const r = res.rectified;
const unknown = res.elements.filter(
  (e) =>
    e.kind === "equipment" &&
    (e.equipmentType === "unknownFire" || e.equipmentType === "unknownSafety"),
);
const centers = unknown.map((e) => (e.kind === "equipment" ? e.position : [0, 0])) as Point[];
const maxR = Math.round(Math.max(r.width, r.height) * 0.02);
const groups = groupSymbols(r, centers, maxR, th ? Number(th) : SAME_SYMBOL);
console.log(
  `${centers.length} symboles « ? » → ${groups.length} groupes (rayon ${maxR} px) :`,
  groups.map((g) => g.length).join(", "),
);

const T = 72;
const rows = groups.length;
const cols = Math.max(1, ...groups.map((g) => g.length));
const tiles: sharp.OverlayOptions[] = [];
const rgba = sharp(Buffer.from(r.data.buffer), {
  raw: { width: r.width, height: r.height, channels: 4 },
});
for (let gi = 0; gi < groups.length; gi++)
  for (let k = 0; k < groups[gi]!.length; k++) {
    const b = symbolBox(r, centers[groups[gi]![k]!]!, maxR);
    const left = Math.max(0, Math.round(b.x));
    const top = Math.max(0, Math.round(b.y));
    const w = Math.max(2, Math.min(r.width - left, Math.round(b.w)));
    const h = Math.max(2, Math.min(r.height - top, Math.round(b.h)));
    const buf = await rgba
      .clone()
      .extract({ left, top, width: w, height: h })
      .resize(T - 4, T - 4, { fit: "fill" })
      .png()
      .toBuffer();
    tiles.push({ input: buf, left: k * T + 2, top: gi * T + 2 });
  }
await sharp({
  create: {
    width: cols * T,
    height: Math.max(1, rows) * T,
    channels: 4,
    background: "#222",
  },
})
  .composite(tiles)
  .png()
  .toFile(out);
console.log(`→ ${out}`);
