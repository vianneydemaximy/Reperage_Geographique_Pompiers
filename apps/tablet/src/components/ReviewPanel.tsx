/**
 * Étape « Vérification » : ce que l'analyse a reconnu, expliqué couleur par couleur, puis
 * les symboles à identifier un par un (« Quel est ce symbole ? »). Toucher un élément du
 * plan l'affiche ici avec deux réponses possibles : c'est juste / supprimer.
 */
import { useEffect, useRef, useState } from "react";
import { symbolBox, type RasterImage } from "@reperage/plan-engine";
import {
  EQUIPMENT_LABELS_FR,
  EquipmentTypeSchema,
  KIND_LABELS_FR,
  PLAN_COLORS,
  isSafetyGreen,
  type ElementKind,
  type EquipmentType,
  type Level,
  type PlanElement,
} from "@reperage/plan-schema";
import {
  confirmSelected,
  deleteSelected,
  ensureRectified,
  setFloor,
  answerGroup,
  skipGroup,
  startIdentify,
  stopIdentify,
  goToStep,
  excludeFromGroup,
  updateSelected,
} from "../app/actions";
import { follow } from "../app/trackingActions";
import {
  groupUnidentified,
  isUnidentified,
  legendRows,
  symbolRadius,
  toRasterPx,
  unidentifiedQueue,
} from "../domain/wizard";
import { usePlanStore } from "../store/planStore";
import { useUiStore, type LevelWork } from "../store/uiStore";
import { AddTools } from "./AddTools";
import { PICTOGRAMS } from "./pictograms";
import { Icon } from "./Icon";
import { StepPanel } from "./Stepper";

type Size = { width: number; height: number };

/** Réponses proposées selon la couleur du pictogramme (rouge incendie / vert sécurité). */
const FIRE_CHOICES: EquipmentType[] = [
  "fireDoor",
  "firefighterAccess",
  "fireExtinguisher",
  "manualCallPoint",
  "fireHoseReel",
  "riskRoom",
];
const SAFETY_CHOICES: EquipmentType[] = ["firstAid", "defibrillator", "assemblyPoint"];

/** [libellé du niveau, rang, texte du bouton] */
const FLOORS: [string, number, string][] = [
  ["Sous-sol", -1, "SS"],
  ["RDC", 0, "RDC"],
  ["R+1", 1, "1"],
  ["R+2", 2, "2"],
  ["R+3", 3, "3"],
  ["R+4", 4, "4"],
];

