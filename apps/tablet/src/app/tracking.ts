/**
 * Cas d'usage du mode Suivi (PRD lot B) : entrer / sortir, démarrer le simulateur ou la
 * station, acquitter une alerte, suivre un pompier, tracer des parcours de simulation.
 * La logique pure est dans `domain/tracking.ts` ; les sources dans `@reperage/tracking`.
 */
import { distance, type Point } from "@reperage/plan-schema";
import {
  ReplaySource,
  SimulatedSource,
  WebSocketSource,
  getScenario,
  type PositionMessage,
  type PositionSource,
  type Scenario,
  type ScenarioInput,
} from "@reperage/tracking";
import {
  EMPTY_TRACKING,
  trackingPlanKey,
  acknowledgeAlert,
  activeAlerts,
  fromPlanPoint,
  reduceMessage,
  trackingReadiness,
  type TrackingContext,
} from "../domain/tracking";
import { createDemoBuilding } from "../domain/demoBuilding";
import { PLAN_SCENARIO_IDS, planScenario, type PlanScenarioVariant } from "../domain/planScenario";
import { buildRetex } from "../domain/retex";
import { downloadBlob, slugify } from "../services/download";
import * as journal from "../services/trackingLog";
import { centerOn } from "../domain/view";
import { setAlarm, unlockAudio } from "../services/alarm";
import { keepScreenOn } from "../services/wakeLock";
import * as store from "../services/db";
import { usePlanStore } from "../store/planStore";
import { useTrackingStore } from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";
import { openBuilding } from "./actions";

const ui = () => useUiStore.getState();
const trk = () => useTrackingStore.getState();

/** Vitesse de marche des parcours tracés (m/s, progression sous ARI). */
const DRAWN_SPEED_MPS = 0.8;

let source: PositionSource | null = null;
let ctx: TrackingContext | null = null;
let clock: ReturnType<typeof setInterval> | null = null;

/** Rafraîchit l'horloge d'affichage (âge des messages, perte de liaison) et l'alarme. */
function tick(): void {
  trk().set({ now: Date.now() });
  setAlarm(activeAlerts(trk().state).length > 0);
}

function startClock(): void {
  if (clock) return;
  clock = setInterval(tick, 250);
}

function stopClock(): void {
  if (clock) clearInterval(clock);
  clock = null;
}

/** Relance l'horloge et le verrou d'écran en mode Suivi (après un démontage de l'écran). */
export function resumeTrackingClock(): void {
  trk().set({ now: Date.now() });
  startClock();
  keepScreenOn(true);
}

/** Ouvre le mode Suivi si le plan le permet (validé, échelle fixée, entrée + direction). */
export function enterTrackMode(): void {
  const b = usePlanStore.getState().building;
  if (!b) return;
  const ready = trackingReadiness(b);
  if (!ready.ok) return ui().notify(`Suivi impossible : ${ready.reason}`);
  ctx = { building: b, entrance: ready.entrance };
  // Autre plan, ou même plan modifié depuis (échelle, entrée, niveaux, version) : les
  // positions en mémoire ont été calculées dans l'ancien repère et seraient dessinées au
  // mauvais endroit. On repart de zéro ; les sessions restent dans le journal.
  const key = trackingPlanKey(b, ready.entrance);
  if (trk().planKey !== key) {
    const t = trk();
    const hadAlerts = activeAlerts(t.state).length > 0;
    if (t.planKey && t.buildingId === b.id && t.state.order.length > 0)
      ui().notify(
        "Plan modifié depuis le dernier suivi : positions" +
          (hadAlerts ? " et alertes" : "") +
          " effacées (elles restent dans le journal).",
      );
    if (t.buildingId !== b.id) journal.forgetLast();
    trk().set({
      buildingId: b.id,
      planKey: key,
      state: EMPTY_TRACKING,
      followId: null,
      drawnPaths: [],
      sourceStatus: null,
    });
  }
  ui().set({
    mode: "track",
    levelId: ready.entrance.levelId,
    selectedId: null,
    highlightId: null,
    tool: "select",
    draft: [],
    fitRequest: ui().fitRequest + 1,
  });
  trk().set({ now: Date.now() });
  startClock();
  keepScreenOn(true);
}

