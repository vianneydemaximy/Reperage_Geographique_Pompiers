/**
 * Lecture du plan par Claude Haiku (ADR 0029). Optionnelle : sans clé, sans réseau
 * ou en cas d'erreur, l'application garde la détection locale (aucun blocage).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Quad, RasterImage } from "@reperage/plan-engine";
import {
  ZONE_SCHEMA,
  answerToDrawing,
  readScale,
  zonePrompt,
  type ZoneAnswer,
} from "../domain/planReading";

export const READER_MODEL = "claude-haiku-5-5";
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
  | { drawing: Quad; ms: number }
  | { drawing: null; ms: number; reason: string };

/** Demande la zone du dessin. Ne lève jamais : renvoie la raison de l'échec. */
export async function readDrawingZone(raster: RasterImage, apiKey: string): Promise<ReadResult> {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  try {
    const scale = readScale(raster.width, raster.height);
    const image = await toJpegBase64(raster, scale);
    const client = new Anthropic({
      apiKey,
      dangerouslyAllowBrowser: true,
      timeout: 20_000,
      maxRetries: 1,
    });
    const response = await client.messages.create({
      model: READER_MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema: ZONE_SCHEMA } },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: image.data },
            },
            { type: "text", text: zonePrompt(image.width, image.height) },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal") return { drawing: null, ms: ms(), reason: "refus" };
    const text = response.content.find((b) => b.type === "text");
    const answer = text?.type === "text" ? (JSON.parse(text.text) as ZoneAnswer) : null;
    const drawing = answerToDrawing(answer, image, scale);
    return drawing
      ? { drawing, ms: ms() }
      : { drawing: null, ms: ms(), reason: "zone non trouvée" };
  } catch (e) {
    const reason =
      e instanceof Anthropic.AuthenticationError
        ? "clé refusée"
        : e instanceof Anthropic.APIConnectionError
          ? "pas de réseau"
          : e instanceof Anthropic.RateLimitError
            ? "limite atteinte"
            : ((e as Error).message ?? "erreur");
    return { drawing: null, ms: ms(), reason };
  }
}
