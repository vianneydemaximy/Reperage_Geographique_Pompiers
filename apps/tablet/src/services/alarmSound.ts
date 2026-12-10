/**
 * Bips d'alerte du poste du chef, synthétisés par Web Audio (aucun fichier,
 * fonctionne hors ligne). Le navigateur n'autorise le son qu'après un clic :
 * `unlockSound()` est appelé par le bouton « Son ».
 */
export type SoundKind = "warn" | "alarm" | "victim" | "ok";

let ctx: AudioContext | null = null;

export function unlockSound(): void {
  ctx ??= new AudioContext();
  void ctx.resume();
}

const PATTERNS: Record<SoundKind, { freq: number; count: number; gap: number }> = {
  warn: { freq: 700, count: 1, gap: 0.3 },
  alarm: { freq: 1300, count: 4, gap: 0.22 },
  victim: { freq: 950, count: 2, gap: 0.25 },
  ok: { freq: 600, count: 1, gap: 0.3 },
};

export function playSound(kind: SoundKind): void {
  if (!ctx || ctx.state !== "running") return;
  const { freq, count, gap } = PATTERNS[kind];
  for (let i = 0; i < count; i++) {
    const t = ctx.currentTime + i * gap;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.start(t);
    osc.stop(t + 0.18);
  }
}
