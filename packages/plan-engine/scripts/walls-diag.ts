/**
 * Diagnostic du nettoyage des murs : image redressée avec les murs gardés (bleu) et les
 * rejets colorés par raison (magenta = texte/hachures, orange = peigne, jaune = fin et court,
 * vert = trait du « Vous êtes ici »).
 * Usage : npx tsx scripts/walls-diag.ts <photo> <sortie.png>
 */
import sharp from "sharp";
import { loadOpenCv } from "../src/node";
import { runFullPipeline } from "../src/pipeline";
import { preprocess } from "../src/steps/preprocess";
import { DEFAULT_PREPROCESS } from "../src/types";
import { detectWallCandidates } from "../src/steps/walls";
import { decodeWithSharp } from "./run-plans-lib";

const [file, out] = process.argv.slice(2);
if (!file || !out) throw new Error("usage : walls-diag <photo> <sortie.png>");
const { cv } = await loadOpenCv();
const res = runFullPipeline(cv, await decodeWithSharp(file), { maxSide: 2000 });
const r = res.rectified;
const pre = preprocess(cv, r, DEFAULT_PREPROCESS);
const { kept, rejected } = detectWallCandidates(cv, pre.image);
// Murs finalement gardés par le pipeline (après retrait du trait « Vous êtes ici »).
const final = new Set(
  res.elements.flatMap((e) =>
    e.kind === "wall" ? [e.points.map((p) => p.map(Math.round).join(",")).join(";")] : [],
  ),
);
const key = (s: { a: number[]; b: number[] }) =>
  [s.a, s.b].map((p) => [p[0]! + ox, p[1]! + oy].map(Math.round).join(",")).join(";");
const [ox, oy] = pre.offset;
const COLORS = { notIsolated: "#ff00ff", comb: "#ff8800", thinShort: "#e0c000" } as const;
const line = (s: { a: number[]; b: number[] }, c: string, w: number) =>
  `<line x1="${s.a[0]! + ox}" y1="${s.a[1]! + oy}" x2="${s.b[0]! + ox}" y2="${s.b[1]! + oy}" stroke="${c}" stroke-width="${w}" opacity="0.9"/>`;
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${r.width * 2}" height="${r.height * 2}" viewBox="0 0 ${r.width} ${r.height}">` +
  kept.map((s) => line(s, final.has(key(s)) ? "#0090ff" : "#00c000", 2.5)).join("") +
  rejected.map((x) => line(x.seg, COLORS[x.reason], 2.5)).join("") +
  "</svg>";
await sharp(Buffer.from(r.data.buffer), { raw: { width: r.width, height: r.height, channels: 4 } })
  .resize(r.width * 2)
  .composite([{ input: Buffer.from(svg) }])
  .png()
  .toFile(out);
const by = (k: string) => rejected.filter((x) => x.reason === k).length;
console.log(
  `${kept.length} murs gardés, ${rejected.length} écartés (texte/hachures ${by("notIsolated")}, peigne ${by("comb")}, fin et court ${by("thinShort")}) → ${out}`,
);
