/**
 * Sources de lignes JSON : la passerelle LoRa branchée en USB (Web Serial) ou
 * la fausse passerelle (simulation). Les deux livrent des lignes de texte
 * identiques ; l'interprétation se fait dans domain/telemetry.ts.
 *
 * Web Serial : Chrome ou Edge sur ordinateur, page servie en https ou sur
 * localhost (contexte sécurisé). Aucun accès réseau : tout passe par l'USB.
 */
import { TRACKING_CONFIG } from "../config/tracking";
import { splitLines } from "../domain/telemetry";
import { DEFAULT_SCENARIOS, GatewaySimulator, type Scenario } from "../domain/simulation";

export type SourceStatus =
  | { kind: "connecting"; message: string }
  | { kind: "connected"; message: string }
  | { kind: "waiting"; message: string }
  | { kind: "error"; message: string };

export type LineSource = { stop(): Promise<void> };

type Handlers = {
  /** Texte brut tel que reçu, avant découpage en lignes (enregistrement, test). */
  onData(chunk: string): void;
  onLine(line: string): void;
  onStatus(s: SourceStatus): void;
};

/** Pourquoi Web Serial n'est pas utilisable ici (null = disponible). */
export function serialUnavailableReason(): string | null {
  if (typeof navigator === "undefined" || !navigator.serial)
    return "Navigateur sans Web Serial : ouvrez l'app dans Chrome ou Edge sur ordinateur.";
  if (typeof window !== "undefined" && !window.isSecureContext)
    return "Web Serial exige https ou http://localhost (pas une adresse IP du réseau local).";
  return null;
}

/**
 * Demande à l'utilisateur de choisir le port de la passerelle (doit être
 * appelé depuis un clic), puis lit les lignes jusqu'à `stop()`.
 * Débranchement : attente puis reconnexion automatique au même port.
 */
export async function openSerialGateway(h: Handlers): Promise<LineSource> {
  const serial = navigator.serial;
  if (!serial) throw new Error(serialUnavailableReason() ?? "Web Serial indisponible");
  const port = await serial.requestPort();
  let stopped = false;
  let reader: ReadableStreamDefaultReader<string> | null = null;
  let pipeDone: Promise<void> = Promise.resolve();

  const readLoop = async () => {
    h.onStatus({ kind: "connecting", message: "Ouverture du port série…" });
    try {
      await port.open({ baudRate: TRACKING_CONFIG.baudRate });
    } catch (e) {
      // Port déjà ouvert (autre onglet, moniteur série de l'IDE Arduino…).
      h.onStatus({
        kind: "error",
        message: `Port indisponible (moniteur série Arduino ouvert ?) : ${(e as Error).message}`,
      });
      return;
    }
    h.onStatus({
      kind: "connected",
      message: `Passerelle connectée · ${TRACKING_CONFIG.baudRate} bauds`,
    });
    let buffer = "";
    while (!stopped && port.readable) {
      const decoder = new TextDecoderStream();
      pipeDone = port.readable
        .pipeTo(decoder.writable as WritableStream<Uint8Array>)
        .catch(() => {});
      reader = decoder.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          h.onData(value);
          const { lines, rest } = splitLines(buffer, value);
          buffer = rest;
          for (const l of lines) h.onLine(l);
        }
      } catch {
        // Erreur de lecture (parité, câble) : on relance la lecture si possible.
      } finally {
        reader.releaseLock();
        reader = null;
      }
      await pipeDone;
    }
    try {
      await port.close();
    } catch {
      /* déjà fermé */
    }
  };

  const onDisconnect = (e: Event) => {
    if (e.target !== port || stopped) return;
    h.onStatus({
      kind: "waiting",
      message: "Passerelle débranchée : rebranchez-la, reconnexion automatique.",
    });
  };
  const onConnect = (e: Event) => {
    if (e.target !== port || stopped) return;
    void readLoop();
  };
  serial.addEventListener("disconnect", onDisconnect);
  serial.addEventListener("connect", onConnect);
  void readLoop();

  return {
    async stop() {
      stopped = true;
      serial.removeEventListener("disconnect", onDisconnect);
      serial.removeEventListener("connect", onConnect);
      try {
        await reader?.cancel();
      } catch {
        /* ignore */
      }
      await pipeDone;
      try {
        await port.close();
      } catch {
        /* déjà fermé */
      }
    },
  };
}

/** Fausse passerelle : mêmes lignes que la vraie, produites en temps réel. */
export function startSimulatedGateway(
  h: Handlers,
  /** Trajets calculés sur le plan (planWalk.ts) ; par défaut, les trajets écrits à la main. */
  scenarios: Scenario[] = DEFAULT_SCENARIOS,
): LineSource {
  const sim = new GatewaySimulator(
    {
      simPeriodMs: TRACKING_CONFIG.simPeriodMs,
      simLossRate: TRACKING_CONFIG.simLossRate,
      simRelayRate: TRACKING_CONFIG.simRelayRate,
      sendHeading: TRACKING_CONFIG.simSendsHeading,
    },
    Math.random,
    scenarios,
  );
  let last = performance.now();
  h.onStatus({ kind: "connected", message: "Simulation : fausses données (aucun matériel)" });
  const timer = setInterval(() => {
    const now = performance.now();
    // Onglet en arrière-plan : on plafonne le pas de temps.
    const lines = sim.advance(Math.min(1000, now - last));
    last = now;
    for (const l of lines) {
      h.onData(`${l}\n`);
      h.onLine(l);
    }
  }, 100);
  return {
    async stop() {
      clearInterval(timer);
    },
  };
}
