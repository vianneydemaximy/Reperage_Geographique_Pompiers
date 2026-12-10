/**
 * FAUSSE STATION de réception : serveur WebSocket qui diffuse un scénario simulé, une trame
 * texte JSON par message, à tous les clients connectés. Outil de développement et de démo, et
 * comportement de référence pour la vraie station (lot intégration). Voir docs/tracking.md.
 *
 *   pnpm station:sim -- --scenario couloir-porte-detresse --rate 2 --loop
 *
 * Options : --port 8080, --host 0.0.0.0, --scenario <id> (défaut quatre-pompiers), --rate 1,
 * --noise 0.1, --loss <0..1>, --drift <°/min>, --seed 1, --speed 1, --loop, --wait (attendre
 * le premier client avant de lancer le scénario), --list (lister les scénarios).
 */
import { networkInterfaces } from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { WebSocket, WebSocketServer } from "ws";
import {
  DEFAULT_SCENARIO_ID,
  SCENARIOS,
  TimelinePlayer,
  effectiveOptions,
  getScenario,
  simulate,
  type Scenario,
  type SimulationOptions,
  type StationMessage,
} from "../src";

export interface FakeStationOptions extends SimulationOptions {
  scenario: Scenario;
  /** Port d'écoute ; 0 = port libre choisi par le système (tests). */
  port: number;
  host?: string;
  speed?: number;
  loop?: boolean;
  /** Attendre le premier client avant de lancer le scénario. */
  waitForClient?: boolean;
  /** Appelé pour chaque message diffusé (journal). */
  /** Délai de la trame de vie (ms), 10 s par défaut. */
  keepaliveMs?: number;
  onBroadcast?: (message: StationMessage, clients: number) => void;
  /** Appelé à la fin du scénario (hors boucle). */
  onEnd?: () => void;
}

export interface FakeStation {
  /** Port effectivement ouvert. */
  port: number;
  close(): Promise<void>;
}

/** Trame de vie : `[]` si rien n'a été envoyé depuis ce délai (ADR 0009 : au moins toutes les 15 s). */
export const KEEPALIVE_MS = 10_000;

/** Démarre une fausse station. Résout quand le serveur écoute. */
export function startFakeStation(opts: FakeStationOptions): Promise<FakeStation> {
  const timeline = simulate(opts.scenario, opts);
  const rateHz = effectiveOptions(opts.scenario, opts).rateHz ?? 1;
  const wss = new WebSocketServer({ port: opts.port, host: opts.host ?? "0.0.0.0" });
  const keepaliveMs = opts.keepaliveMs ?? KEEPALIVE_MS;
  let lastSentAt = Date.now();
  const sendAll = (frame: string): number => {
    let clients = 0;
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(frame);
        clients += 1;
      }
    }
    lastSentAt = Date.now();
    return clients;
  };
  // Station sans pompier (fin de scénario, attente) : trame de vie pour que la tablette ne
  // déclare pas la liaison morte.
  const keepalive = setInterval(
    () => {
      if (Date.now() - lastSentAt >= keepaliveMs) sendAll("[]");
    },
    Math.max(100, keepaliveMs / 4),
  );

  const player = new TimelinePlayer(
    timeline,
    (message) => {
      opts.onBroadcast?.(message, sendAll(JSON.stringify(message)));
    },
    () => opts.onEnd?.(),
    {
      speed: opts.speed ?? 1,
      loop: opts.loop ?? false,
      loopPeriodMs: opts.scenario.durationS * 1000 + 1000 / rateHz,
    },
  );

  return new Promise((resolve, reject) => {
    wss.once("error", (e) => {
      clearInterval(keepalive);
      reject(e);
    });
    wss.once("listening", () => {
      wss.removeAllListeners("error");
      const address = wss.address();
      const port = typeof address === "object" && address !== null ? address.port : opts.port;
      if (opts.waitForClient) wss.once("connection", () => player.start());
      else player.start();
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            player.stop();
            clearInterval(keepalive);
            for (const client of wss.clients) client.terminate();
            wss.close(() => done());
          }),
      });
    });
  });
}

/** Adresses IPv4 du poste sur le réseau local (pour afficher l'URL à saisir sur la tablette). */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function num(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`--${name} attend un nombre (reçu « ${value} »)`);
  return n;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== "--"),
    options: {
      port: { type: "string", default: "8080" },
      host: { type: "string", default: "0.0.0.0" },
      scenario: { type: "string", default: DEFAULT_SCENARIO_ID },
      rate: { type: "string" },
      noise: { type: "string" },
      loss: { type: "string" },
      drift: { type: "string" },
      seed: { type: "string" },
      speed: { type: "string" },
      loop: { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
    },
  });

  if (values.list) {
    for (const s of SCENARIOS) console.log(`${s.id.padEnd(24)} ${s.name} — ${s.description}`);
    return;
  }
  const scenario = getScenario(values.scenario);
  if (!scenario) {
    console.error(
      `Scénario inconnu « ${values.scenario} ». Disponibles : ${SCENARIOS.map((s) => s.id).join(", ")}`,
    );
    process.exit(1);
  }

  const port = num(values.port, "port") ?? 8080;
  let lastLog = 0;
  const station = await startFakeStation({
    scenario,
    port,
    host: values.host,
    rateHz: num(values.rate, "rate"),
    noiseM: num(values.noise, "noise"),
    packetLoss: num(values.loss, "loss"),
    headingDriftDegPerMin: num(values.drift, "drift"),
    seed: num(values.seed, "seed"),
    speed: num(values.speed, "speed"),
    loop: values.loop,
    waitForClient: values.wait,
    onBroadcast: (m, clients) => {
      const t = Date.now();
      if (m.status !== "normal" || t - lastLog >= 5000) {
        lastLog = t;
        console.log(
          `[${new Date(t).toLocaleTimeString("fr-FR")}] ${clients} client(s) · pompier ${m.deviceId} seq ${m.seq} ` +
            `x=${m.x} y=${m.y} cap=${m.heading}° étage=${m.floor} ${m.status}`,
        );
      }
    },
    onEnd: () => console.log("Fin du scénario (relancer avec --loop pour rejouer en boucle)."),
  });

  console.log(`Fausse station : scénario « ${scenario.name} » (${scenario.id})`);
  console.log("Se connecter depuis la tablette (même réseau Wi-Fi) :");
  for (const ip of lanAddresses()) console.log(`  ws://${ip}:${station.port}`);
  console.log(`  ws://localhost:${station.port} (même machine)`);
  if (values.wait) console.log("En attente du premier client…");

  const shutdown = () => {
    void station.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
