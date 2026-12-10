import type { StepTiming } from "./types";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Chronomètre d'étapes : chaque étape du pipeline est mesurée et affichée. */
export class StepTimer {
  readonly timings: StepTiming[] = [];

  measure<T>(step: string, fn: () => T): T {
    const t0 = now();
    try {
      return fn();
    } finally {
      this.timings.push({ step, ms: round(now() - t0) });
    }
  }

  async measureAsync<T>(step: string, fn: () => Promise<T>): Promise<T> {
    const t0 = now();
    try {
      return await fn();
    } finally {
      this.timings.push({ step, ms: round(now() - t0) });
    }
  }

  total(): number {
    return round(this.timings.reduce((s, t) => s + t.ms, 0));
  }
}

const round = (ms: number) => Math.round(ms * 10) / 10;

/** Libellés français des étapes pour l'affichage. */
export const STEP_LABELS_FR: Record<string, string> = {
  init: "Chargement d'OpenCV",
  decode: "Décodage de l'image",
  downscale: "Réduction de taille",
  corners: "Détection des coins",
  rectify: "Redressement",
  whiteBalance: "Balance des blancs",
  glare: "Atténuation des reflets",
  clahe: "Luminosité / contraste",
  denoise: "Débruitage",
  sharpen: "Netteté",
  crop: "Recadrage",
  masks: "Masquage",
  walls: "Détection des murs",
  doors: "Détection des portes",
  colors: "Détection couleurs (issues, matériel)",
  zone: "Zone du dessin",
  ocr: "Lecture du texte (OCR)",
  "ocr-init": "Chargement de l'OCR",
};
