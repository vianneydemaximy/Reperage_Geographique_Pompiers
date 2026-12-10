/**
 * Garde l'écran allumé pendant le suivi : sans cela, l'iPad se verrouille au bout de
 * quelques minutes, Safari gèle la page et coupe la WebSocket (aucune alerte affichée).
 * API Screen Wake Lock (Safari ≥ 16.4, Chrome) ; sans elle, l'interface l'indique.
 */
type Sentinel = { release(): Promise<void>; addEventListener?(t: string, f: () => void): void };

let sentinel: Sentinel | null = null;
let wanted = false;

export function wakeLockSupported(): boolean {
  return typeof navigator !== "undefined" && "wakeLock" in navigator;
}

async function request(): Promise<void> {
  if (!wanted || sentinel || !wakeLockSupported()) return;
  try {
    const wl = (navigator as unknown as { wakeLock: { request(t: "screen"): Promise<Sentinel> } })
      .wakeLock;
    sentinel = await wl.request("screen");
    sentinel.addEventListener?.("release", () => {
      sentinel = null;
    });
  } catch {
    sentinel = null; // refusé (page masquée, économie d'énergie) : nouvel essai au retour
  }
}

function onVisibility(): void {
  if (document.visibilityState === "visible") void request();
}

/** Active (true) ou relâche (false) le maintien de l'écran allumé. */
export function keepScreenOn(on: boolean): void {
  wanted = on;
  if (typeof document === "undefined") return;
  if (on) {
    document.addEventListener("visibilitychange", onVisibility);
    void request();
  } else {
    document.removeEventListener("visibilitychange", onVisibility);
    const s = sentinel;
    sentinel = null;
    void s?.release().catch(() => undefined);
  }
}