export function ReviewPanel({ level, stageSize }: { level: Level; stageSize: Size }) {
  const ui = useUiStore();
  const { past, future, undo, redo } = usePlanStore();
  const [adding, setAdding] = useState(false);
  const rows = legendRows(level);
  const queue = unidentifiedQueue(level);
  const selected = level.elements.find((e) => e.id === ui.selectedId);
  const work = ui.work[level.id];
  const { width, height } = stageSize;
  useEffect(() => void ensureRectified(level.id), [level.id]);
  const groups = groupUnidentified(level, work?.rectified);
  const identifying = ui.identifySkipped !== null && ui.groupIds.length > 0;
  // Groupes encore à traiter (le groupe affiché compris), pour « Question n sur N ».
  const pending = groups.filter((g) =>
    g.some((id) => !(ui.identifySkipped ?? []).includes(id)),
  ).length;

  return (
    <StepPanel
      step="review"
      title="Vérifiez ce qui a été reconnu"
      lead="Chaque couleur du plan correspond à une ligne ci-dessous. Touchez sur le plan un élément faux pour le corriger."
      footer={
        <>
          <div className="history">
            <button className="btn small" onClick={undo} disabled={past.length === 0}>
              <Icon name="undo" size={20} /> Annuler
            </button>
            <button className="btn small" onClick={redo} disabled={future.length === 0}>
              <Icon name="redo" size={20} /> Rétablir
            </button>
          </div>
          <button className="btn primary block" onClick={follow}>
            <Icon name="radio" /> Suivre maintenant
          </button>
          <button className="btn block" onClick={() => void goToStep("landmarks")}>
            Continuer : repères <Icon name="next" />
          </button>
        </>
      }
    >
      {identifying && selected && ui.groupIds.includes(selected.id) ? (
        <IdentifyCard
          el={selected}
          level={level}
          raster={work?.rectified}
          legend={legendView(work)}
          ids={ui.groupIds}
          index={ui.identifyDone}
          total={ui.identifyDone + pending}
          size={stageSize}
        />
      ) : selected && !isUnidentified(selected) ? (
        <SelectedCard el={selected} />
      ) : queue.length > 0 ? (
        <div className="callout warn">
          <strong>
            {queue.length} symbole{queue.length > 1 ? "s" : ""} à identifier
          </strong>
          <span>
            L'analyse a vu des pictogrammes sans les reconnaître (« ? » sur le plan).
            {groups.length < queue.length
              ? ` Ils se ressemblent par groupes : ${groups.length} question${groups.length > 1 ? "s" : ""} suffi${groups.length > 1 ? "sent" : "t"}.`
              : " Une question par symbole."}
          </span>
          <button className="btn" onClick={() => startIdentify(width, height)}>
            Identifier les symboles <Icon name="next" />
          </button>
        </div>
      ) : (
        <div className="callout ok">
          <strong>Tous les symboles sont identifiés</strong>
          <span>Parcourez le plan : touchez un élément faux pour le corriger ou le supprimer.</span>
        </div>
      )}

      <section aria-label="Étage du plan">
        <h3>Étage</h3>
        <div className="floors">
          {FLOORS.map(([label, order, name]) => (
            <button
              key={label}
              className={`btn small ${level.order === order ? "active" : ""}`}
              aria-label={`Étage : ${label}`}
              aria-pressed={level.order === order}
              onClick={() => setFloor(level.id, label, order)}
            >
              {name}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Légende du plan">
        <h3>Sur le plan</h3>
        <ul className="legend">
          {rows.map((r) => (
            <LegendRow
              key={r.kind}
              kind={r.kind}
              label={KIND_LABELS_FR[r.kind]}
              count={r.count}
              detail={
                r.unverified === r.count
                  ? "détectés"
                  : r.unverified === 0
                    ? "vérifiés"
                    : `${r.count - r.unverified} vérifiés`
              }
            />
          ))}
          {queue.length > 0 && (
            <LegendRow
              kind="equipment"
              unknown
              label="Symboles à identifier"
              count={queue.length}
              detail="« ? »"
            />
          )}
        </ul>
      </section>

      <section>
        <button
          className="btn disclosure"
          aria-expanded={adding}
          onClick={() => {
            setAdding(!adding);
            if (adding) ui.setTool("select");
          }}
        >
          <Icon name="plus" /> Ajouter un élément oublié
          <span className="chev">
            <Icon name="chevron" size={18} />
          </span>
        </button>
        {adding && <AddTools />}
      </section>

      <section className="quiet-actions">
        <button className="btn" onClick={() => void goToStep("frame")} disabled={!level.source}>
          Recadrer le plan
        </button>
        <button
          className="btn"
          onClick={() => ui.set({ dialog: { kind: "preprocess" } })}
          disabled={!level.source}
        >
          Réglages de l'analyse…
        </button>
      </section>
    </StepPanel>
  );
}

/** Une ligne de légende : pastille de la même couleur que sur le plan, nombre, œil. */
function LegendRow({
  kind,
  label,
  count,
  detail,
  unknown,
}: {
  kind: ElementKind;
  label: string;
  count: number;
  detail: string;
  unknown?: boolean;
}) {
  const ui = useUiStore();
  const visible = ui.layers[kind];
  return (
    <li className={visible ? "" : "hidden-layer"}>
      <Swatch kind={kind} unknown={unknown} />
      <span className="grow">
        {label}
        <span className="muted"> · {detail}</span>
      </span>
      <strong className="count">{count}</strong>
      {!unknown && (
        <button
          className="btn icon-only"
          aria-pressed={!visible}
          aria-label={`${visible ? "Masquer" : "Afficher"} : ${label}`}
          onClick={() => ui.set({ layers: { ...ui.layers, [kind]: !visible } })}
        >
          <Icon name={visible ? "eye" : "eyeOff"} size={20} />
        </button>
      )}
    </li>
  );
}

/** Pastille de légende dessinée comme l'élément sur le plan. */
export function Swatch({ kind, unknown }: { kind: ElementKind; unknown?: boolean }) {
  const c = PLAN_COLORS[kind];
  return (
    <svg className="swatch" viewBox="0 0 28 20" aria-hidden="true">
      {unknown ? (
        <>
          <circle cx="14" cy="10" r="8" fill="#fff" stroke="#5b7c80" strokeWidth="1.6" />
          <text x="14" y="14" fontSize="11" fontWeight="700" textAnchor="middle" fill="#3d5a5e">
            ?
          </text>
        </>
      ) : kind === "wall" ? (
        <rect x="2" y="8" width="24" height="4.5" fill={c} />
      ) : kind === "door" ? (
        <>
          <rect x="2" y="8.5" width="6" height="3.5" fill={PLAN_COLORS.wall} />
          <rect x="20" y="8.5" width="6" height="3.5" fill={PLAN_COLORS.wall} />
          <rect x="8" y="8" width="12" height="4.5" fill={c} />
        </>
      ) : kind === "emergencyExit" ? (
        <>
          <rect x="6" y="2" width="16" height="16" rx="2" fill={c} />
          <path d="M10 10h8M15 7l3 3-3 3" stroke="#fff" strokeWidth="1.8" fill="none" />
        </>
      ) : kind === "evacuationRoute" ? (
        <path d="M2 10h20M18 6l4 4-4 4" stroke={c} strokeWidth="2.4" fill="none" />
      ) : kind === "equipment" ? (
        <rect x="6" y="2" width="16" height="16" rx="2" fill={c} />
      ) : kind === "label" ? (
        <text x="14" y="15" fontSize="13" fontWeight="700" textAnchor="middle" fill="currentColor">
          Aa
        </text>
      ) : (
        <rect x="4" y="4" width="20" height="12" rx="2" fill="none" stroke={c} strokeWidth="2" />
      )}
    </svg>
  );
}

/**
 * « Quel est ce symbole ? » pour un groupe de symboles identiques : la vignette agrandie
 * montre le pictogramme de la photo, la réponse s'applique à tout le groupe. Réponses
 * limitées à la famille de couleur du pictogramme (rouge incendie / vert sécurité).
 */
function IdentifyCard({
  el,
  level,
  raster,
  legend,
  ids,
  index,
  total,
  size,
}: {
  el: PlanElement;
  level: Level;
  raster?: RasterImage;
  legend?: LegendView | undefined;
  /** Symboles du groupe affiché. */
  ids: string[];
  index: number;
  total: number;
  size: Size;
}) {
  if (el.kind !== "equipment") return null;
  const count = ids.length;
  const members = level.elements.filter((e) => e.kind === "equipment" && ids.includes(e.id));
  const green = isSafetyGreen(el.equipmentType);
  const choices = green ? SAFETY_CHOICES : FIRE_CHOICES;
  const answer = (t: EquipmentType | null) => answerGroup(t, size.width, size.height);
  return (
    <div className="card-step" aria-live="polite">
      <div className="identify-head">
        {raster && <SymbolThumb level={level} raster={raster} center={el.position} />}
        <div>
          <span className="step-count">
            Question {index + 1} sur {total}
          </span>
          <h3 className="question">Quel est ce symbole ?</h3>
          <p className="muted small">
            {count > 1
              ? `${count} symboles identiques, entourés en jaune sur le plan.`
              : "Entouré en jaune sur le plan."}
          </p>
        </div>
      </div>
      {raster && count > 1 && (
        <>
          <div className="members">
            {members.map((m) =>
              m.kind === "equipment" ? (
                <button
                  key={m.id}
                  className="member"
                  aria-label="Retirer ce symbole du groupe"
                  onClick={() => excludeFromGroup(m.id)}
                >
                  <SymbolThumb level={level} raster={raster} center={m.position} />
                </button>
              ) : null,
            )}
          </div>
          <p className="muted small">Un intrus ? Touchez-le pour le retirer du groupe.</p>
        </>
      )}
      {legend && <LegendCrop {...legend} />}
      <div className="answers">
        {choices.map((t) => (
          <button key={t} className="btn answer" onClick={() => answer(t)}>
            <img className="answer-icon" src={PICTOGRAMS[t]} alt="" />
            {EQUIPMENT_LABELS_FR[t]}
          </button>
        ))}
        <button className="btn answer" onClick={() => answer("other")}>
          <span className="tick grey" />
          Autre équipement
        </button>
      </div>
      <div className="grid2">
        <button className="btn danger" onClick={() => answer(null)}>
          Pas un symbole
        </button>
        <button className="btn" onClick={() => skipGroup(size.width, size.height)}>
          Passer
        </button>
      </div>
      <button className="btn link" onClick={stopIdentify}>
        Arrêter l'identification
      </button>
    </div>
  );
}

/** Vignette agrandie du pictogramme, découpée dans la photo redressée. */
function SymbolThumb({
  level,
  raster,
  center,
}: {
  level: Level;
  raster: RasterImage;
  center: [number, number];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const p = toRasterPx(level, raster, center);
    const b = symbolBox(raster, p, symbolRadius(raster));
    // Un peu de contexte autour du pictogramme.
    const side = Math.max(8, Math.round(b.w * 1.6));
    const x0 = Math.round(b.x + b.w / 2 - side / 2);
    const y0 = Math.round(b.y + b.h / 2 - side / 2);
    const img = new ImageData(side, side);
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const sx = Math.min(raster.width - 1, Math.max(0, x0 + x));
        const sy = Math.min(raster.height - 1, Math.max(0, y0 + y));
        const k = (sy * raster.width + sx) * 4;
        img.data.set(raster.data.subarray(k, k + 4), (y * side + x) * 4);
      }
    c.width = side;
    c.height = side;
    c.getContext("2d")?.putImageData(img, 0, 0);
  }, [level, raster, center]);
  return <canvas ref={ref} className="symbol-thumb" aria-label="Pictogramme à identifier" />;
}

type Rect = [number, number, number, number];
type LegendView = { image: RasterImage; drawing: Rect };

/**
 * Où lire la légende : à côté du dessin dans l'image redressée si le cadrage l'a gardée,
 * sinon dans la photo d'origine, autour du cadre.
 */
function legendView(work: LevelWork | undefined): LegendView | undefined {
  if (work?.rectified && work.zone) return { image: work.rectified, drawing: work.zone };
  const image = work?.source?.raster;
  if (!image || !work.corners) return undefined;
  const xs = work.corners.map((p) => p[0]);
  const ys = work.corners.map((p) => p[1]);
  const x = Math.max(0, Math.min(...xs));
  const y = Math.max(0, Math.min(...ys));
  const w = Math.min(image.width, Math.max(...xs)) - x;
  const h = Math.min(image.height, Math.max(...ys)) - y;
  return { image, drawing: [x, y, w, h].map(Math.round) as Rect };
}

/**
 * Légende telle qu'imprimée : la plus grande bande autour du dessin. Elle sert à lire le
 * sens du symbole ; rien n'y est détecté.
 */
function LegendCrop({ image, drawing: [dx, dy, dw, dh] }: LegendView) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = image.width;
  const H = image.height;
  // Bandes latérales limitées à la hauteur du dessin (± 15 %) : on évite le mur autour.
  const top = Math.max(0, Math.round(dy - dh * 0.15));
  const tall = Math.min(H, Math.round(dy + dh * 1.15)) - top;
  // Les légendes sont presque toujours sur un côté ; le haut et le bas portent le titre.
  const widest = (strips: { x: number; y: number; w: number; h: number; share: number }[]) =>
    strips.filter((s) => s.share >= 0.18).sort((a, b) => b.share - a.share)[0];
  const best =
    widest([
      // Au plus un demi-dessin de large : au-delà, c'est le cadre et le mur.
      {
        x: Math.max(0, Math.round(dx - dw / 2)),
        y: top,
        w: Math.min(dx, Math.round(dw / 2)),
        h: tall,
        share: dx / W,
      },
      {
        x: dx + dw,
        y: top,
        w: Math.min(W - dx - dw, Math.round(dw / 2)),
        h: tall,
        share: (W - dx - dw) / W,
      },
    ]) ??
    widest([
      { x: 0, y: 0, w: W, h: dy, share: dy / H },
      { x: 0, y: dy + dh, w: W, h: H - dy - dh, share: (H - dy - dh) / H },
    ]);
  const [large, setLarge] = useState(false);
  const { x, y, w, h } = best ?? { x: 0, y: 0, w: 0, h: 0 };
  useEffect(() => {
    const c = ref.current;
    if (!c || !w || !h) return;
    c.width = w;
    c.height = h;
    const data = new ImageData(new Uint8ClampedArray(image.data), W, H);
    c.getContext("2d")?.putImageData(data, -x, -y, x, y, w, h);
  }, [image, W, H, x, y, w, h]);
  if (!best) return null;
  return (
    <details className="legend-crop" open>
      <summary>Légende du plan</summary>
      <button
        className={large ? "legend-view large" : "legend-view"}
        aria-pressed={large}
        onClick={() => setLarge(!large)}
      >
        <canvas ref={ref} aria-label="Légende imprimée sur le plan" />
      </button>
      <p className="muted small">Touchez la légende pour l'agrandir, puis faites-la défiler.</p>
    </details>
  );
}

