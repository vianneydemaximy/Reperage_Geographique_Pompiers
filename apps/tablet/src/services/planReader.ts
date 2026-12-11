/**
 * Lecture du plan par Claude Sonnet (ADR 0029) : zone du dessin et murs. Optionnelle :
 * sans clé, sans réseau ou en cas d'erreur, l'application garde la détection locale.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Quad, RasterImage } from "@reperage/plan-engine";
import {
  PLAN_SCHEMA,
  answerToDrawing,
  answerToWalls,
  planPrompt,
  readScale,
  type PlanAnswer,
  type ReadWall,
} from "../domain/planReading";

export const READER_MODEL = "claude-sonnet-5-5";
const KEY_STORAGE = "planReaderKey";

export function getReaderKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function setReaderKey(key: string): void {
  try {
    if (key.trim()) localStorage.setItem(KEY_STORAGE, key.trim());
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* stockage indisponible */
  }
}

async function toJpegBase64(raster: RasterImage, scale: number) {
  const width = Math.max(1, Math.round(raster.width * scale));
  const height = Math.max(1, Math.round(raster.height * scale));
  const bitmap = await createImageBitmap(
    new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height),
    { resizeWidth: width, resizeHeight: height, resizeQuality: "high" },
  );
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { data: btoa(binary), width, height };
}

export type ReadResult =
  | { drawing: Quad | null; walls: ReadWall[]; ms: number; reason?: undefined }
  | { drawing: null; walls: []; ms: number; reason: string };

/**
 * Demande la zone du dessin et les murs (px de l'image de travail).
 * Ne lève jamais : renvoie la raison de l'échec.
 */
export async function readPlan(raster: RasterImage, apiKey: string): Promise<ReadResult> {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const failed = (reason: string): ReadResult => ({ drawing: null, walls: [], ms: ms(), reason });
  try {
    const scale = readScale(raster.width, raster.height);
    const image = await toJpegBase64(raster, scale);
    const client = new Anthropic({
      apiKey,
      dangerouslyAllowBrowser: true,
      timeout: 90_000,
      maxRetries: 1,
    });
    const response = await client.beta.messages.create({
      model: READER_MODEL,
      max_tokens: 16_000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high", format: { type: "json_schema", schema: PLAN_SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: image.data },
            },
            { type: "text", text: planPrompt(image.width, image.height) },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal") return failed("refus");
    if (response.stop_reason === "max_tokens") return failed("réponse tronquée");
    const text = response.content.find((b) => b.type === "text");
    const answer = text?.type === "text" ? (JSON.parse(text.text) as PlanAnswer) : null;
    const drawing = answerToDrawing(answer, image, scale);
    const walls = answerToWalls(answer, image, scale);
    if (!drawing && walls.length === 0) return failed("plan non trouvé");
    return { drawing, walls, ms: ms() };
  } catch (e) {
    return failed(
      e instanceof Anthropic.AuthenticationError
        ? "clé refusée"
        : e instanceof Anthropic.APIConnectionError
          ? "pas de réseau"
          : e instanceof Anthropic.RateLimitError
            ? "limite atteinte"
            : ((e as Error).message ?? "erreur"),
    );
  }
}