/** Arrête la réception, l'horloge et l'alarme (sortie du mode ou de l'écran). */
export function stopTracking(): void {
  stopSource();
  stopClock();
  setAlarm(false);
  keepScreenOn(false);
  trk().set({ drawing: false });
}

/** Demande confirmation avant d'arrêter une réception en cours (ENF-4), sinon agit. */
export function confirmStop(title: string, confirmLabel: string, action: () => void): void {
  if (!trk().running) return action();
  ui().set({
    dialog: {
      kind: "confirm",
      title,
      message:
        "La réception des positions et des alertes de détresse s'arrête : plus aucune alerte ne s'affichera.",
      confirmLabel,
      danger: true,
      onConfirm: action,
    },
  });
}

/** Quitte le mode Suivi (arrête la source) et revient en consultation. */
export function exitTrackMode(): void {
  confirmStop("Quitter le suivi ?", "Quitter le suivi", () => {
    stopTracking();
    ui().set({ mode: "consult" });
  });
}

export function onPositionMessage(msg: PositionMessage): void {
  if (!ctx) return;
  if (recording) journal.record(msg);
  const next = reduceMessage(trk().state, msg, { ...ctx, mapMatching: trk().mapMatching });
  trk().set({ state: next });
  // Alerte : affichage et son immédiats, sans attendre l'horloge.
  if (next.devices[msg.deviceId]?.alert && !next.devices[msg.deviceId]!.alert!.acknowledged)
    setAlarm(true);
}

/** Enregistrement de la session en cours dans le journal (pas pendant un rejeu). */
let recording = false;

function startSource(
  s: PositionSource,
  log?: { sourceKind: "simulator" | "station"; label: string },
): void {
  stopSource();
  unlockAudio();
  startClock();
  keepScreenOn(true);
  source = s;
  trk().set({
    state: EMPTY_TRACKING,
    running: true,
    sourceStatus: null,
    followId: null,
    replaying: log ? null : trk().replaying,
  });
  const b = ctx?.building;
  if (log && b) {
    recording = true;
    // Synchrone : les messages émis dès s.start() sont enregistrés.
    journal.startRecording({
      buildingId: b.id,
      buildingName: b.name,
      buildingVersion: b.metadata.version,
      ...log,
    });
    trk().set({ journalVersion: trk().journalVersion + 1 });
  } else {
    journal.forgetLast();
  }
  s.start(onPositionMessage, (status) => {
    trk().set({ sourceStatus: status });
    // La station se reconnecte d'elle-même : seule la fin d'une simulation ou d'un rejeu
    // termine la réception. Sinon « running » suit la demande de l'utilisateur.
    if (status.state === "closed" && source === s && s.kind !== "websocket") {
      trk().set({ running: false });
      void endRecording();
    }
  });
}

async function endRecording(): Promise<void> {
  if (!recording) return;
  recording = false;
  await journal.stopRecording();
  trk().set({ journalVersion: trk().journalVersion + 1 });
}

/**
 * Une nouvelle session efface l'affichage (positions, fils d'Ariane, alertes) : confirmation
 * si quelque chose est affiché, a fortiori une alerte non acquittée.
 */
function confirmNewSession(start: () => void): void {
  const st = trk().state;
  if (st.order.length === 0) return start();
  const alerts = activeAlerts(st).length;
  ui().set({
    dialog: {
      kind: "confirm",
      title: "Démarrer une nouvelle session ?",
      message: `Les positions et fils d'Ariane de ${st.order.length} pompier(s) seront effacés de l'écran${alerts ? `, ainsi que ${alerts} alerte(s) NON ACQUITTÉE(S)` : ""}.`,
      confirmLabel: "Effacer et démarrer",
      danger: alerts > 0,
      onConfirm: start,
    },
  });
}

