/**
 * Cas d'usage du suivi des binômes : source de données (passerelle ou
 * simulation), traitement des trames, actions du chef (engager, recaler,
 * changer d'étage, acquitter, voir), export de la session.
 */
import {
  createManualElement,
  type Level,
  type Point,
  type ReferenceEntrance,
} from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../config/tracking";
import {
  DEFAULT_CALIBRATION,
  beaconToPlan,
  engageAt,
  planFrameFor,
  recalibrate,
  relativeElevation,
  withRotation,
  uncertaintyRadius,
  type PlanFrame,
} from "../domain/beaconFrame";
import {
  levelGeometry,
  matchStep,
  mergeOpening,
  restartTrail,
  snapUnavailableReason,
  type LevelGeometry,
} from "../domain/mapMatching";
import { straightLegEnding, wallHeadingCheck } from "../domain/headingAlign";
import { matchStep as particleStep } from "../domain/particleFilter";
import { planScenarios } from "../domain/planWalk";
import { parseTelemetryLine } from "../domain/telemetry";
import {
  EMPTY_TRACKING,
  applyMessage,
  clearTrails,
  logEvent,
  resolveLevel,
  updateStale,
  type Team,
  type TrackingEvent,
} from "../domain/tracking";
import { centerOn, zoomAt } from "../domain/view";
import { playSound, unlockSound } from "../services/alarmSound";
import { downloadBlob, slugify } from "../services/download";
import {
  openSerialGateway,
  serialUnavailableReason,
  startSimulatedGateway,
  type LineSource,
  type SourceStatus,
} from "../services/gateway";
import { keepScreenOn } from "../services/wakeLock";
import { createCapture, type Capture } from "./capture";
import { addElement, usePlanStore } from "../store/planStore";
import {
  shownMatch,
  useTrackingStore,
  type ParticleMatch,
  type SnapMode,
} from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";
import { clearEntrance, selectLevel, setEntranceAt } from "./actions";

const tk = () => useTrackingStore.getState();
const ui = () => useUiStore.getState();
const plan = () => usePlanStore.getState();

let source: LineSource | null = null;
/** Test de données et enregistrement de la source courante. */
let capture: Capture | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
/** Lignes brutes de la session (export) ; hors store car jamais affichées. */
let rawLog: { at: number; line: string }[] = [];
const MAX_RAW_LINES = 50_000;
/** Binômes déjà signalés pour « Montée d'1 étage » depuis le dernier engagement. */
const climbedFloorAnnounced = new Set<string>();
/** Instant (ms) à partir duquel chercher la prochaine ligne droite d'un binôme (recalage du cap). */
const alignedAt = new Map<string, number>();

// ---------------------------------------------------------------------------
// Lecture des trames
// ---------------------------------------------------------------------------

/** Repère d'un niveau, recalculé seulement si le niveau ou l'entrée change. */
const frameCache = new WeakMap<
  Level,
  { entrance: ReferenceEntrance | undefined; frame: PlanFrame }
>();

/** Repère d'affichage d'un niveau (entrée et direction réglées, sinon murs ; axage de la config). */
export function frameForLevel(level: Level): PlanFrame {
  const entrance = plan().building?.referenceEntrance;
  const hit = frameCache.get(level);
  if (hit && hit.entrance === entrance) return hit.frame;
  const frame = planFrameFor(level, entrance?.position, TRACKING_CONFIG, entrance?.heading);
  frameCache.set(level, { entrance, frame });
  return frame;
}

/** Niveau où se trouve un binôme. */
export function teamLevelId(team: Team): string | null {
  return resolveLevel(
    plan().building,
    tk().teamLevels[team.id],
    team.beaconFloor,
    TRACKING_CONFIG.useBeaconFloor,
  );
}

// ---------------------------------------------------------------------------
// Recalage sur les murs
// ---------------------------------------------------------------------------

