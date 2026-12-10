/**
 * Alarme sonore des alertes (B5) : bips générés par WebAudio (aucun fichier, hors ligne).
 * Le contexte audio doit être débloqué par un geste de l'utilisateur (bouton Démarrer).
 */
let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

/** À appeler dans un gestionnaire de clic (iPadOS n'autorise le son qu'après un geste). */
export function unlockAudio(): void {
  try {
    const Ctor =
      globalThis.AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

function beep(at: number, freq: number, duration: number): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.4, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + duration + 0.02);
}

/** Motif « deux tons » répété toutes les 1,5 s tant que l'alarme est active. */
export function setAlarm(active: boolean): void {
  if (!active) {
    if (timer) clearInterval(timer);
    timer = null;
    return;
  }
  if (timer) return;
  const play = () => {
    // iPadOS suspend le contexte après une veille ou un changement d'app : on le relance.
    if (ctx && ctx.state !== "running") void ctx.resume().catch(() => undefined);
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    beep(t, 1050, 0.18);
    beep(t + 0.25, 780, 0.18);
    beep(t + 0.5, 1050, 0.18);
  };
  play();
  timer = setInterval(play, 1500);
}