/** Élément touché sur le plan : ce qu'il est, d'où il vient, deux réponses. */
function SelectedCard({ el }: { el: PlanElement }) {
  const ui = useUiStore();
  const origin =
    el.status === "auto"
      ? "détecté automatiquement"
      : el.status === "confirmed"
        ? "vérifié"
        : "ajouté à la main";
  return (
    <div className="card-step" aria-live="polite">
      <span className="step-count">Élément sélectionné</span>
      <h3 className="question">
        <Swatch kind={el.kind} /> {singular(el)}
      </h3>
      <p className="muted small">{origin}. Est-ce juste ?</p>
      {el.kind === "equipment" && (
        <select
          aria-label="Type d'équipement"
          value={el.equipmentType}
          onChange={(e) => updateSelected({ equipmentType: e.target.value as EquipmentType })}
        >
          {EquipmentTypeSchema.options.map((t) => (
            <option key={t} value={t}>
              {EQUIPMENT_LABELS_FR[t]}
            </option>
          ))}
        </select>
      )}
      {el.kind === "room" && (
        <input
          aria-label="Nom de la pièce"
          defaultValue={el.name ?? ""}
          key={el.id}
          placeholder="Nom de la pièce"
          onBlur={(e) => updateSelected({ name: e.target.value })}
        />
      )}
      {el.kind === "label" && (
        <input
          aria-label="Texte"
          defaultValue={el.text}
          key={el.id}
          onBlur={(e) => updateSelected({ text: e.target.value })}
        />
      )}
      <div className="grid2">
        <button
          className="btn"
          onClick={() => {
            confirmSelected();
            ui.set({ selectedId: null });
          }}
          disabled={el.status !== "auto"}
        >
          <Icon name="check" /> C'est juste
        </button>
        <button className="btn danger" onClick={deleteSelected}>
          <Icon name="trash" /> Supprimer
        </button>
      </div>
      <button className="btn link" onClick={() => ui.set({ selectedId: null })}>
        Fermer
      </button>
    </div>
  );
}

const SINGULAR: Record<ElementKind, string> = {
  wall: "Mur",
  room: "Pièce",
  door: "Porte",
  emergencyExit: "Issue de secours",
  evacuationRoute: "Cheminement d'évacuation",
  stair: "Escalier",
  elevator: "Ascenseur",
  equipment: "Équipement",
  label: "Texte",
};

function singular(el: PlanElement): string {
  return el.kind === "equipment" ? EQUIPMENT_LABELS_FR[el.equipmentType] : SINGULAR[el.kind];
}
