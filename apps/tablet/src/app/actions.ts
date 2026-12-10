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
  elementAnchor,
  findLevel,
  guessLevelOrder,
  levelExtent,
  levelToSvg,
  parseBuildingJson,
  rotationForEntrance,
  type Building,
  type Level,
  type PlanElement,
  type Point,
} from "@reperage/plan-schema";
import { buildElement, calibrateLevel, confirm, type ToolId } from "../domain/editing";
import { centerOn, fitView } from "../domain/view";
import * as store from "../services/db";
import { downloadBlob, slugify } from "../services/download";
import * as pipeline from "../services/pipeline";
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

export function openBuilding(b: Building): void {
  plan().open(b);
  ui().set({
    levelId: b.levels[0]?.id ?? null,
    mode: b.metadata.status === "validated" ? "consult" : "edit",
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
  ui().set({ levelId: null, work: {} });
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

export function addLevel(label: string): void {
  const order = guessLevelOrder(label) ?? plan().building?.levels.length ?? 0;
  const level = createLevel(label, order);
  plan().commit((b) => ({ ...b, levels: [...b.levels, level] }));
  ui().set({ levelId: level.id, selectedId: null, draft: [] });
}

export function renameLevel(levelId: string, label: string): void {
  const order = guessLevelOrder(label);
  plan().commit(updateLevel(levelId, (l) => ({ ...l, label, order: order ?? l.order })));
}

export function deleteLevel(levelId: string): void {
  plan().commit((b) => ({ ...b, levels: b.levels.filter((l) => l.id !== levelId) }));
  ui().set({ levelId: plan().building?.levels[0]?.id ?? null });
}

export function selectLevel(levelId: string): void {
  ui().set({
    levelId,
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
 * Importe un fichier sur le niveau courant. `auto` = enchaîne tout le
 * pipeline avec les coins détectés (chemin le plus rapide vers un premier plan).
 */
export async function importFile(file: File, auto = true): Promise<void> {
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
    ui().set({ busy: "Détection des coins du plan…" });
    const det = await pipeline.detectCorners(source);
    ui().setWork(levelId, {
      ...emptyWork(),
      stage: "corners",
      source,
      corners: det.corners,
      cornerConfidence: det.confidence,
    });
    ui().set({ timings: [...timings, ...det.timings] });
    if (auto) await applyCorners(levelId, det.corners, t0);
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
    ui().setWork(level.id, { stage: "corners", source, corners });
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
  ui().setWork(levelId, { stage: level?.source ? "ready" : "corners" });
}

/** Redresse + prétraite + analyse, affiche le plan, puis lance l'OCR. */
export async function applyCorners(
  levelId: string,
  corners: Quad,
  startedAt = performance.now(),
): Promise<void> {
  const work = ui().work[levelId];
  const level = findLevel(plan().building!, levelId);
  if (!work?.source || !level) return;
  try {
    const res = await pipeline.processLevel(level, work.source, corners, work.preprocess, (busy) =>
      ui().set({ busy }),
    );
    plan().commit(updateLevel(levelId, () => res.level));
    const total = Math.round(performance.now() - startedAt);
    ui().setWork(levelId, {
      stage: "ready",
      corners,
      rectified: res.rectified,
      preprocessed: res.preprocessed,
    });
    ui().set({
      busy: null,
      timings: [...ui().timings, ...res.timings, { step: "Total photo → plan", ms: total }],
      fitRequest: ui().fitRequest + 1,
      tool: "select",
    });
    ui().notify(
      `Premier plan affiché en ${(total / 1000).toFixed(1)} s — lecture du texte en cours…`,
    );
    void runOcr(levelId);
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

export async function runOcr(levelId: string): Promise<void> {
  const work = ui().work[levelId];
  // OCR sur l'image redressée BRUTE : mesuré sur plans/, le CLAHE dégrade
  // la lecture (14 étiquettes utiles contre 6 sur incendie-2).
  const image = work?.rectified ?? work?.preprocessed;
  if (!image) return;
  ui().setWork(levelId, { ocr: "running" });
  try {
    const level0 = findLevel(plan().building!, levelId)!;
    const res = await pipeline.runOcr(image, level0.scale.metersPerPixel);
    plan().commit(
      updateLevel(levelId, (l) => {
        const next = pipeline.applyOcr(l, res.labels);
        // Libellé du niveau lu sur le plan, si l'utilisateur ne l'a pas changé.
        const isDefault = /^(RDC|Niveau \d+)$/.test(l.label);
        return res.levelLabel && isDefault
          ? { ...next, label: res.levelLabel.label, order: res.levelLabel.order }
          : next;
      }),
    );
    ui().setWork(levelId, { ocr: "done" });
    ui().set({ timings: [...ui().timings, ...res.timings] });
    ui().notify(`Texte lu : ${res.labels.length} étiquette(s).`);
  } catch (e) {
    ui().setWork(levelId, { ocr: "error" });
    fail(e, "OCR");
  }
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
  const points = [...draft, p];
  const needed =
    { door: 2, calibrate: 2 }[tool as "door" | "calibrate"] ?? (isFreeTool(tool) ? Infinity : 1);
  if (points.length < needed) {
    ui().set({ draft: points });
    return;
  }
  if (tool === "calibrate") {
    ui().set({ draft: points });
    askCalibration(level, points[0]!, points[1]!);
    return;
  }
  if (tool === "entrance") {
    setEntranceAt(level, p);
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

function askCalibration(level: Level, a: Point, b: Point): void {
  ui().set({
    dialog: {
      kind: "prompt",
      title: "Étalonnage de l'échelle",
      label: "Distance réelle entre les deux points (mètres)",
      inputMode: "decimal",
      onSubmit: (v) => {
        const d = Number(v.replace(",", "."));
        if (!Number.isFinite(d) || d <= 0) return ui().notify("Distance invalide.");
        try {
          plan().commit(updateLevel(level.id, (l) => calibrateLevel(l, a, b, d)));
          ui().set({ draft: [], tool: "select", fitRequest: ui().fitRequest + 1 });
          const s = currentLevel()!.scale;
          ui().notify(
            `Échelle : ${(s.metersPerPixel * 100).toFixed(2)} cm/px (±${Math.round(s.uncertainty * 100)} %)`,
          );
        } catch (e) {
          fail(e, "Étalonnage");
        }
      },
    },
  });
}

/**
 * Place l'entrée de secours (point de départ des binômes) au point touché, ou
 * sur la porte / l'issue la plus proche. Utilisé en mode Modifier et en Suivi.
 */
export function setEntranceAt(level: Level, p: Point): void {
  const candidates = level.elements.filter((e) => e.kind === "door" || e.kind === "emergencyExit");
  const nearest = candidates
    .map((e) => ({ e, d: Math.hypot(elementAnchor(e)[0] - p[0], elementAnchor(e)[1] - p[1]) }))
    .sort((x, y) => x.d - y.d)[0];
  const ext = levelExtent(level);
  const tol = Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY) * 0.04;
  const target = nearest && nearest.d < tol ? nearest.e : null;
  plan().commit((b) => ({
    ...b,
    referenceEntrance: {
      levelId: level.id,
      ...(target ? { elementId: target.id } : {}),
      position: target ? elementAnchor(target) : p,
    },
  }));
  ui().set({ draft: [], tool: "select" });
  orientToEntrance();
  ui().notify("Entrée de référence enregistrée : le plan est orienté avec l'entrée en bas.");
}

/** Retire l'entrée de secours du plan (annulable avec Ctrl+Z). */
export function clearEntrance(): void {
  plan().commit((b) => {
    const { referenceEntrance: _removed, ...rest } = b;
    return rest;
  });
}

/** Oriente la vue avec l'entrée de référence en bas de l'écran. */
export function orientToEntrance(w = window.innerWidth, h = window.innerHeight - 160): void {
  const b = plan().building;
  const level = currentLevel();
  if (!b || !level) return;
  const entrance = b.referenceEntrance;
  const rotation =
    entrance && entrance.levelId === level.id ? rotationForEntrance(level, entrance.position) : 0;
  ui().set({ view: fitView(levelExtent(level), w, h, rotation) });
}

// ---------------------------------------------------------------------------
// Validation et versions
// ---------------------------------------------------------------------------

export async function validatePlan(): Promise<void> {
  const b = plan().building;
  if (!b) return;
  const now = new Date().toISOString();
  const validated: Building = {
    ...b,
    metadata: {
      ...b.metadata,
      version: b.metadata.version + 1,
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
  ui().set({ mode: "edit", highlightId: null });
}

export async function restoreVersion(data: Building): Promise<void> {
  plan().commit(() => ({ ...data, metadata: { ...data.metadata } }));
  ui().set({ dialog: null, mode: "edit", fitRequest: ui().fitRequest + 1 });
  ui().notify(`Version ${data.metadata.version} restaurée comme brouillon.`);
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export function exportJson(): void {
  const b = plan().building;
  if (!b) return;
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