/** Géométrie des murs par niveau, recalculée seulement si le niveau change. */
const geoCache = new WeakMap<Level, LevelGeometry>();
export function geometryFor(level: Level): LevelGeometry {
  let g = geoCache.get(level);
  if (!g) {
    g = levelGeometry(level, TRACKING_CONFIG);
    geoCache.set(level, g);
  }
  return g;
}

/** Pourquoi le recalage sur les murs est inactif sur ce niveau (null = actif). */
export function snapReasonFor(level: Level): string | null {
  return snapUnavailableReason(level, geometryFor(level), TRACKING_CONFIG);
}

/** Entrée avec laquelle les recalages en cours ont été calculés. */
let matchedEntrance: ReferenceEntrance | undefined;

/** Recalcule la position recalée d'un binôme après une nouvelle mesure. */
function matchTeam(id: string, now: number) {
  const st = tk();
  const team = st.tracking.teams[id];
  const levelId = team ? teamLevelId(team) : null;
  const level = plan().building?.levels.find((l) => l.id === levelId);
  if (!team || !level) return;
  // Entrée ou direction modifiée : les recalages faits dans l'ancien repère sont oubliés.
  const entranceNow = plan().building?.referenceEntrance;
  if (entranceNow !== matchedEntrance) {
    matchedEntrance = entranceNow;
    tk().set({ matching: {}, particles: {} });
    return matchTeam(id, now);
  }
  const prev = st.matching[id];
  if (snapReasonFor(level)) {
    resetMatching(id);
    return;
  }
  const cal = calOf(id);
  const raw = beaconToPlan(team.position, cal, frameForLevel(level));
  // Le plan ne peut déplacer le point que dans la marge d'erreur des mesures.
  const budget = Math.max(
    TRACKING_CONFIG.minSnapBudgetM,
    uncertaintyRadius(team.distance, cal, TRACKING_CONFIG),
  );
  const learned = st.openings.filter((o) => o.levelId === level.id).map((o) => o.position);
  const { state, opening } = matchStep(
    prev ?? null,
    raw,
    level.id,
    geometryFor(level),
    learned,
    budget,
    now,
    TRACKING_CONFIG,
  );
  const patch: Partial<ReturnType<typeof tk>> = { matching: { ...st.matching, [id]: state } };
  if (opening) {
    const merged = mergeOpening(learned, opening.position, TRACKING_CONFIG.learnedOpeningRadiusM);
    if (merged.length > learned.length) {
      patch.openings = [
        ...st.openings,
        {
          id: `o${now}-${id}`,
          levelId: level.id,
          position: opening.position,
          angle: opening.angle,
          teamId: id,
          at: now,
          addedToPlan: false,
        },
      ];
      patch.tracking = logEvent(
        st.tracking,
        id,
        "warn",
        "Passage à travers un mur du plan : ouverture non prévue (plan à vérifier)",
        now,
      );
      if (st.soundOn) playSound("warn");
    }
  }
  st.set(patch);
  filterTeam(id, level, raw, now);
}

/** Même mesure passée dans le filtre particulaire (calculé quel que soit le mode affiché). */
function filterTeam(id: string, level: Level, raw: Point, now: number) {
  const prev = tk().particles[id];
  const filter = particleStep(prev?.filter ?? null, raw, now, level, id);
  if (!filter) return;
  const matched = filter.estimate;
  const sameLevel = prev?.levelId === level.id;
  const trail = sameLevel ? prev.trail : (prev?.trail ?? []);
  const last = trail[trail.length - 1];
  const moved = !last || Math.hypot(matched[0] - last.p[0], matched[1] - last.p[1]) > 0.05;
  const next: ParticleMatch = {
    levelId: level.id,
    matched,
    correction: [matched[0] - raw[0], matched[1] - raw[1]],
    againstWall: false,
    trail:
      !sameLevel || moved
        ? [...trail, { p: matched, at: now, gap: !sameLevel }].slice(
            -TRACKING_CONFIG.maxTrailPoints,
          )
        : trail,
    filter,
  };
  tk().set({ particles: { ...tk().particles, [id]: next } });
}

