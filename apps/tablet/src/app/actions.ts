/**
 * Cas d'usage de l'application. Les composants React appellent ces fonctions
 * et ne contiennent aucune logique métier.
 */
import {
  STEP_LABELS_FR,
  imageQuad,
  type PreprocessOptions,
  type Quad,
} from "@reperage/plan-engine";
import {
  buildingToGeoJSON,
  createBuilding,
  createLevel,
  defaultEntranceHeading,
  elementAnchor,
  entranceViewRotation,
  findLevel,
  guessLevelOrder,
  levelExtent,
  levelToSvg,
  normalizeAngle,
  parseBuildingJson,
  syncReferenceEntrance,
  type Building,
  type Level,
  type PlanElement,
  type EquipmentType,
  type Point,
} from "@reperage/plan-schema";
import {
  applyDoorScaleEstimate,
  buildElement,
  calibrateBuildingLevel,
  confirm,
  estimateScaleFromDoors,
  replaceRescaledLevel,
  STANDARD_DOOR_WIDTH,
  type ToolId,
  nextVersionNumber,
} from "../domain/editing";
import { centerOn, fitView } from "../domain/view";
import { planFrameFor } from "../domain/beaconFrame";
import { withDefaultScale, type Reframed } from "../domain/reframe";
import { TRACKING_CONFIG } from "../config/tracking";
import { groupUnidentified, type WizardStep } from "../domain/wizard";
import * as store from "../services/db";
import { downloadBlob, slugify } from "../services/download";
import * as pipeline from "../services/pipeline";
import { getReaderKey, readPlan } from "../services/planReader";
import type { ReadGeometry } from "../domain/planReading";
import {
  addElement,
  removeElements,
  replaceElement,
  updateLevel,
  usePlanStore,
} from "../store/planStore";
import { emptyWork, useUiStore } from "../store/uiStore";

const ui = () => useUiStore.getState();
const plan = () => usePlanStore.getState();

function currentLevel(): Level | null {
  const b = plan().building;
  const id = ui().levelId;
  return b && id ? (findLevel(b, id) ?? null) : null;
}

function fail(e: unknown, context: string) {
  console.error(e);
  ui().set({ busy: null });
  ui().notify(`${context} : ${(e as Error).message ?? e}`);
}

// ---------------------------------------------------------------------------
// Bâtiments
// ---------------------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Sauvegarde automatique (différée) de chaque modification. */
export function startAutoSave(): () => void {
  return usePlanStore.subscribe((s, prev) => {
    if (!s.building || s.building === prev.building) return;
    const b = s.building;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(
      () => void store.saveBuilding(b).catch((e) => fail(e, "Sauvegarde")),
      400,
    );
  });
}

export async function newBuilding(name: string): Promise<void> {
  const b = createBuilding(name.trim() || "Bâtiment sans nom");
  const level = createLevel("RDC", 0);
  b.levels.push(level);
  await store.saveBuilding(b);
  openBuilding(b);
}

