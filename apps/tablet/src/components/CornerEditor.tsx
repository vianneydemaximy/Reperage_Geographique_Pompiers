/**
 * Étape « Cadrage » : le cadre détecté est montré sur la photo, l'extérieur est assombri
 * (ce qui ne sera pas analysé). Une seule question : le cadre entoure-t-il bien le dessin ?
 */
import { useRef } from "react";
import type { Quad } from "@reperage/plan-engine";
import { applyCorners, cancelCorners, resetCornersToImage, setCorners } from "../app/actions";
import { Icon } from "./Icon";
import { StepPanel } from "./Stepper";
import type { LevelWork } from "../store/uiStore";
import { useUiStore } from "../store/uiStore";
import { useRasterUrl } from "./hooks";

const LABELS = ["Haut gauche", "Haut droit", "Bas droit", "Bas gauche"];

export function CornerEditor({
  levelId,
  work,
  hasPlan,
}: {
  levelId: string;
  work: LevelWork;
  hasPlan: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);
  const raster = work.source?.raster;
  const url = useRasterUrl(raster);
  const corners = work.corners;
  if (!raster || !corners) return null;
  const r = Math.max(raster.width, raster.height) * 0.022;

  const toImage = (e: React.PointerEvent): [number, number] => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [
      Math.max(0, Math.min(raster.width - 1, p.x)),
      Math.max(0, Math.min(raster.height - 1, p.y)),
    ];
  };

  const onMove = (e: React.PointerEvent) => {
    const i = dragging.current;
    if (i === null) return;
    const next = [...corners] as Quad;
    next[i] = toImage(e);
    setCorners(levelId, next);
  };

  const conf = work.cornerConfidence;
  const quality =
    conf === undefined
      ? { tone: "info", title: "Cadre précédent", text: "Ajustez-le si le plan a mal été lu." }
      : conf > 0.6
        ? {
            tone: "ok",
            title: "Plan repéré automatiquement",
            text: "Vérifiez d'un coup d'œil, puis continuez.",
          }
        : conf > 0.3
          ? {
              tone: "warn",
              title: "Cadre incertain",
              text: "Vérifiez les quatre coins avant de continuer.",
            }
          : {
              tone: "warn",
              title: "Plan non repéré",
              text: "Le cadre couvre toute la photo : placez les coins sur le dessin.",
            };
  return (
    <div className="body">
      <div className="stage photo-stage">
        <svg
          ref={svgRef}
          viewBox={`${-r} ${-r} ${raster.width + 2 * r} ${raster.height + 2 * r}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerMove={onMove}
          onPointerUp={() => (dragging.current = null)}
          onPointerCancel={() => (dragging.current = null)}
        >
          {url && <image href={url} width={raster.width} height={raster.height} />}
          {/* Hors du cadre : assombri, ce ne sera pas analysé. */}
          <path
            d={`M0 0H${raster.width}V${raster.height}H0Z M${corners.map(([x, y]) => `${x} ${y}`).join(" L")}Z`}
            fill="rgba(2, 12, 14, 0.62)"
            fillRule="evenodd"
            pointerEvents="none"
          />
          <polygon
            points={corners.map(([x, y]) => `${x},${y}`).join(" ")}
            fill="none"
            stroke="#46cdd3"
            strokeWidth={r * 0.22}
          />
          {corners.map(([x, y], i) => (
            <g key={i}>
              <circle
                cx={x}
                cy={y}
                r={r}
                fill="rgba(70,205,211,0.35)"
                stroke="#ffffff"
                strokeWidth={r * 0.16}
                style={{ cursor: "grab" }}
                onPointerDown={(e) => {
                  (e.target as Element).setPointerCapture(e.pointerId);
                  dragging.current = i;
                }}
                aria-label={`Coin ${LABELS[i]}`}
              />
              <circle cx={x} cy={y} r={r * 0.18} fill="#fff" pointerEvents="none" />
            </g>
          ))}
        </svg>
      </div>
      <StepPanel
        step="frame"
        title="Le cadre entoure‑t‑il bien le dessin du plan ?"
        lead="Seul l'intérieur du cadre sera analysé. Laissez dehors la légende, le titre et les consignes."
        footer={
          <button className="btn primary block" onClick={() => void applyCorners(levelId, corners)}>
            Oui, analyser le plan <Icon name="next" />
          </button>
        }
      >
        <div className={`callout ${quality.tone}`}>
          <strong>{quality.title}</strong>
          <span>{quality.text}</span>
        </div>
        <ol className="howto">
          <li>Regardez la zone claire : c'est ce qui sera analysé.</li>
          <li>Si besoin, faites glisser les ronds blancs sur les coins du dessin.</li>
          <li>Touchez « Oui, analyser le plan ».</li>
        </ol>
        <div className="quiet-actions">
          <button className="btn" onClick={() => resetCornersToImage(levelId)}>
            Analyser toute la photo
          </button>
          <button className="btn" onClick={() => cancelCorners(levelId)}>
            {hasPlan ? "Garder le plan actuel" : "Reprendre la photo"}
          </button>
          <button
            className="btn"
            onClick={() => useUiStore.getState().set({ dialog: { kind: "preprocess" } })}
          >
            Réglages de l'analyse…
          </button>
        </div>
      </StepPanel>
    </div>
  );
}