/** Oublie le recalage d'un binôme (après un calage manuel ou un changement d'étage). */
function resetMatching(id: string) {
  alignedAt.set(id, Date.now());
  const { [id]: _walls, ...matching } = tk().matching;
  const { [id]: _filter, ...particles } = tk().particles;
  tk().set({ matching, particles });
}

export function setSnapMode(snapMode: SnapMode): void {
  tk().set({ snapMode });
}

/** Ajoute au plan, comme porte, une ouverture détectée par le passage d'un binôme. */
export function addOpeningToPlan(openingId: string): void {
  const st = tk();
  const o = st.openings.find((x) => x.id === openingId);
  if (!o || o.addedToPlan) return;
  plan().commit(
    addElement(
      o.levelId,
      createManualElement({
        kind: "door",
        position: o.position,
        width: 0.9,
        angle: o.angle,
        swing: "unknown",
        note: `Passage détecté par le suivi (${o.teamId})`,
      }),
    ),
  );
  st.set({
    openings: st.openings.map((x) => (x.id === openingId ? { ...x, addedToPlan: true } : x)),
  });
  journal(o.teamId, "Ouverture ajoutée au plan comme porte par le chef");
  ui().notify("Porte ajoutée au plan (annulable avec Ctrl+Z en mode Modifier).");
}

function soundFor(events: TrackingEvent[]) {
  if (!tk().soundOn) return;
  const levels = new Set(events.map((e) => e.level));
  if (levels.has("alarm")) playSound("alarm");
  else if (levels.has("victim")) playSound("victim");
  else if (levels.has("warn")) playSound("warn");
}

/**
 * Recalage du cap sur les murs : sur une ligne droite assez longue, l'orientation
 * du binôme est tournée pour que sa marche suive l'axe des murs voisins. Le point
 * affiché ne bouge pas (le trajet passé pivote autour de lui). Voir domain/headingAlign.ts.
 */
function alignHeadingOnWalls(id: string, now: number) {
  if (!TRACKING_CONFIG.wallHeadingAlign) return;
  const team = teamOf(id);
  const levelId = team ? teamLevelId(team) : null;
  const level = plan().building?.levels.find((l) => l.id === levelId);
  if (!team || !level || snapReasonFor(level)) return;
  const since = alignedAt.get(id) ?? 0;
  const points = team.trail.filter((t) => t.levelId === level.id && t.at > since).map((t) => t.p);
  const leg = straightLegEnding(points, TRACKING_CONFIG);
  if (!leg) return;
  const cal = calOf(id);
  const frame = frameForLevel(level);
  const { lengthM, deltaDeg } = wallHeadingCheck(level, leg, cal, frame, TRACKING_CONFIG);
  if (lengthM < TRACKING_CONFIG.alignMinLegM) return; // ligne encore trop courte : on attend
  // Ligne droite évaluée : la suivante est jugée à part, corrigée ou non.
  alignedAt.set(id, now);
  if (deltaDeg === null) return;
  const rotationDeg = Math.max(-180, Math.min(180, cal.rotationDeg + deltaDeg));
  tk().set({
    calibrations: {
      ...tk().calibrations,
      [id]: withRotation(team.position, cal, frame, rotationDeg),
    },
  });
  journal(
    id,
    `Cap recalé sur les murs (${deltaDeg > 0 ? "+" : ""}${deltaDeg.toFixed(0)}°, ligne droite de ${lengthM.toFixed(0)} m)`,
  );
}