/** Scénario construit à partir des parcours tracés au doigt (un pompier par parcours). */
export function scenarioFromDrawnPaths(paths: Point[][]): ScenarioInput | null {
  if (!ctx) return null;
  const entrance = ctx.entrance;
  const usable = paths.filter((p) => p.length > 0).slice(0, 4);
  if (usable.length === 0) return null;
  let duration = 0;
  const devices = usable.map((path, i) => {
    const pts = path.map((p) => {
      const f = fromPlanPoint(p, entrance);
      return [Math.round(f.x * 100) / 100, Math.round(f.y * 100) / 100] as [number, number];
    });
    // Tout parcours part du point d'entrée (origine du repère pompier).
    if (Math.hypot(pts[0]![0], pts[0]![1]) > 0.3) pts.unshift([0, 0]);
    const length = pts.slice(1).reduce((s, p, k) => s + distance(pts[k]!, p), 0);
    const startS = i * 2;
    duration = Math.max(duration, startS + length / DRAWN_SPEED_MPS + 10);
    return {
      deviceId: String(i + 1),
      label: `Pompier ${i + 1}`,
      speedMps: DRAWN_SPEED_MPS,
      startS,
      path: pts,
    };
  });
  return {
    id: "parcours-traces",
    name: "Parcours tracés sur le plan",
    description: "Parcours dessinés au doigt sur le plan affiché.",
    durationS: Math.ceil(duration),
    devices,
  };
}

/** Démarre le simulateur : parcours tracés s'il y en a, sinon le scénario choisi. */
export function startSimulator(): void {
  const t = trk();
  const drawn = scenarioFromDrawnPaths(t.drawnPaths);
  let scenario: ScenarioInput | Scenario | undefined = drawn ?? getScenario(t.scenarioId);
  const variant = (Object.keys(PLAN_SCENARIO_IDS) as PlanScenarioVariant[]).find(
    (v) => PLAN_SCENARIO_IDS[v] === t.scenarioId,
  );
  if (!drawn && variant && ctx) {
    const entrance = ctx.entrance;
    const level = ctx.building.levels.find((l) => l.id === entrance.levelId);
    if (!level) return ui().notify("Niveau d'entrée introuvable.");
    // Nouvelle graine à chaque départ : d'autres pièces sont fouillées à chaque fois.
    const r = planScenario(level, entrance, variant, (Date.now() % 1_000_000) + 1);
    if (!r.ok) return ui().notify(r.reason);
    scenario = r.scenario;
  }
  if (!scenario) return ui().notify("Scénario introuvable.");
  trk().set({ drawing: false, sourceKind: "simulator" });
  const label = `${scenario.name} (${t.rateHz} Hz, ×${t.speed})`;
  confirmNewSession(() =>
    startSource(new SimulatedSource(scenario, { rateHz: t.rateHz, speed: t.speed }), {
      sourceKind: "simulator",
      label,
    }),
  );
}

/** Se connecte à la station de réception (WebSocket sur son Wi-Fi local). */
export function startStation(url: string): void {
  const u = url.trim();
  if (!/^wss?:\/\/.+/.test(u)) return ui().notify("Adresse invalide (ex. ws://192.168.4.1:8080).");
  try {
    localStorage.setItem("stationUrl", u);
  } catch {
    /* stockage indisponible */
  }
  trk().set({ stationUrl: u, sourceKind: "station" });
  confirmNewSession(() => startSource(new WebSocketSource(u), { sourceKind: "station", label: u }));
}

export function stopSource(): void {
  const s = source;
  source = null;
  s?.stop();
  trk().set({ running: false });
  void endRecording();
}

/** Acquitte l'alerte d'un pompier (le son s'arrête s'il n'en reste aucune). */
export function acknowledge(deviceId: string): void {
  const next = acknowledgeAlert(trk().state, deviceId);
  // En direct (pendant ou après la réception) ; pas pendant un rejeu.
  if (!trk().replaying) journal.recordAck(deviceId);
  trk().set({ state: next });
  setAlarm(activeAlerts(next).length > 0);
}

/** Centre la vue sur un pompier (ou sur sa dernière position connue) et le suit. */
export function follow(deviceId: string | null, stage?: { width: number; height: number }): void {
  trk().set({ followId: deviceId });
  if (!deviceId) return;
  const d = trk().state.devices[deviceId];
  if (!d) return;
  // En alerte, on centre sur la position de l'alerte (dernière position connue).
  const target = d.alert && !d.alert.cleared ? d.alert : { position: d.pose.m, levelId: d.levelId };
  if (target.levelId && target.levelId !== ui().levelId) ui().set({ levelId: target.levelId });
  if (stage && stage.width > 0) {
    ui().set({ view: centerOn(ui().view, target.position, stage.width, stage.height) });
  }
}

