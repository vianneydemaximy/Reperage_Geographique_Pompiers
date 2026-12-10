/**
 * Outil de mise au point : trace les coins du DESSIN détectés sur chaque photo
 * d'un dossier, en planche-contact (rouge = coins retenus).
 * Usage : pnpm --filter @reperage/plan-engine exec tsx scripts/zone-diag.ts <dossier> <out.png> [colonnes]
 */
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { loadOpenCv } from "../src/node";
import { detectDrawingCorners } from "../src/steps/zone";
import { downscale } from "../src/steps/geometry";
import { decodeWithSharp } from "./run-plans-lib";

async function main() {
  const dir = resolve(process.argv[2] ?? "");
  const out = process.argv[3] ?? "zones.png";
  const cols = Number(process.argv[4] ?? 6);
  const files = readdirSync(dir)
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort();
  const { cv } = await loadOpenCv();
  const TW = 320;
  const TH = 240;
  const tiles: sharp.OverlayOptions[] = [];
  for (const [i, f] of files.entries()) {
    const src = await decodeWithSharp(join(dir, f));
    const work = downscale(cv, src, 900);
    const det = detectDrawingCorners(cv, work.image);
    const { width, height } = work.image;
    const pts = det.corners.map(([x, y]) => `${x},${y}`).join(" ");
    const sw = Math.max(3, width / 150);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><polygon points="${pts}" fill="none" stroke="${det.refined ? "#e11d48" : "#2563eb"}" stroke-width="${sw}"/></svg>`;
    const full = await sharp(Buffer.from(work.image.data), { raw: { width, height, channels: 4 } })
      .composite([{ input: Buffer.from(svg) }])
      .png()
      .toBuffer();
    const tile = await sharp(full)
      .resize(TW, TH, { fit: "contain", background: "#ffffff" })
      .png()
      .toBuffer();
    tiles.push({ input: tile, left: (i % cols) * TW, top: Math.floor(i / cols) * TH });
    console.log(
      f.padEnd(40),
      det.refined ? "dessin isolé" : "panneau/repli",
      `(conf ${det.confidence.toFixed(2)})`,
    );
  }
  const rows = Math.ceil(files.length / cols);
  await sharp({
    create: { width: cols * TW, height: rows * TH, channels: 3, background: "#ffffff" },
  })
    .composite(tiles)
    .png()
    .toFile(out);
  console.log("->", out);
}

main().catch((e) => {
  console.error("ERREUR", e);
  process.exit(1);
});