function handleLine(line: string) {
  const now = Date.now();
  if (rawLog.length < MAX_RAW_LINES) rawLog.push({ at: now, line });
  const msg = parseTelemetryLine(line);
  const st = tk();
  if (!msg) {
    // Les lignes « # … » sont des messages d'information de la passerelle.
    if (line.trim().startsWith("{")) st.set({ invalidLines: st.invalidLines + 1 });
    return;
  }
  const levelOf = (teamId: string, floor: number) =>
    resolveLevel(plan().building, tk().teamLevels[teamId], floor, TRACKING_CONFIG.useBeaconFloor);
  const { state, events } = applyMessage(st.tracking, msg, now, levelOf, TRACKING_CONFIG);
  st.set({ tracking: state, linesReceived: st.linesReceived + 1, lastLineAt: now, now });
  if (msg.type === "position") {
    // Dès qu'un point de départ est posé, la 1re trame d'un binôme est engagée sur ce point.
    const team = state.teams[msg.id];
    const entrance = plan().building?.referenceEntrance;
    if (!tk().placingStart && tk().autoEngage && team && !tk().calibrations[msg.id]) {
      climbedFloorAnnounced.delete(msg.id);
      alignedAt.set(msg.id, now);
      tk().set({
        calibrations: {
          ...tk().calibrations,
          [msg.id]: engageAt(team.position, team.distance, 0, team.elevation ?? 0),
        },
        ...(entrance && !tk().teamLevels[msg.id]
          ? { teamLevels: { ...tk().teamLevels, [msg.id]: entrance.levelId } }
          : {}),
      });
    }
    if (team && !tk().placingStart) {
      const relZ = relativeElevation(team.elevation, calOf(msg.id));
      const climbed =
        (relZ !== null && relZ >= TRACKING_CONFIG.floorClimbThresholdM) ||
        (relZ === null && team.beaconFloor >= 1);
      if (climbed && !climbedFloorAnnounced.has(msg.id)) {
        climbedFloorAnnounced.add(msg.id);
        tk().set({
          tracking: logEvent(tk().tracking, msg.id, "info", "Montée d'1 étage", now),
        });
      }
    }
    alignHeadingOnWalls(msg.id, now);
    matchTeam(msg.id, now);
  } else {
    // Victime : on retient la position affichée (recalée) du binôme à cet instant.
    const victim = state.victims[state.victims.length - 1];
    const shown = shownMatch(tk(), msg.id)?.matched;
    if (victim && shown)
      tk().set({ victimPositions: { ...tk().victimPositions, [victim.id]: shown } });
  }
  soundFor(events);
}

function handleStatus(status: SourceStatus) {
  tk().set({ status });
}

/** Branche une capture sur les messages d'une source. */
const handlersFor = (c: Capture) => ({
  onData: (chunk: string) => c.data(chunk),
  onLine: handleLine,
  onStatus: (s: SourceStatus) => {
    c.status(s);
    handleStatus(s);
  },
});

function tick() {
  const now = Date.now();
  const st = tk();
  const { state, events } = updateStale(st.tracking, now, TRACKING_CONFIG.staleAfterMs);
  st.set({ now, tracking: state });
  soundFor(events);
}

function resetSession() {
  rawLog = [];
  climbedFloorAnnounced.clear();
  alignedAt.clear();
  tk().set({
    tracking: EMPTY_TRACKING,
    calibrations: {},
    teamLevels: {},
    acked: {},
    selectedTeam: null,
    recalTeam: null,
    placingStart: false,
    autoEngage: false,
    matching: {},
    particles: {},
    openings: [],
    victimPositions: {},
    linesReceived: 0,
    invalidLines: 0,
    lastLineAt: null,
    startedAt: Date.now(),
    now: Date.now(),
  });
}

function startTicker() {
  if (ticker) clearInterval(ticker);
  ticker = setInterval(tick, 500);
  // Tablette : l'écran qui se verrouille couperait la réception et les alarmes.
  keepScreenOn(true);
}

// ---------------------------------------------------------------------------
// Source de données
// ---------------------------------------------------------------------------

