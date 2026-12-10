/**
 * CLI : exécute le pipeline sur chaque image de plans/ et écrit les
 * prédictions dans data/predictions/<nom>.json (format lu par ml/eval).
 *
 * Usage : pnpm engine:run [--dir plans] [--out data/predictions] [--ocr]
 *         [--auto-corners] [--clean]
 * Si une annotation data/annotations/<nom>.json existe, ses coins et sa
 * taille redressée sont réutilisés pour que les espaces pixel coïncident, sauf avec
 * --auto-corners (mesure T-01 : temps complet et coins trouvés sans correction).
 * --clean vide d'abord le dossier de sortie (pas de prédiction d'une photo retirée).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateBuilding, type Level } from "@reperage/plan-schema";
import sharp from "sharp";
import { loadOpenCv } from "../src/node";
import { runFullPipeline } from "../src/pipeline";
import { ocrLinesToLabels } from "../src/ocr/labels";
import type { Quad } from "../src/types";
import { decodeWithSharp } from "./run-plans-lib";

const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const ENGINE_VERSION = "0.1.0";

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
}

function findAnnotationLevel(stem: string): Level | null {
  const file = join(ROOT, "data", "annotations", `${stem}.json`);
  if (!existsSync(file)) return null;
  const res = validateBuilding(JSON.parse(readFileSync(file, "utf8")));
  if (!res.ok) {
    console.warn(
      `  ⚠ annotation invalide ignorée (${file}) :\n    ${res.errors.slice(0, 3).join("\n    ")}`,
    );
    return null;
  }
  const levels = res.value.levels;
  return (
    levels.find(
      (l) => l.source?.fileName && basename(l.source.fileName, extname(l.source.fileName)) === stem,
    ) ??
    levels[0] ??
    null
  );
}

async function main() {
  const dir = resolve(ROOT, arg("dir", "plans"));
  const out = resolve(ROOT, arg("out", "data/predictions"));
  const withOcr = process.argv.includes("--ocr");
  const autoCorners = process.argv.includes("--auto-corners");
  if (process.argv.includes("--clean")) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  const { cv } = await loadOpenCv();
  console.log(`OpenCV chargé en ${Math.round(performance.now() - t0)} ms`);

  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort();
  for (const f of files) {
    const stem = basename(f, extname(f));
    const tDecode = performance.now();
    const img = await decodeWithSharp(join(dir, f));
    const decodeMs = Math.round((performance.now() - tDecode) * 10) / 10;

    const ann = autoCorners ? null : findAnnotationLevel(stem);
    const corners = ann?.source?.corners as Quad | undefined;
    const maxSide = ann?.source
      ? Math.max(ann.source.rectifiedWidth, ann.source.rectifiedHeight)
      : 2000;
    const res = runFullPipeline(cv, img, { corners, maxSide });
    const timings = [{ step: "decode", ms: decodeMs }, ...res.timings];
    let elements = res.elements;

    if (withOcr) {
      const { OcrEngine } = await import("../src/ocr/tesseract");
      const ocr = new OcrEngine({ langs: "fra+eng" });
      const png = await sharp(Buffer.from(res.rectified.data), {
        raw: { width: res.rectified.width, height: res.rectified.height, channels: 4 },
      })
        .resize({ width: res.rectified.width * 2 })
        .png()
        .toBuffer();
      const ocrRes = await ocr.recognize(png);
      await ocr.terminate();
      timings.push(...ocrRes.timings);
      elements = [...elements, ...ocrLinesToLabels(ocrRes.lines, { scale: 0.5 })];
    }

    const totalMs = Math.round(timings.reduce((s, t) => s + t.ms, 0) * 10) / 10;
    const prediction = {
      image: relative(ROOT, join(dir, f)).replace(/\\/g, "/"),
      engineVersion: ENGINE_VERSION,
      createdAt: new Date().toISOString(),
      source: { width: img.width, height: img.height },
      corners: res.corners,
      cornerConfidence: res.cornerConfidence,
      usedAnnotationGeometry: Boolean(corners),
      rectified: { width: res.rectified.width, height: res.rectified.height },
      homography: res.homography,
      scale: { metersPerPixel: 0.02, method: "provisional", uncertainty: 1 },
      timings,
      totalMs,
      elements,
    };
    writeFileSync(join(out, `${stem}.json`), JSON.stringify(prediction, null, 1));
    const count = (k: string) => elements.filter((e) => e.kind === k).length;
    const stepMs = (step: string) => timings.find((t) => t.step === step)?.ms ?? 0;
    console.log(
      `${f.padEnd(60)} ${String(totalMs).padStart(8)} ms  murs=${count("wall")} portes=${count("door")} issues=${count("emergencyExit")} ` +
        `chemins=${count("evacuationRoute")} équip.=${count("equipment")} textes=${count("label")}` +
        `  [murs ${stepMs("walls")} ms, portes ${stepMs("doors")} ms]`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