/** « Plan du 10/12 à 19:45 » : un nom d'office, modifiable en touchant le titre. */
const defaultPlanName = (now = new Date()) =>
  `Plan du ${now.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })} à ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;

/** Nouveau plan directement depuis une photo ou un fichier, sans rien saisir. */
export async function newPlanFromFile(file: File): Promise<void> {
  await newBuilding(defaultPlanName());
  await importFile(file);
}

export function openBuilding(b: Building): void {
  plan().open(b);
  ui().set({
    // On ouvre sur l'étage d'entrée, sinon le rez-de-chaussée.
    levelId:
      b.referenceEntrance?.levelId ??
      b.levels.find((l) => l.order === 0)?.id ??
      b.levels[0]?.id ??
      null,
    siteFlow: null,
    mode: b.metadata.status === "validated" ? "consult" : "edit",
    editStep: "review",
    selectedId: null,
    draft: [],
    tool: "select",
    work: {},
    timings: [],
    fitRequest: ui().fitRequest + 1,
  });
}

export async function openBuildingById(id: string): Promise<void> {
  const b = await store.loadBuilding(id);
  if (b) openBuilding(b);
}

export function closeBuilding(): void {
  plan().close();
  ui().set({ levelId: null, siteFlow: null, work: {} });
}

export function renameBuilding(name: string): void {
  plan().commit((b) => ({ ...b, name }));
}

export async function importBuildingJson(file: File): Promise<void> {
  const res = parseBuildingJson(await file.text());
  if (!res.ok) {
    ui().notify(`Fichier invalide : ${res.errors[0]}`);
    return;
  }
  await store.saveBuilding(res.value);
  openBuilding(res.value);
}

// ---------------------------------------------------------------------------
// Niveaux
// ---------------------------------------------------------------------------

/** Étage choisi en un toucher (libellé et rang). */
export function setFloor(levelId: string, label: string, order: number): void {
  plan().commit(updateLevel(levelId, (l) => ({ ...l, label, order })));
}

/** Ajoute un étage et passe à la prise de sa photo (depuis la consultation aussi). */
export function addLevel(label: string, rank?: number): void {
  const order = rank ?? guessLevelOrder(label) ?? plan().building?.levels.length ?? 0;
  const level = createLevel(label, order);
  plan().commit((b) => ({ ...b, levels: [...b.levels, level] }));
  ui().set({
    levelId: level.id,
    mode: "edit",
    editStep: "review",
    tool: "select",
    selectedId: null,
    draft: [],
    fitRequest: ui().fitRequest + 1,
  });
}

export function renameLevel(levelId: string, label: string): void {
  const order = guessLevelOrder(label);
  plan().commit(updateLevel(levelId, (l) => ({ ...l, label, order: order ?? l.order })));
}

export function deleteLevel(levelId: string): void {
  plan().commit((b) => {
    const { referenceEntrance, ...rest } = b;
    return {
      ...rest,
      // L'entrée des secours disparaît avec son étage.
      ...(referenceEntrance && referenceEntrance.levelId !== levelId ? { referenceEntrance } : {}),
      levels: b.levels.filter((l) => l.id !== levelId),
    };
  });
  ui().set({ levelId: plan().building?.levels[0]?.id ?? null });
}

export function selectLevel(levelId: string): void {
  ui().set({
    levelId,
    editStep: "review",
    selectedId: null,
    draft: [],
    highlightId: null,
    fitRequest: ui().fitRequest + 1,
  });
}

// ---------------------------------------------------------------------------
// Import et traitement d'une image
// ---------------------------------------------------------------------------

/**
 * Importe un fichier sur le niveau courant, le cadre et l'analyse sans rien demander
 * (ADR 0023) ; le recadrage reste proposé ensuite. On ne s'arrête au cadrage que si le plan
 * n'a pas été repéré sur la photo (confiance nulle).
 */
export async function importFile(file: File): Promise<void> {
  const levelId = ui().levelId;
  if (!levelId) return;
  try {
    let page = 1;
    if (pipeline.isPdf(file)) {
      ui().set({ busy: "Lecture du PDF…" });
      const pages = await pipeline.pdfPageCount(file);
      if (pages > 1) {
        ui().set({ busy: null });
        page = await new Promise<number>((resolve) =>
          ui().set({ dialog: { kind: "pdfPage", pages, onPick: resolve } }),
        );
      }
    }
    const t0 = performance.now();
    ui().set({ busy: "Décodage de l'image…", timings: [] });
    const { source, timings } = await pipeline.importFile(file, page);
    // Lecture en ligne (ADR 0029), lancée en parallèle de la détection locale : la zone du
    // dessin et les murs du modèle remplacent ceux détectés localement.
    const key = getReaderKey();
    const reading = key ? readPlan(source.raster, key) : null;
    ui().set({ busy: "Détection des coins du plan…" });
    const det = await pipeline.detectCorners(source);
    let drawing = det.drawing;
    let read: ReadGeometry | undefined;
    const readTimings: { step: string; ms: number }[] = [];
    if (reading) {
      ui().set({ busy: "Lecture du plan par l'IA en ligne (≈ 40 s)…" });
      const res = await reading;
      readTimings.push({ step: res.reason ? "ia-plan (échec)" : "ia-plan", ms: res.ms });
      if (!res.geometry) {
        ui().notify(`Lecture IA indisponible (${res.reason}) : détection locale utilisée.`);
      } else {
        drawing = res.drawing ?? drawing;
        read = res.geometry.walls.length ? res.geometry : undefined;
      }
    }
    ui().setWork(levelId, {
      ...emptyWork(),
      stage: "corners",
      source,
      corners: det.corners,
      drawing,
      read,
      cornerConfidence: det.confidence,
    });
    ui().set({ timings: [...timings, ...det.timings, ...readTimings] });
    if (det.confidence > 0) await applyCorners(levelId, det.corners, t0);
    else ui().set({ busy: null });
  } catch (e) {
    fail(e, "Import");
  }
}

/** Revient à l'ajustement des coins (en rechargeant l'image si nécessaire). */
export async function editCorners(): Promise<void> {
  const level = currentLevel();
  if (!level?.source) return;
  try {
    const work = ui().work[level.id];
    let source = work?.source;
    if (!source) {
      ui().set({ busy: "Chargement de l'image source…" });
      const blob = await store.getImage(level.source.imageId);
      if (!blob) throw new Error("image source introuvable");
      source = await pipeline.reloadSource(level, blob);
    }
    const corners = level.source.corners
      ? pipeline.toWorkCorners(level.source.corners as Quad, source.factor)
      : imageQuad(source.raster);
    // Le dessin n'est pas enregistré : on le repère à nouveau pour écarter la légende.
    const drawing = work?.drawing ?? (await pipeline.detectCorners(source)).drawing;
    ui().setWork(level.id, {
      stage: "corners",
      source,
      corners,
      drawing,
      cornerConfidence: undefined,
    });
    ui().set({ busy: null });
  } catch (e) {
    fail(e, "Coins");
  }
}

export function setCorners(levelId: string, corners: Quad): void {
  ui().setWork(levelId, { corners });
}

export function resetCornersToImage(levelId: string): void {
  const src = ui().work[levelId]?.source;
  if (src) ui().setWork(levelId, { corners: imageQuad(src.raster) });
}

export function cancelCorners(levelId: string): void {
  const level = currentLevel();
  ui().setWork(levelId, { stage: level?.source ? "ready" : "photo" });
}

/** Étape « Photo » sur un niveau qui a déjà un plan : reprendre une photo. */
export function retakePhoto(levelId: string): void {
  ui().setWork(levelId, { stage: "photo" });
}

/** Revient au plan déjà analysé sans changer de photo. */
export function cancelRetake(levelId: string): void {
  ui().setWork(levelId, { stage: "ready" });
}

/**
 * Navigation dans le parcours (indicateur d'étapes). On ne revient qu'à une étape déjà
 * atteinte ; changer d'étape repose l'outil sur « Sélection » pour un écran prévisible.
 */
export async function goToStep(step: WizardStep): Promise<void> {
  const level = currentLevel();
  if (!level) return;
  ui().set({
    tool: "select",
    draft: [],
    selectedId: null,
    highlightId: null,
    groupIds: [],
    identifySkipped: null,
  });
  if (step === "photo") return retakePhoto(level.id);
  if (step === "frame") return editCorners();
  if (ui().work[level.id]?.stage !== "ready") ui().setWork(level.id, { stage: "ready" });
  // Chaque étape commence avec le plan entier à l'écran.
  ui().set({ editStep: step, fitRequest: ui().fitRequest + 1 });
}

/**
 * Vue centrée sur un point et assez zoomée pour lire un pictogramme : au moins 2,5 fois
 * la vue « plan entier » (sans dézoomer si l'utilisateur est déjà plus près).
 */
function focusView(level: Level, p: Point, w: number, h: number) {
  const v = ui().view;
  const fit = fitView(levelExtent(level), w, h, v.rotation);
  const target = Math.max(v.scale, fit.scale * 2.5);
  return centerOn({ ...v, scale: target }, p, w, h);
}

/** Vue qui montre tous les symboles d'un groupe (zoomée sur un symbole seul). */
function groupView(level: Level, ids: string[], w: number, h: number) {
  const pts = level.elements.filter((e) => ids.includes(e.id)).map(elementAnchor);
  if (pts.length <= 1) return focusView(level, pts[0] ?? [0, 0], w, h);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const v = fitView(
    { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
    w,
    h,
    ui().view.rotation,
    90,
  );
  const close = focusView(level, pts[0]!, w, h);
  return v.scale > close.scale ? close : v;
}

/** Affiche le prochain groupe à identifier, ou termine l'identification. */
function showNextGroup(w: number, h: number): void {
  const level = currentLevel();
  const skipped = ui().identifySkipped;
  if (!level || skipped === null) return;
  const groups = groupUnidentified(level, ui().work[level.id]?.rectified);
  const g = groups.find((ids) => ids.some((id) => !skipped.includes(id)));
  if (!g) return stopIdentify();
  // Pour reconnaître un pictogramme, il faut voir la photo : on la rend bien visible.
  ui().set({
    selectedId: g[0]!,
    groupIds: g,
    tool: "select",
    view: groupView(level, g, w, h),
    showBackground: true,
    backgroundOpacity: Math.max(ui().backgroundOpacity, 0.85),
  });
}

/** « Identifier les symboles » : une question par groupe de symboles identiques. */
export function startIdentify(w: number, h: number): void {
  ui().set({ identifySkipped: [], identifyDone: 0 });
  showNextGroup(w, h);
}

export function stopIdentify(): void {
  ui().set({
    identifySkipped: null,
    groupIds: [],
    selectedId: null,
    fitRequest: ui().fitRequest + 1,
  });
}

/**
 * Réponse à « Quel est ce symbole ? » pour tout le groupe affiché : un type d'équipement
 * (confirmé) ou `null` pour « ce n'est pas un symbole » (supprimés). Puis groupe suivant.
 */
export function answerGroup(type: EquipmentType | null, w: number, h: number): void {
  const level = currentLevel();
  const ids = ui().groupIds;
  if (!level || ids.length === 0) return;
  if (type === null) plan().commit(removeElements(level.id, ids));
  else
    plan().commit(
      updateLevel(level.id, (l) => ({
        ...l,
        elements: l.elements.map((e) =>
          ids.includes(e.id) && e.kind === "equipment" ? confirm({ ...e, equipmentType: type }) : e,
        ),
      })),
    );
  ui().set({ groupIds: [], identifyDone: ui().identifyDone + 1 });
  showNextGroup(w, h);
}

/** Retire un intrus du groupe affiché : la réponse ne s'appliquera pas à lui. */
export function excludeFromGroup(id: string): void {
  const rest = ui().groupIds.filter((i) => i !== id);
  if (rest.length === 0) return;
  const selected = ui().selectedId;
  ui().set({
    groupIds: rest,
    selectedId: selected && rest.includes(selected) ? selected : rest[0]!,
  });
}

export function skipGroup(w: number, h: number): void {
  ui().set({
    identifySkipped: [...(ui().identifySkipped ?? []), ...ui().groupIds],
    identifyDone: ui().identifyDone + 1,
  });
  showNextGroup(w, h);
}

/**
 * Enregistre un niveau analysé : échelle par défaut, et entrée des secours replacée (même
 * photo recadrée) ou retirée (autre photo).
 */
function placeProcessedLevel(b: Building, level: Level, move: Reframed["move"]): Building {
  const { referenceEntrance: e, ...rest } = b;
  let entrance = e;
  if (e && e.levelId === level.id) {
    if (!move) entrance = undefined;
    else {
      const position = move(e.position);
      const h = e.heading;
      const ahead =
        h === undefined ? null : move([e.position[0] + Math.cos(h), e.position[1] + Math.sin(h)]);
      entrance = {
        ...e,
        position,
        ...(ahead ? { heading: Math.atan2(ahead[1] - position[1], ahead[0] - position[0]) } : {}),
      };
    }
  }
  const next: Building = {
    ...rest,
    ...(entrance ? { referenceEntrance: entrance } : {}),
    levels: b.levels.map((l) => (l.id === level.id ? level : l)),
  };
  return replaceRescaledLevel(next, withDefaultScale(level));
}

/** Recharge l'image redressée d'un plan rouvert, pour regrouper à nouveau ses symboles. */
export async function ensureRectified(levelId: string): Promise<void> {
  const building = plan().building;
  const source = building && findLevel(building, levelId)?.source;
  if (!source?.rectifiedImageId || ui().work[levelId]?.rectified) return;
  const blob = await store.getImage(source.rectifiedImageId);
  if (!blob) return;
  const rectified = await pipeline.loadRectified(blob);
  const zone = source.preprocessing?.drawingZone as [number, number, number, number] | undefined;
  ui().setWork(levelId, { rectified, zone });
}

/** Redresse + prétraite + analyse, affiche le plan, sans lire les textes. */
export async function applyCorners(
  levelId: string,
  corners: Quad,
  startedAt = performance.now(),
): Promise<void> {
  const work = ui().work[levelId];
  const level = findLevel(plan().building!, levelId);
  if (!work?.source || !level) return;
  try {
    const res = await pipeline.processLevel(
      level,
      work.source,
      corners,
      work.preprocess,
      (busy) => ui().set({ busy }),
      work.drawing,
      work.read,
    );
    const lost = !res.move && level.elements.some((e) => e.status !== "auto");
    plan().commit((b) => placeProcessedLevel(b, res.level, res.move));
    const total = Math.round(performance.now() - startedAt);
    ui().setWork(levelId, {
      stage: "ready",
      corners,
      rectified: res.rectified,
      preprocessed: res.preprocessed,
      zone: res.zone,
    });
    ui().set({
      busy: null,
      timings: [...ui().timings, ...res.timings, { step: "Total photo → plan", ms: total }],
      fitRequest: ui().fitRequest + 1,
      tool: "select",
      editStep: "review",
      selectedId: null,
    });
    ui().notify(
      `Premier plan affiché en ${(total / 1000).toFixed(1)} s.` +
        (lost ? " Nouvelle photo : les corrections précédentes sont à refaire." : ""),
    );
  } catch (e) {
    fail(e, "Traitement");
  }
}

/** Relance l'analyse avec de nouvelles options de prétraitement. */
export async function reprocess(levelId: string, options: PreprocessOptions): Promise<void> {
  ui().setWork(levelId, { preprocess: options });
  const level = findLevel(plan().building!, levelId);
  let work = ui().work[levelId];
  if (!work?.source) {
    await editCorners();
    work = ui().work[levelId];
  }
  const corners =
    work?.corners ??
    (level?.source?.corners && work?.source
      ? pipeline.toWorkCorners(level.source.corners as Quad, work.source.factor)
      : undefined);
  if (corners) await applyCorners(levelId, corners);
}

export async function previewPreprocess(levelId: string, options: PreprocessOptions) {
  const rectified = ui().work[levelId]?.rectified;
  if (!rectified) return null;
  return pipeline.previewPreprocess(rectified, options);
}

export const stepLabel = (step: string) => STEP_LABELS_FR[step] ?? step;

// ---------------------------------------------------------------------------
// Édition
// ---------------------------------------------------------------------------

/** Point saisi avec l'outil courant (coordonnées monde, mètres). */
export function toolPoint(p: Point): void {
  const { tool, draft, toolOptions } = ui();
  const level = currentLevel();
  if (!level) return;
  const needed =
    { door: 2, calibrate: 2, doorScale: 2 }[tool as "door" | "calibrate" | "doorScale"] ??
    (isFreeTool(tool) ? Infinity : 1);
  // Après une saisie annulée, le brouillon est complet : on repart de ce toucher.
  const points = draft.length >= needed ? [p] : [...draft, p];
  if (points.length < needed) {
    ui().set({ draft: points });
    return;
  }
  if (tool === "calibrate" || tool === "doorScale") {
    ui().set({ draft: points });
    askCalibration(level, points[0]!, points[1]!, tool === "doorScale");
    return;
  }
  if (tool === "entrance") {
    setEntranceAt(level, p);
    return;
  }
  if (tool === "entranceHeading") {
    pointEntranceHeading(p);
    return;
  }
  if (tool === "label") {
    ui().set({
      dialog: {
        kind: "prompt",
        title: "Nouveau texte",
        label: "Texte (nom ou numéro de pièce…)",
        onSubmit: (text) =>
          text.trim() &&
          addBuilt(level.id, buildElement("label", points, toolOptions, text.trim())),
      },
    });
    return;
  }
  addBuilt(level.id, buildElement(tool, points, toolOptions));
}

export const isFreeTool = (t: ToolId) =>
  t === "wall" || t === "room" || t === "stair" || t === "route";

/** Termine un tracé libre (mur, pièce, escalier, cheminement). */
export function finishDraft(): void {
  const { tool, draft, toolOptions } = ui();
  const level = currentLevel();
  if (!level) return;
  if (tool === "room") {
    if (draft.length < 3) return ui().notify("Une pièce demande au moins 3 points.");
    ui().set({
      dialog: {
        kind: "prompt",
        title: "Nom de la pièce",
        label: "Nom ou numéro (facultatif)",
        onSubmit: (name) =>
          addBuilt(level.id, buildElement("room", draft, toolOptions, name.trim() || undefined)),
      },
    });
    return;
  }
  const el = buildElement(tool, draft, toolOptions);
  if (!el) return ui().notify("Pas assez de points.");
  addBuilt(level.id, el);
}

export function cancelDraft(): void {
  ui().set({ draft: [] });
}

function addBuilt(levelId: string, el: PlanElement | null): void {
  if (!el) return;
  plan().commit(addElement(levelId, el));
  ui().set({ draft: [], selectedId: el.id });
}

export function deleteSelected(): void {
  const { selectedId, levelId } = ui();
  if (!selectedId || !levelId) return;
  plan().commit(removeElements(levelId, [selectedId]));
  ui().set({ selectedId: null });
}

export function confirmSelected(): void {
  const level = currentLevel();
  const el = level?.elements.find((e) => e.id === ui().selectedId);
  if (level && el) plan().commit(replaceElement(level.id, confirm(el)));
}

export function updateSelected(patch: Partial<PlanElement>): void {
  const level = currentLevel();
  const el = level?.elements.find((e) => e.id === ui().selectedId);
  if (level && el)
    plan().commit(replaceElement(level.id, confirm({ ...el, ...patch } as PlanElement)));
}

/** Confirme toutes les détections auto du niveau (après vérification visuelle). */
export function confirmAll(): void {
  const level = currentLevel();
  if (!level) return;
  plan().commit(updateLevel(level.id, (l) => ({ ...l, elements: l.elements.map(confirm) })));
}

/** Passe à l'élément suivant à vérifier (confiance croissante). */
export function focusNextToReview(queue: PlanElement[], w: number, h: number): void {
  const current = ui().selectedId;
  const idx = queue.findIndex((e) => e.id === current);
  const next = queue[(idx + 1) % Math.max(1, queue.length)];
  if (!next) return ui().notify("Rien à vérifier : tout est confirmé.");
  ui().set({
    selectedId: next.id,
    tool: "select",
    view: centerOn(ui().view, elementAnchor(next), w, h),
  });
}

/**
 * Demande la distance réelle entre les deux points touchés. Échelle « par
 * porte » (EF-P5) : distance pré-remplie à 0,90 m (modifiable), méthode
 * `doorWidth`, incertitude ±10 % au moins.
 */
function askCalibration(level: Level, a: Point, b: Point, door = false): void {
  // Points en pixels de l'image redressée : indépendants d'un changement d'échelle.
  const mpp = level.scale.metersPerPixel;
  const aPx: Point = [a[0] / mpp, a[1] / mpp];
  const bPx: Point = [b[0] / mpp, b[1] / mpp];
  ui().set({
    dialog: {
      kind: "prompt",
      title: door ? "Échelle par porte" : "Étalonnage de l'échelle",
      label: door
        ? "Largeur de la porte touchée (mètres ; porte standard : 0,90)"
        : "Distance réelle entre les deux points (mètres)",
      initial: door ? formatMeters(STANDARD_DOOR_WIDTH) : undefined,
      inputMode: "decimal",
      onSubmit: (v) => {
        const d = Number(v.replace(",", "."));
        if (!Number.isFinite(d) || d <= 0) {
          ui().set({ draft: [] });
          return ui().notify("Distance invalide.");
        }
        try {
          // Recalcul sur le niveau À JOUR (il a pu changer pendant la saisie).
          plan().commit((bld) => calibrateBuildingLevel(bld, level.id, aPx, bPx, d, door));
          announceScale();
        } catch (e) {
          ui().set({ draft: [] });
          fail(e, "Étalonnage");
        }
      },
    },
  });
}

const formatMeters = (m: number) => m.toFixed(2).replace(".", ",");

/** Après un changement d'échelle : recadrage et annonce de la nouvelle échelle. */
function announceScale(): void {
  ui().set({ draft: [], tool: "select", fitRequest: ui().fitRequest + 1 });
  const s = currentLevel()?.scale;
  if (s)
    ui().notify(
      `Échelle : ${(s.metersPerPixel * 100).toFixed(2)} cm/px (±${Math.round(s.uncertainty * 100)} %)`,
    );
}

/** Échelle estimée par la médiane des largeurs des portes du niveau (supposées de 90 cm). */
export function applyDoorScaleFromDetections(): void {
  const level = currentLevel();
  if (!level) return;
  const est = estimateScaleFromDoors(level);
  if (!est) return ui().notify("Aucune porte détectée : utilisez « Échelle par porte ».");
  plan().commit((b) => replaceRescaledLevel(b, applyDoorScaleEstimate(level, est)));
  announceScale();
}

/**
 * Place l'entrée de secours (point de départ des binômes) au point touché, ou
 * sur la porte / l'issue la plus proche. Utilisé en numérisation et en Suivi.
 */
export function setEntranceAt(level: Level, p: Point): void {
  const candidates = level.elements.filter((e) => e.kind === "door" || e.kind === "emergencyExit");
  const nearest = candidates
    .map((e) => ({ e, d: Math.hypot(elementAnchor(e)[0] - p[0], elementAnchor(e)[1] - p[1]) }))
    .sort((x, y) => x.d - y.d)[0];
  const ext = levelExtent(level);
  // N'aimante sur une porte/issue que si on touche vraiment dessus (pas à 2,5 m dans un escalier).
  const tol = Math.min(0.8, Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY) * 0.04);
  const target = nearest && nearest.d < tol ? nearest.e : null;
  const position = target ? elementAnchor(target) : p;
  plan().commit((b) => ({
    ...b,
    referenceEntrance: {
      levelId: level.id,
      ...(target ? { elementId: target.id } : {}),
      position,
      heading: proposedEntranceHeading(level, position, target ?? undefined),
    },
  }));
  // Recadrage par le canevas (sa taille réelle) : direction d'entrée vers le haut.
  ui().set({ draft: [], tool: "select", fitRequest: ui().fitRequest + 1 });
  ui().notify(
    "Entrée enregistrée, flèche vers l'intérieur : vérifiez la direction d'entrée (orange).",
  );
}

/** Retire l'entrée de secours du plan (annulable avec Ctrl+Z). */
export function clearEntrance(): void {
  plan().commit((b) => {
    const { referenceEntrance: _removed, ...rest } = b;
    return rest;
  });
}

/** Direction proposée : alignée sur les murs de l'entrée, sinon règle géométrique. */
function proposedEntranceHeading(level: Level, position: Point, target?: PlanElement): number {
  const frame = planFrameFor(level, position, { ...TRACKING_CONFIG, headingOffsetDeg: 0 });
  return frame.entrySource === "center"
    ? defaultEntranceHeading(level, position, target)
    : frame.entryAngle;
}

/** Tourne la direction d'entrée de `delta` radians (boutons ⟲ / ⟳ / demi-tour). */
export function rotateEntranceHeading(delta: number): void {
  const e = plan().building?.referenceEntrance;
  if (!e) return;
  const level = plan().building && findLevel(plan().building!, e.levelId);
  const current = e.heading ?? (level ? defaultEntranceHeading(level, e.position) : 0);
  // La vue ne bouge pas : c'est la flèche qui tourne (⌂ ré-oriente la vue ensuite).
  plan().commit((b) => ({
    ...b,
    referenceEntrance: { ...e, heading: normalizeAngle(current + delta) },
  }));
}

/** Direction d'entrée = de l'entrée vers le point touché. */
function pointEntranceHeading(p: Point): void {
  const b0 = plan().building;
  // Position à jour si la porte désignée a été déplacée.
  const e = b0 && syncReferenceEntrance(b0).referenceEntrance;
  ui().set({ draft: [], tool: "select" });
  if (!e) return ui().notify("Désignez d'abord l'entrée des secours.");
  if (Math.hypot(p[0] - e.position[0], p[1] - e.position[1]) < 1e-6) return;
  const heading = Math.atan2(p[1] - e.position[1], p[0] - e.position[0]);
  plan().commit((b) => ({ ...b, referenceEntrance: { ...e, heading } }));
}

/** Oriente la vue avec la direction d'entrée vers le haut (entrée en bas de l'écran). */
export function orientToEntrance(w = window.innerWidth, h = window.innerHeight - 160): void {
  const b = plan().building;
  const level = currentLevel();
  if (!b || !level) return;
  const entrance = b.referenceEntrance;
  const rotation =
    entrance && entrance.levelId === level.id ? entranceViewRotation(level, entrance) : 0;
  ui().set({ view: fitView(levelExtent(level), w, h, rotation) });
}

// ---------------------------------------------------------------------------
// Validation et versions
// ---------------------------------------------------------------------------

export async function validatePlan(): Promise<void> {
  const current = plan().building;
  if (!current) return;
  // L'entrée suit sa porte/issue si celle-ci a été déplacée depuis.
  const b = syncReferenceEntrance(current);
  const now = new Date().toISOString();
  // Numéro strictement croissant, même après une restauration ou un « annuler » : une version
  // enregistrée n'est jamais écrasée (le journal du suivi s'y réfère).
  const existing = await store.listVersions(b.id);
  const version = nextVersionNumber(
    b.metadata.version,
    existing.map((v) => v.version),
  );
  const validated: Building = {
    ...b,
    metadata: {
      ...b.metadata,
      version,
      status: "validated",
      validatedAt: now,
      updatedAt: now,
    },
  };
  plan().live(() => validated);
  // live() repasse en brouillon : on rétablit le statut validé.
  usePlanStore.setState({ building: validated });
  await store.addVersion(validated);
  await store.saveBuilding(validated);
  ui().set({ mode: "consult", tool: "select", selectedId: null, draft: [] });
  ui().notify(`Version ${validated.metadata.version} validée.`);
}

export function enterEditMode(): void {
  ui().set({ mode: "edit", editStep: "review", highlightId: null });
}

export async function restoreVersion(data: Building): Promise<void> {
  plan().commit(() => ({ ...data, metadata: { ...data.metadata } }));
  ui().set({ dialog: null, mode: "edit", editStep: "review", fitRequest: ui().fitRequest + 1 });
  ui().notify(`Version ${data.metadata.version} restaurée comme brouillon.`);
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export function exportJson(): void {
  const current = plan().building;
  if (!current) return;
  const b = syncReferenceEntrance(current);
  downloadBlob(
    new Blob([JSON.stringify(b, null, 2)], { type: "application/json" }),
    `${slugify(b.name)}.plan.json`,
  );
}

/** Export au format annotation (data/annotations/<nom-image>.json). */
export function exportAnnotation(): void {
  const b = plan().building;
  const level = currentLevel();
  if (!b || !level) return;
  const stem = (level.source?.fileName ?? "plan").replace(/\.[^.]+$/, "");
  const single: Building = {
    ...b,
    levels: [
      {
        ...level,
        source: level.source && { ...level.source, fileName: `plans/${level.source.fileName}` },
      },
    ],
  };
  downloadBlob(
    new Blob([JSON.stringify(single, null, 2)], { type: "application/json" }),
    `${stem}.json`,
  );
}

/** Image redressée du niveau (celle que décrivent les coordonnées en pixels du JSON). */
export async function exportRectifiedImage(): Promise<void> {
  const b = plan().building;
  const level = currentLevel();
  const id = level?.source?.rectifiedImageId;
  if (!b || !level || !id) return;
  const blob = await store.getImage(id);
  if (!blob) return ui().notify("Image redressée introuvable sur cet appareil.");
  const ext = blob.type === "image/png" ? "png" : "jpg";
  downloadBlob(blob, `${slugify(b.name)}-${slugify(level.label)}-redresse.${ext}`);
}

export function exportSvg(): void {
  const b = plan().building;
  const level = currentLevel();
  if (!b || !level) return;
  downloadBlob(
    new Blob([levelToSvg(b, level)], { type: "image/svg+xml" }),
    `${slugify(b.name)}-${slugify(level.label)}.svg`,
  );
}

export function exportGeoJson(): void {
  const b = plan().building;
  if (!b) return;
  downloadBlob(
    new Blob([JSON.stringify(buildingToGeoJSON(b), null, 2)], { type: "application/geo+json" }),
    `${slugify(b.name)}.geojson`,
  );
}