export async function stopSource(): Promise<void> {
  const s = source;
  const c = capture;
  source = null;
  capture = null;
  if (ticker) clearInterval(ticker);
  ticker = null;
  keepScreenOn(false);
  tk().set({ source: "none", status: null, recalTeam: null });
  await s?.stop();
  await c?.close();
}

/** « Remettre le test à zéro » (le port reste ouvert). */
export function resetDataCheck(): void {
  if (capture) capture.resetCheck();
  else tk().set({ check: null });
}

/** Trajets de simulation suivant le plan ; undefined = trajets écrits à la main. */
function scenariosOnPlan() {
  const b = plan().building;
  const level = b?.levels.find((l) => l.id === b.referenceEntrance?.levelId);
  // Sans échelle étalonnée, les mètres du pied n'ont pas de sens sur le plan.
  if (!level || level.scale.uncertainty > TRACKING_CONFIG.maxScaleUncertaintyForSnap)
    return undefined;
  return planScenarios(level, frameForLevel(level), Math.random) ?? undefined;
}

/** Bouton « Tester avec de fausses données ». */
export async function startSimulation(): Promise<void> {
  await stopSource();
  resetSession();
  capture = createCapture(false);
  const scenarios = scenariosOnPlan();
  source = startSimulatedGateway(handlersFor(capture), scenarios);
  capture.activate();
  tk().set({ source: "simulation" });
  startTicker();
}

/** Bouton « Connecter la passerelle » (doit venir d'un clic : choix du port). */
export async function connectGateway(): Promise<void> {
  const reason = serialUnavailableReason();
  if (reason) {
    ui().notify(reason);
    return;
  }
  if (tk().source === "serial") {
    ui().notify("Passerelle déjà connectée : cliquez « Arrêter » avant de la reconnecter.");
    return;
  }
  const nextCapture = createCapture(true);
  let next: LineSource;
  try {
    next = await openSerialGateway(handlersFor(nextCapture));
  } catch (e) {
    await nextCapture.close();
    const name = (e as Error).name;
    ui().notify(
      name === "NotFoundError"
        ? "Aucun port choisi."
        : `Connexion impossible : ${(e as Error).message}`,
    );
    return;
  }
  // La source précédente (ex. simulation) s'arrête seulement si le port est choisi.
  const previous = source;
  const previousCapture = capture;
  source = null;
  capture = null;
  await previous?.stop();
  await previousCapture?.close();
  resetSession();
  source = next;
  capture = nextCapture;
  capture.activate();
  tk().set({
    source: "serial",
    autoEngage: true,
    placingStart: !plan().building?.referenceEntrance,
  });
  startTicker();
}

export function toggleSound(): void {
  const on = !tk().soundOn;
  if (on) {
    unlockSound();
    playSound("ok");
  }
  tk().set({ soundOn: on });
}

// ---------------------------------------------------------------------------
// Actions du chef
// ---------------------------------------------------------------------------

const teamOf = (id: string) => tk().tracking.teams[id];
const calOf = (id: string) => tk().calibrations[id] ?? DEFAULT_CALIBRATION;

function journal(teamId: string, text: string) {
  const st = tk();
  st.set({ tracking: logEvent(st.tracking, teamId, "info", text, Date.now()) });
}

/** « Engager » : le binôme est à l'entrée de secours, sa position actuelle devient l'origine. */
export function engageTeam(id: string): void {
  const team = teamOf(id);
  if (!team) return;
  const b = plan().building;
  const st = tk();
  const teamLevels = { ...st.teamLevels };
  if (b?.referenceEntrance) teamLevels[id] = b.referenceEntrance.levelId;
  climbedFloorAnnounced.delete(id);
  st.set({
    calibrations: {
      ...st.calibrations,
      [id]: engageAt(team.position, team.distance, calOf(id).rotationDeg, team.elevation ?? 0),
    },
    teamLevels,
  });
  resetMatching(id);
  journal(id, "Engagé à l'entrée de secours (position remise à zéro)");
  if (!b?.referenceEntrance)
    ui().notify("Pas d'entrée de secours sur ce plan : position approximative (centre du niveau).");
}

