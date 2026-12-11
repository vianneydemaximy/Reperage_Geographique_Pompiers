/**
 * Écran d'un bâtiment. En numérisation, un parcours fixe en cinq étapes (indicateur en
 * haut, un panneau par étape) ; une fois validé, consultation ; puis suivi du binôme.
 */
import { useEffect, useMemo, useState } from "react";
import { levelsTopDown, syncReferenceEntrance } from "@reperage/plan-schema";
import {
  addLevel,
  closeBuilding,
  deleteLevel,
  enterEditMode,
  exportAnnotation,
  exportGeoJson,
  exportJson,
  exportRectifiedImage,
  exportSvg,
  renameBuilding,
  renameLevel,
  selectLevel,
} from "../app/actions";
import { cancelPlacingStart, cancelRecalibration, follow } from "../app/trackingActions";
import { AlarmBanner } from "../components/AlarmBanner";
import { ConsultPanel } from "../components/ConsultPanel";
import { CornerEditor } from "../components/CornerEditor";
import { TimingsPanel } from "../components/Dialogs";
import { FinishPanel } from "../components/FinishPanel";
import { LandmarksPanel } from "../components/LandmarksPanel";
import { ReviewPanel } from "../components/ReviewPanel";
import { Stepper } from "../components/Stepper";
import { useElementSize } from "../components/hooks";
import { ImportPanel } from "../components/ImportPanel";
import { PlanCanvas } from "../components/PlanCanvas";
import { TrackingPanel } from "../components/TrackingPanel";
import { ViewControls } from "../components/ViewControls";
import { usePlanStore } from "../store/planStore";
import { useTrackingStore } from "../store/trackingStore";
import { getReaderKey, setReaderKey } from "../services/planReader";
import { useUiStore } from "../store/uiStore";
import { Icon } from "../components/Icon";
import { wizardStep } from "../domain/wizard";