/** Toucher sur le plan en mode Suivi : point de parcours, ou sélection d'une pastille. */
export function trackTap(p: Point, tolerance: number): void {
  const t = trk();
  if (t.drawing) {
    const paths = t.drawnPaths.length ? [...t.drawnPaths] : [[]];
    paths[paths.length - 1] = [...paths[paths.length - 1]!, p];
    trk().set({ drawnPaths: paths });
    return;
  }
  let best: { id: string; d: number } | null = null;
  for (const id of t.state.order) {
    const d = t.state.devices[id]!;
    if (d.levelId !== ui().levelId) continue;
    const dist = distance(d.pose.m, p);
    if (dist <= tolerance * 2 && (!best || dist < best.d)) best = { id, d: dist };
  }
  trk().set({ followId: best?.id ?? null });
}

export function startDrawing(): void {
  stopSource();
  const paths = trk().drawnPaths;
  trk().set({
    drawing: true,
    drawnPaths: paths.length === 0 || paths[paths.length - 1]!.length > 0 ? [...paths, []] : paths,
  });
}

export function nextDrawnPath(): void {
  const paths = trk().drawnPaths;
  if (paths.length >= 4) return ui().notify("4 parcours au maximum.");
  if (paths[paths.length - 1]?.length) trk().set({ drawnPaths: [...paths, []] });
}

export function clearDrawnPaths(): void {
  trk().set({ drawnPaths: [], drawing: false });
}

/** Ouvre (ou recrée) le plan de démonstration et passe en mode Suivi. */
export async function openDemoBuilding(): Promise<void> {
  const b = createDemoBuilding();
  await store.saveBuilding(b);
  openBuilding(b);
  enterTrackMode();
}

// ---------------------------------------------------------------------------
// Journal : rejouer et exporter (PRD B6, RETEX)
// ---------------------------------------------------------------------------

/** Rejoue une session enregistrée sur le plan, à la vitesse choisie (×1, ×2, ×4). */
export async function replaySession(sessionId: string): Promise<void> {
  const data = await journal.loadSession(sessionId);
  if (!data || data.messages.length === 0) return ui().notify("Session vide.");
  const current = usePlanStore.getState().building;
  if (current && current.metadata.version !== data.session.buildingVersion)
    ui().notify(
      `Attention : session enregistrée sur la version ${data.session.buildingVersion} du plan, ` +
        `rejouée sur la version ${current.metadata.version} (positions et pièces peuvent différer).`,
    );
  const label = `${data.session.label} — ${new Date(data.session.startedAt).toLocaleString("fr-FR")}`;
  confirmNewSession(() => {
    trk().set({ replaying: sessionId });
    startSource(new ReplaySource(data.messages, { speed: trk().speed, label }));
  });
}

/** Exporte une session en JSON RETEX (messages + bilan : alertes, pertes de liaison). */
export async function exportSession(sessionId: string): Promise<void> {
  const current = usePlanStore.getState().building;
  const data = await journal.loadSession(sessionId);
  if (!current || !data) return;
  // Pièces calculées sur la version du plan affichée pendant la session, si elle existe encore.
  const wanted = data.session.buildingVersion;
  const b =
    current.metadata.version === wanted
      ? current
      : ((await store.getVersion(current.id, wanted)) ?? current);
  const retex = buildRetex(b, data.session, data.messages);
  const day = new Date(data.session.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  downloadBlob(
    new Blob([JSON.stringify(retex, null, 1)], { type: "application/json" }),
    `retex-${slugify(b.name)}-${day}.json`,
  );
  ui().notify(
    `RETEX exporté : ${retex.alerts.length} alerte(s), ${data.messages.length} messages.` +
      (retex.warning ? ` Attention : ${retex.warning}` : "") +
      (b.metadata.version !== wanted
        ? ` Attention : version ${wanted} du plan introuvable, pièces calculées sur la version ${b.metadata.version}.`
        : ""),
  );
}

export function askDeleteSession(sessionId: string): void {
  ui().set({
    dialog: {
      kind: "confirm",
      title: "Supprimer cette session du journal ?",
      message:
        "Ses messages seront définitivement effacés de cet appareil (export RETEX impossible ensuite).",
      confirmLabel: "Supprimer",
      danger: true,
      onConfirm: () =>
        void journal
          .deleteSession(sessionId)
          .then(() => trk().set({ journalVersion: trk().journalVersion + 1 })),
    },
  });
}