/** « Recaler » : le prochain toucher sur le plan donnera la vraie position. */
export function startRecalibration(id: string): void {
  tk().set({ recalTeam: id, selectedTeam: id });
}

export function cancelRecalibration(): void {
  tk().set({ recalTeam: null });
}

/** Appelé par le plan quand le chef touche la vraie position du binôme. */
export function recalibrateAt(p: Point, level: Level): void {
  const st = tk();
  const id = st.recalTeam;
  const team = id ? teamOf(id) : undefined;
  if (!id || !team) return;
  const cal = recalibrate(team.position, p, calOf(id), frameForLevel(level), team.distance);
  st.set({
    calibrations: { ...st.calibrations, [id]: cal },
    teamLevels: { ...st.teamLevels, [id]: level.id },
    recalTeam: null,
  });
  resetMatching(id);
  journal(id, `Recalé par le chef (${level.label})`);
}

/** Étage choisi à la main par le chef (la balise n'envoie pas encore l'étage). */
export function setTeamLevel(id: string, levelId: string): void {
  const st = tk();
  st.set({ teamLevels: { ...st.teamLevels, [id]: levelId } });
  resetMatching(id);
  const label = plan().building?.levels.find((l) => l.id === levelId)?.label ?? levelId;
  journal(id, `Étage changé par le chef : ${label}`);
}

/** Jauge d'orientation : fait pivoter le trajet du binôme autour de son départ. */
export function setTeamRotation(id: string, deg: number): void {
  const st = tk();
  const rotationDeg = Math.max(-180, Math.min(180, Math.round(deg)));
  st.set({ calibrations: { ...st.calibrations, [id]: { ...calOf(id), rotationDeg } } });
  resetMatching(id);
}

/** « Réinitialiser le tracé » : efface les trajets, garde tout le reste. */
export function clearTrace(): void {
  const st = tk();
  const now = Date.now();
  const restart = <M extends Parameters<typeof restartTrail>[0]>(all: Record<string, M>) =>
    Object.fromEntries(
      Object.entries(all).map(([id, m]) => [id, { ...m, ...restartTrail(m, now) }]),
    );
  st.set({
    tracking: clearTrails(st.tracking, now),
    matching: restart(st.matching),
    particles: restart(st.particles) as Record<string, ParticleMatch>,
  });
  journal("Chef", "Tracé réinitialisé par le chef");
}

/**
 * « Réinitialiser l'opération » : efface binômes, trajets, victimes, journal et
 * ouvertures, retire le point de départ du plan (annulable avec Ctrl+Z) et
 * attend que le chef en place un nouveau. La source de données reste connectée ;
 * chaque binôme sera engagé au nouveau départ dès sa première trame.
 */
export function resetOperation(): void {
  resetSession();
  if (plan().building?.referenceEntrance) clearEntrance();
  tk().set({ placingStart: true, autoEngage: true });
  journal("Chef", "Opération réinitialisée : placez le point de départ");
}

/** Toucher sur le plan pendant le placement du point de départ. */
export function placeStartAt(p: Point, level: Level): void {
  setEntranceAt(level, p);
  const st = tk();
  const calibrations = { ...st.calibrations };
  const teamLevels = { ...st.teamLevels };
  const now = Date.now();
  climbedFloorAnnounced.clear();
  alignedAt.clear();
  for (const team of Object.values(st.tracking.teams)) {
    calibrations[team.id] = engageAt(
      team.position,
      team.distance,
      calOf(team.id).rotationDeg,
      team.elevation ?? 0,
    );
    teamLevels[team.id] = level.id;
  }
  // Le repère a changé : on engage les binômes sur ce point et on repart d'un tracé propre.
  tk().set({
    calibrations,
    teamLevels,
    tracking: clearTrails(st.tracking, now),
    placingStart: false,
    autoEngage: true,
    matching: {},
    particles: {},
  });
  journal("Chef", `Point de départ placé (${level.label})`);
}