export function BuildingScreen() {
  const building = usePlanStore((s) => s.building)!;
  const ui = useUiStore();
  const recalTeam = useTrackingStore((s) => s.recalTeam);
  const placingStart = useTrackingStore((s) => s.placingStart);
  const [stageRef, stageSize] = useElementSize<HTMLDivElement>();
  const [showTimings, setShowTimings] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const level = building.levels.find((l) => l.id === ui.levelId) ?? building.levels[0];
  const work = level ? ui.work[level.id] : undefined;
  // Position recalée sur la porte désignée si elle a été déplacée pendant l'édition.
  const synced = useMemo(() => syncReferenceEntrance(building).referenceEntrance, [building]);
  const entrance = synced && synced.levelId === level?.id ? synced : undefined;
  const undo = usePlanStore((s) => s.undo);
  const redo = usePlanStore((s) => s.redo);
  const canUndo = usePlanStore((s) => s.past.length > 0);
  const canRedo = usePlanStore((s) => s.future.length > 0);
  const setMode = (mode: "consult") =>
    ui.set({ mode, tool: "select", draft: [], selectedId: null });

  // Raccourcis clavier (démo sur ordinateur).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      const st = useUiStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) usePlanStore.getState().redo();
        else usePlanStore.getState().undo();
      } else if (e.key === "Escape") {
        st.set({ draft: [], tool: "select", selectedId: null });
        cancelRecalibration();
        cancelPlacingStart();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const prompt = (title: string, label: string, initial: string, onSubmit: (v: string) => void) =>
    ui.set({ dialog: { kind: "prompt", title, label, initial, onSubmit } });

  const hasPlan = Boolean(level?.source) || (level?.elements.length ?? 0) > 0;
  const step = level ? wizardStep(hasPlan, work?.stage, ui.editStep) : "photo";
  const editing = ui.mode === "edit";

  const stage = !level ? null : editing && step === "frame" && work ? (
    <CornerEditor levelId={level.id} work={work} hasPlan={Boolean(level.source)} />
  ) : editing && step === "photo" ? (
    <ImportPanel levelId={level.id} levelLabel={level.label} hasPlan={hasPlan} />
  ) : (
    <div className="body">
      <div ref={stageRef} style={{ flex: 1, position: "relative", display: "flex", minWidth: 0 }}>
        <PlanCanvas level={level} entrance={entrance} />
        {editing && (
          <div className="edit-actions">
            {/* L'étape Vérification a déjà ses boutons Annuler / Rétablir. */}
            {step !== "review" && (
              <>
                <button className="btn small" onClick={undo} disabled={!canUndo}>
                  ↶ Annuler
                </button>
                <button className="btn small" onClick={redo} disabled={!canRedo}>
                  ↷ Rétablir
                </button>
              </>
            )}
            {/* Les essais de suivi se font aussi sur un plan non validé. */}
            <button
              className="btn small"
              onClick={follow}
              disabled={!level?.source}
              title="Position et état des binômes en temps réel"
            >
              <Icon name="radio" /> Suivi
            </button>
          </div>
        )}
        <ViewControls
          width={stageSize.width}
          height={stageSize.height}
          hasPhoto={Boolean(level.source)}
        />
        {placingStart && (
          <div className="hint" role="status">
            Touchez le plan pour placer le point de départ des binômes (Échap : plus tard)
          </div>
        )}
        {recalTeam && !placingStart && (
          <div className="hint" role="status">
            Recalage de {recalTeam} : touchez sa position réelle sur le plan (Échap pour annuler)
          </div>
        )}
      </div>
      {!editing ? (
        ui.mode === "track" ? (
          <TrackingPanel building={building} stage={stageSize} />
        ) : (
          <ConsultPanel building={building} stageSize={stageSize} />
        )
      ) : step === "landmarks" ? (
        <LandmarksPanel building={building} level={level} />
      ) : step === "done" ? (
        <FinishPanel building={building} level={level} />
      ) : (
        <ReviewPanel level={level} stageSize={stageSize} />
      )}
    </div>
  );

  return (
    <div className="screen">
      <header className="topbar">
        <button
          className="btn back"
          onClick={closeBuilding}
          aria-label="Retour à la liste des plans"
        >
          <Icon name="back" size={28} />
        </button>
        <div
          className="title"
          title="Renommer le plan"
          onClick={() =>
            prompt(
              "Nom du bâtiment",
              "Nom",
              building.name,
              (v) => v.trim() && renameBuilding(v.trim()),
            )
          }
        >
          {building.name} <Icon name="edit" size={16} />
          <span className="muted">
            {editing
              ? `Numérisation · niveau ${level?.label ?? ""}`
              : building.metadata.status === "validated"
                ? `Version ${building.metadata.version} · validé`
                : "Brouillon"}
          </span>
        </div>
        {editing && <Stepper current={step} hasPlan={hasPlan} />}
        {ui.mode === "track" && <span className="mode-badge track">Suivi</span>}
        {ui.mode === "consult" && (
          <button className="btn" onClick={enterEditMode}>
            <Icon name="edit" /> Modifier
          </button>
        )}
        {ui.mode === "consult" && (
          <button
            className="btn primary"
            onClick={follow}
            disabled={!level?.source}
            title="Position et état des binômes en temps réel"
          >
            <Icon name="radio" /> Suivi
          </button>
        )}
        {ui.mode === "track" && (
          <button className="btn" onClick={() => setMode("consult")}>
            <Icon name="close" /> Quitter le suivi
          </button>
        )}
        <div style={{ position: "relative" }}>
          <button className="btn" onClick={() => setShowMenu(!showMenu)} aria-expanded={showMenu}>
            <Icon name="more" /> Plus
          </button>
          {showMenu && (
            <div
              className="modal menu"
              style={{ position: "absolute", right: 0, top: 64, zIndex: 40, minWidth: 320 }}
              onClick={() => setShowMenu(false)}
            >
              {editing && (
                <button
                  className="btn"
                  onClick={() =>
                    prompt(
                      "Ajouter un niveau",
                      "Libellé tel qu'écrit sur le plan (RDC, R+1, Niveau -1…)",
                      "",
                      (v) => v.trim() && addLevel(v.trim()),
                    )
                  }
                >
                  <Icon name="plus" /> Ajouter un niveau
                </button>
              )}
              {editing && level && (
                <button
                  className="btn"
                  onClick={() =>
                    prompt(
                      "Libellé du niveau",
                      "Tel qu'écrit sur le plan",
                      level.label,
                      (v) => v.trim() && renameLevel(level.id, v.trim()),
                    )
                  }
                >
                  Renommer le niveau « {level.label} »
                </button>
              )}
              {editing && level && building.levels.length > 1 && (
                <button
                  className="btn"
                  onClick={() =>
                    ui.set({
                      dialog: {
                        kind: "confirm",
                        title: `Supprimer le niveau « ${level.label} » ?`,
                        message: "Tous ses éléments seront supprimés (annulable avec « Annuler »).",
                        confirmLabel: "Supprimer",
                        danger: true,
                        onConfirm: () => deleteLevel(level.id),
                      },
                    })
                  }
                >
                  Supprimer le niveau « {level.label} »
                </button>
              )}
              <button
                className="btn"
                onClick={() => setShowTimings(true)}
                disabled={ui.timings.length === 0}
              >
                <Icon name="gauge" /> Temps de traitement
              </button>
              <button className="btn" onClick={() => ui.set({ dialog: { kind: "versions" } })}>
                Historique des versions
              </button>
              <button className="btn" onClick={exportJson}>
                Exporter JSON (format natif)
              </button>
              <button
                className="btn"
                onClick={() => void exportRectifiedImage()}
                disabled={!level?.source?.rectifiedImageId}
              >
                Exporter l'image redressée
              </button>
              <button className="btn" onClick={exportSvg} disabled={!level}>
                Exporter SVG (niveau)
              </button>
              <button className="btn" onClick={exportGeoJson}>
                Exporter GeoJSON (repère local)
              </button>
              <button className="btn" onClick={exportAnnotation} disabled={!level?.source}>
                Exporter comme annotation (évaluation)
              </button>
              <button
                className="btn"
                onClick={() =>
                  ui.set({
                    dialog: {
                      kind: "prompt",
                      title: "Lecture du plan par l'IA (en ligne)",
                      label:
                        "Clé d'API Anthropic. Avec une clé, la photo est envoyée à Claude (Haiku repère le dessin du plan, Opus trace les murs et les portes : environ 40 s, moins de 10 centimes) ; sans réseau, la détection locale prend le relais. Laisser vide pour désactiver.",
                      initial: getReaderKey(),
                      secret: true,
                      onSubmit: (v) => {
                        setReaderKey(v);
                        ui.notify(v.trim() ? "Lecture IA activée." : "Lecture IA désactivée.");
                      },
                    },
                  })
                }
              >
                Lecture IA : {getReaderKey() ? "activée" : "désactivée"}
              </button>
              <button
                className="btn"
                onClick={() => {
                  const next = ui.theme === "dark" ? "light" : "dark";
                  try {
                    localStorage.setItem("theme", next);
                  } catch {
                    /* ignore */
                  }
                  ui.set({ theme: next });
                }}
              >
                <Icon name={ui.theme === "dark" ? "sun" : "moon"} /> Thème{" "}
                {ui.theme === "dark" ? "clair (plein soleil)" : "sombre (nuit)"}
              </button>
            </div>
          )}
        </div>
      </header>

      {building.levels.length > 1 && (
        <nav className="levels" aria-label="Niveaux">
          {levelsTopDown(building).map((l) => (
            <button
              key={l.id}
              className={`btn ${l.id === level?.id ? "active" : ""}`}
              onClick={() => selectLevel(l.id)}
              aria-current={l.id === level?.id}
            >
              {l.label}
            </button>
          ))}
        </nav>
      )}

      <AlarmBanner stage={stageSize} />
      {stage}
      {showTimings && <TimingsPanel timings={ui.timings} onClose={() => setShowTimings(false)} />}
    </div>
  );
}
