/** État de l'interface (non persistant dans le plan). */
import type { ReadGeometry } from "../domain/planReading";
import { create } from "zustand";
import { ELEMENT_KINDS, type ElementKind, type Point } from "@reperage/plan-schema";
import {
  DEFAULT_PREPROCESS,
  type PreprocessOptions,
  type Quad,
  type RasterImage,
  type StepTiming,
} from "@reperage/plan-engine";
import { DEFAULT_TOOL_OPTIONS, type ToolId, type ToolOptions } from "../domain/editing";
import { IDENTITY_VIEW, type View } from "../domain/view";
import type { EditStep } from "../domain/wizard";
import type { ImportedSource } from "../services/pipeline";

/** edit = Modifier le plan, consult = Consultation, track = Suivi des binômes. */
export type Mode = "edit" | "consult" | "track";
export type Theme = "dark" | "light";

/** Données de travail d'un niveau, en mémoire uniquement. */
export type LevelWork = {
  /** « photo » : nouvelle photo demandée alors que le niveau a déjà un plan. */
  stage: "photo" | "corners" | "ready";
  source?: ImportedSource;
  corners?: Quad;
  /** Coins du dessin dans la photo : seule cette partie est analysée. */
  drawing?: Quad | undefined;
  /** Murs et portes lus par l'IA en ligne (px de l'image de travail). */
  read?: ReadGeometry | undefined;
  cornerConfidence?: number;
  rectified?: RasterImage;
  preprocessed?: RasterImage;
  preprocess: PreprocessOptions;
  /** Zone du dessin dans l'image redressée [x, y, l, h] ; le reste contient la légende. */
  zone?: [number, number, number, number] | undefined;
};

export type Dialog =
  | {
      kind: "confirm";
      title: string;
      message: string;
      confirmLabel: string;
      danger?: boolean;
      onConfirm: () => void;
    }
  | {
      kind: "prompt";
      title: string;
      label: string;
      initial?: string;
      inputMode?: "text" | "decimal";
      /** Saisie masquée (clé d'API). */
      secret?: boolean;
      onSubmit: (v: string) => void;
    }
  | { kind: "newPlan" }
  | { kind: "addFloor" }
  | { kind: "versions" }
  | { kind: "preprocess" }
  | { kind: "pdfPage"; pages: number; onPick: (page: number) => void };

type UiState = {
  theme: Theme;
  mode: Mode;
  /** Étape du parcours une fois le plan analysé (Vérification, Repères, Prêt). */
  editStep: EditStep;
  levelId: string | null;
  /** Écran du lieu : « new » = nouveau dossier par adresse, « open » = plan ouvert. */
  siteFlow: "new" | "open" | null;
  tool: ToolId;
  toolOptions: ToolOptions;
  draft: Point[];
  selectedId: string | null;
  view: View;
  /** Demande de recadrage automatique de la vue (incrémentée). */
  fitRequest: number;
  layers: Record<ElementKind, boolean>;
  showBackground: boolean;
  backgroundOpacity: number;
  showVector: boolean;
  /** Filtre « à vérifier » : n'afficher que les auto sous ce seuil (null = tout). */
  confidenceFilter: number | null;
  highlightId: string | null;
  /** Symboles du groupe en cours d'identification (entourés en jaune). */
  groupIds: string[];
  /** Identification en cours : groupes passés (« Passer ») ; null hors identification. */
  identifySkipped: string[] | null;
  /** Groupes déjà traités (répondus ou passés) depuis « Identifier les symboles ». */
  identifyDone: number;
  busy: string | null;
  timings: StepTiming[];
  toast: string | null;
  dialog: Dialog | null;
  work: Record<string, LevelWork>;
  set(p: Partial<UiState>): void;
  setWork(levelId: string, p: Partial<LevelWork>): void;
  setTool(t: ToolId): void;
  notify(msg: string): void;
};

const initialTheme = (): Theme => {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* stockage indisponible */
  }
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
};

export const emptyWork = (): LevelWork => ({
  stage: "ready",
  preprocess: DEFAULT_PREPROCESS,
});

export const useUiStore = create<UiState>((set, get) => ({
  theme: initialTheme(),
  mode: "edit",
  editStep: "review",
  levelId: null,
  siteFlow: null,
  tool: "select",
  toolOptions: DEFAULT_TOOL_OPTIONS,
  draft: [],
  selectedId: null,
  view: IDENTITY_VIEW,
  fitRequest: 0,
  layers: Object.fromEntries(ELEMENT_KINDS.map((k) => [k, true])) as Record<ElementKind, boolean>,
  showBackground: true,
  // Assez opaque pour lire la légende du plan, laissée à l'écran.
  backgroundOpacity: 0.5,
  showVector: true,
  confidenceFilter: null,
  highlightId: null,
  groupIds: [],
  identifySkipped: null,
  identifyDone: 0,
  busy: null,
  timings: [],
  toast: null,
  dialog: null,
  work: {},
  set: (p) => set(p),
  setWork: (levelId, p) =>
    set({ work: { ...get().work, [levelId]: { ...(get().work[levelId] ?? emptyWork()), ...p } } }),
  setTool: (tool) =>
    set({ tool, draft: [], selectedId: tool === "select" ? get().selectedId : null }),
  notify: (toast) => {
    set({ toast });
    setTimeout(() => {
      if (get().toast === toast) set({ toast: null });
    }, 3500);
  },
}));