export function cancelPlacingStart(): void {
  tk().set({ placingStart: false });
}

export function acknowledgeAlarm(id: string): void {
  const team = teamOf(id);
  if (!team) return;
  const st = tk();
  st.set({ acked: { ...st.acked, [id]: team.stateSince } });
  journal(id, "Alarme acquittée par le chef");
}

/**
 * Position affichée d'un binôme (m, repère du plan) et son niveau : recalée
 * sur les murs si le recalage est actif, sinon mesure brute.
 */
export function teamPlanPosition(team: Team): { levelId: string; p: Point } | null {
  const levelId = teamLevelId(team);
  const level = plan().building?.levels.find((l) => l.id === levelId);
  if (!level) return null;
  const m = shownMatch(tk(), team.id);
  if (m && m.levelId === level.id) return { levelId: level.id, p: m.matched };
  return {
    levelId: level.id,
    p: beaconToPlan(team.position, calOf(team.id), frameForLevel(level)),
  };
}

/** « Voir » : affiche le niveau du binôme et centre la vue sur lui. */
export function focusTeam(id: string, stage: { width: number; height: number }): void {
  const team = teamOf(id);
  if (!team) return;
  tk().set({ selectedTeam: id });
  const where = teamPlanPosition(team);
  if (where) focusPoint(where.levelId, where.p, stage);
}

/** Affiche un niveau et centre la vue sur un point (m). */
export function focusPoint(
  levelId: string,
  p: Point,
  stage: { width: number; height: number },
): void {
  const changeLevel = levelId !== ui().levelId;
  if (changeLevel) selectLevel(levelId);
  // Après le recadrage éventuel du niveau, centrer et zoomer.
  setTimeout(
    () => {
      const v0 = ui().view;
      let v = centerOn(v0, p, stage.width, stage.height);
      if (v.scale < 30) v = zoomAt(v, 30 / v.scale, [stage.width / 2, stage.height / 2]);
      ui().set({ view: v });
    },
    changeLevel ? 60 : 0,
  );
}

/** Toucher sur le plan en mode suivi : sélectionne le binôme le plus proche. */
export function pickTeamAt(p: Point, level: Level, tolerance: number): boolean {
  let best: { id: string; d: number } | null = null;
  for (const team of Object.values(tk().tracking.teams)) {
    const where = teamPlanPosition(team);
    if (!where || where.levelId !== level.id) continue;
    const q = where.p;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d <= tolerance && (!best || d < best.d)) best = { id: team.id, d };
  }
  tk().set({ selectedTeam: best?.id ?? null });
  return best !== null;
}

/** Export de la session : lignes brutes horodatées + journal + victimes (JSON). */
export function exportSession(): void {
  const st = tk();
  const b = plan().building;
  const data = {
    exportedAt: new Date().toISOString(),
    startedAt: st.startedAt ? new Date(st.startedAt).toISOString() : null,
    source: st.source,
    building: b ? { id: b.id, name: b.name } : null,
    config: TRACKING_CONFIG,
    calibrations: st.calibrations,
    teamLevels: st.teamLevels,
    events: [...st.tracking.events].reverse(),
    victims: st.tracking.victims,
    openings: st.openings,
    lines: rawLog,
  };
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  downloadBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    `suivi-${slugify(b?.name ?? "intervention")}-${stamp}.json`,
  );
}

/** Passe au suivi ; sans entrée des secours, le prochain toucher du plan la place. */
export function follow(): void {
  useUiStore.getState().set({ mode: "track", tool: "select", draft: [], selectedId: null });
  if (!usePlanStore.getState().building?.referenceEntrance)
    tk().set({ placingStart: true, autoEngage: true });
}
