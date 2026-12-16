/**
 * Lecture du plan en ligne (ADR 0029), en deux passes : Claude Haiku trouve le dessin du
 * plan sur la photo réduite, puis Claude Opus trace les murs sur ce dessin recadré en
 * pleine résolution. Optionnelle : sans clé, sans réseau ou en cas d'erreur, l'application
 * garde la détection locale.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Quad, RasterImage } from "@reperage/plan-engine";
import {
  WALLS_SCHEMA,
  ZONE_SCHEMA,
  answerToDoors,
  answerToDrawing,
  answerToWalls,
  wallsPrompt,
  wholeImage,
  zoneCrop,
  zonePrompt,
  type ReadGeometry,
  type SentImage,
  type WallsAnswer,
  type ZoneAnswer,
} from "../domain/planReading";

/** Passe 1 (zone) : rapide et peu coûteux. */
export const ZONE_MODEL = "claude-haiku-5-5";
/** Passe 2 (murs) : le plus fiable à l'essai du 11/12 sur les plans E1 (≈ 30 s, ≈ 0,07 $). */
export const WALLS_MODEL = "claude-opus-5-5";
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

/** Encode en JPEG la partie `sent` de l'image de travail (recadrée puis redimensionnée). */
async function toJpegBase64(raster: RasterImage, sent: SentImage): Promise<string> {
  const source = await createImageBitmap(
    new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height),
  );
  const canvas = new OffscreenCanvas(sent.width, sent.height);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    source,
    sent.offset[0],
    sent.offset[1],
    sent.width / sent.scale,
    sent.height / sent.scale,
    0,
    0,
    sent.width,
    sent.height,
  );
  source.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

class ReadFailure extends Error {}

/** Un appel « image + consigne → JSON contraint ». */
async function askJson<T>(
  client: Anthropic,
  model: string,
  image: string,
  prompt: string,
  schema: Record<string, unknown>,
  maxTokens: number,
): Promise<T> {
  const response = await client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    // Repli serveur en cas de refus : seulement pour les grands modèles.
    ...(model === WALLS_MODEL
      ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
      : {}),
    output_config: { effort: "high", format: { type: "json_schema", schema } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: prompt },
        ],
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new ReadFailure("refus");
  if (response.stop_reason === "max_tokens") throw new ReadFailure("réponse tronquée");
  const text = response.content.find((b) => b.type === "text");
  if (text?.type !== "text") throw new ReadFailure("réponse vide");
  return JSON.parse(text.text) as T;
}

export type ReadResult =
  | { drawing: Quad | null; geometry: ReadGeometry; ms: number; reason?: undefined }
  | { drawing: null; geometry: null; ms: number; reason: string };

/**
 * Demande la zone du dessin puis les murs et les portes (px de l'image de travail).
 * Ne lève jamais : renvoie la raison de l'échec.
 */
export async function readPlan(raster: RasterImage, apiKey: string): Promise<ReadResult> {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const failed = (reason: string): ReadResult => ({
    drawing: null,
    geometry: null,
    ms: ms(),
    reason,
  });
  try {
    const client = new Anthropic({
      apiKey,
      dangerouslyAllowBrowser: true,
      timeout: 120_000,
      maxRetries: 1,
    });
    const whole = wholeImage(raster.width, raster.height);
    const zone = await askJson<ZoneAnswer>(
      client,
      ZONE_MODEL,
      await toJpegBase64(raster, whole),
      zonePrompt(whole.width, whole.height),
      ZONE_SCHEMA,
      2_000,
    );
    const drawing = answerToDrawing(zone, whole);
    if (!drawing) return failed("plan non trouvé");
    const crop = zoneCrop(drawing, raster.width, raster.height);
    const answer = await askJson<WallsAnswer>(
      client,
      WALLS_MODEL,
      await toJpegBase64(raster, crop),
      wallsPrompt(crop.width, crop.height),
      WALLS_SCHEMA,
      32_000,
    );
    const geometry = { walls: answerToWalls(answer, crop), doors: answerToDoors(answer, crop) };
    return { drawing, geometry, ms: ms() };
  } catch (e) {
    return failed(
      e instanceof ReadFailure
        ? e.message
        : e instanceof Anthropic.AuthenticationError
          ? "clé refusée"
          : e instanceof Anthropic.APIConnectionError
            ? "pas de réseau"
            : e instanceof Anthropic.RateLimitError
              ? "limite atteinte"
              : ((e as Error).message ?? "erreur"),
    );
  }
}
