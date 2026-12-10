/**
 * Affichage interactif d'un niveau : zoom (molette / pincement), panoramique,
 * rotation libre à deux doigts (ou Maj + molette), saisie des outils d'édition.
 */
import { useGesture } from "@use-gesture/react";
import { useEffect, useMemo, useRef } from "react";
import {
  DRAW_ORDER,
  entranceViewRotation,
  levelExtent,
  type Level,
  type PlanElement,
  type Point,
  type ReferenceEntrance,
} from "@reperage/plan-schema";
import { toolPoint } from "../app/actions";
import { trackTap } from "../app/tracking";
import { TOOL_HINTS_FR, hitTest, moveElement } from "../domain/editing";
import {
  fitView,
  pan,
  rotateAt,
  screenToWorld,
  viewToSvgTransform,
  zoomAt,
  type View,
} from "../domain/view";
import { replaceElement, usePlanStore } from "../store/planStore";
import { useTrackingStore } from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";
import { ElementView } from "./ElementView";
import { TrackingLayer } from "./TrackingLayer";
import { useSize, useStoredImageUrl } from "./hooks";

/** Taille d'un symbole à l'écran (px), indépendante du zoom. */
const SYMBOL_PX = 26;

type DragMemo = { mode: "pan" } | { mode: "move"; id: string; last: Point } | { mode: "none" };

type PinchMemo = { view: View; d0: number; a0: number; origin: Point };

export function PlanCanvas({
  level,
  entrance,
}: {
  level: Level;
  /** Entrée de référence, si elle est sur ce niveau. */
  entrance?: ReferenceEntrance | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const size = useSize(ref);
  const ui = useUiStore();
  const entranceLevelId = usePlanStore((s) => s.building?.referenceEntrance?.levelId);
  const { view, mode, tool, draft, selectedId, layers, confidenceFilter, highlightId, groupIds } =
    ui;
  const bgUrl = useStoredImageUrl(level.source?.rectifiedImageId);
  const ext = levelExtent(level);

  // Recadrage automatique à l'ouverture du niveau ou sur demande.
  useEffect(() => {
    if (size.width === 0) return;
    const rotation = entrance ? entranceViewRotation(level, entrance) : 0;
    useUiStore
      .getState()
      .set({ view: fitView(levelExtent(level), size.width, size.height, rotation) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.fitRequest, level.id, size.width > 0]);

  const visible = useMemo(
    () => (el: PlanElement) =>
      layers[el.kind] &&
      (confidenceFilter === null ||
        (el.status === "auto" && el.confidence <= confidenceFilter) ||
        el.id === selectedId),
    [layers, confidenceFilter, selectedId],
  );

  const local = (xy: [number, number]): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    return [xy[0] - r.left, xy[1] - r.top];
  };
  const toWorld = (xy: [number, number]) => screenToWorld(useUiStore.getState().view, local(xy));
  const tolerance = () => 18 / useUiStore.getState().view.scale;

  useGesture(
    {
      onDrag: ({ first, last, tap, xy, delta, touches, memo, event }) => {
        const st = useUiStore.getState();
        if (touches > 1) return { mode: "none" } as DragMemo;
        if (tap) {
          const p = toWorld(xy);
          if (st.mode === "track") {
            trackTap(p, tolerance());
          } else if (st.mode === "edit" && st.tool !== "select" && st.tool !== "pan") {
            toolPoint(p);
          } else {
            const hit = hitTest(level.elements, p, tolerance(), visible);
            st.set({ selectedId: hit?.id ?? null });
          }
          return memo;
        }
        let m = memo as DragMemo | undefined;
        if (first || !m) {
          // Le point de départ du geste (xy - déplacement) détermine l'action.
          const start = toWorld([xy[0] - delta[0], xy[1] - delta[1]]);
          const hit =
            st.mode === "edit" && st.tool === "select" && (event as PointerEvent).button !== 1
              ? hitTest(level.elements, start, tolerance(), visible)
              : null;
          if (hit) {
            usePlanStore.getState().beginLive();
            st.set({ selectedId: hit.id });
            m = { mode: "move", id: hit.id, last: start };
          } else m = { mode: "pan" };
        }
        if (m.mode === "pan") st.set({ view: pan(st.view, delta[0], delta[1]) });
        else if (m.mode === "move") {
          const p = toWorld(xy);
          const dx = p[0] - m.last[0];
          const dy = p[1] - m.last[1];
          const b = usePlanStore.getState().building;
          const id = m.id;
          const el = b?.levels.find((l) => l.id === level.id)?.elements.find((e) => e.id === id);
          if (el && (dx || dy))
            usePlanStore.getState().live(replaceElement(level.id, moveElement(el, dx, dy)));
          m = { ...m, last: p };
        }
        if (last) return undefined;
        return m;
      },
      onPinch: ({ first, da: [d, a], origin, memo }) => {
        const st = useUiStore.getState();
        const o = local(origin);
        const mm: PinchMemo =
          first || !memo ? { view: st.view, d0: d, a0: a, origin: o } : (memo as PinchMemo);
        let v = zoomAt(mm.view, d / Math.max(1, mm.d0), mm.origin);
        v = rotateAt(v, ((a - mm.a0) * Math.PI) / 180, mm.origin);
        v = pan(v, o[0] - mm.origin[0], o[1] - mm.origin[1]);
        st.set({ view: v });
        return mm;
      },
      onWheel: ({ event, delta: [, dy] }) => {
        event.preventDefault();
        const st = useUiStore.getState();
        const anchor = local([(event as WheelEvent).clientX, (event as WheelEvent).clientY]);
        if ((event as WheelEvent).shiftKey) st.set({ view: rotateAt(st.view, dy * 0.003, anchor) });
        else st.set({ view: zoomAt(st.view, Math.exp(-dy * 0.0015), anchor) });
      },
    },
    {
      target: svgRef,
      drag: { filterTaps: true, tapsThreshold: 6, pointer: { buttons: [1, 4] } },
      pinch: { scaleBounds: { min: 0.01, max: 1000 }, rubberband: false },
      wheel: { eventOptions: { passive: false } },
    },
  );

  const sym = SYMBOL_PX / view.scale;
  const rotDeg = (view.rotation * 180) / Math.PI;
  const els = level.elements.filter(visible);
  const emphasizeExits = mode === "consult" && ui.highlightId === "__exits__";

  return (
    <div className="stage" ref={ref}>
      <svg ref={svgRef} role="img" aria-label={`Plan du niveau ${level.label}`}>
        <g transform={viewToSvgTransform(view)}>
          <rect
            x={ext.minX}
            y={ext.minY}
            width={ext.maxX - ext.minX}
            height={ext.maxY - ext.minY}
            fill="#fff"
          />
          {bgUrl && ui.showBackground && level.source && (
            <image
              href={bgUrl}
              x={0}
              y={0}
              width={level.source.rectifiedWidth * level.scale.metersPerPixel}
              height={level.source.rectifiedHeight * level.scale.metersPerPixel}
              opacity={ui.showVector ? ui.backgroundOpacity : 1}
              preserveAspectRatio="none"
            />
          )}
          {ui.showVector &&
            DRAW_ORDER.map((kind) => (
              <g key={kind}>
                {els
                  .filter((e) => e.kind === kind)
                  .map((el) => (
                    <ElementView
                      key={el.id}
                      el={el}
                      sym={sym}
                      viewRotationDeg={rotDeg}
                      selected={el.id === selectedId || groupIds.includes(el.id)}
                      highlighted={el.id === highlightId}
                      emphasizeExits={emphasizeExits}
                    />
                  ))}
              </g>
            ))}
          {entrance && <EntranceMarker entrance={entrance} sym={sym} rotDeg={rotDeg} />}
          {mode === "track" && <DrawnPaths sym={sym} />}
          {mode === "track" && (
            <TrackingLayer
              levelId={level.id}
              entranceLevelId={entranceLevelId ?? level.id}
              sym={sym}
              rotDeg={rotDeg}
            />
          )}
          {draft.length > 0 && (
            <g pointerEvents="none">
              <polyline
                points={draft.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="none"
                stroke="#ffb020"
                strokeWidth={sym * 0.15}
                strokeDasharray={`${sym * 0.3} ${sym * 0.2}`}
              />
              {draft.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={sym * 0.25}
                  fill="#ffb020"
                  stroke="#000"
                  strokeWidth={sym * 0.05}
                />
              ))}
            </g>
          )}
        </g>
      </svg>
      {tool !== "select" && mode === "edit" && <ToolHint />}
      {mode === "track" && <DrawingHint />}
    </div>
  );
}

function ToolHint() {
  const { tool, draft } = useUiStore();
  return (
    <div className="hint" role="status">
      <span>{TOOL_HINTS_FR[tool]}</span>
      {draft.length > 0 && (
        <span className="muted">
          ({draft.length} point{draft.length > 1 ? "s" : ""})
        </span>
      )}
    </div>
  );
}

/**
 * Entrée des secours : cercle orange + flèche de la direction d'entrée
 * (sens dans lequel le pompier entre ; origine du repère des trajectoires).
 */
function EntranceMarker({
  entrance,
  sym,
  rotDeg,
}: {
  entrance: ReferenceEntrance;
  sym: number;
  rotDeg: number;
}) {
  const [x, y] = entrance.position;
  const h = entrance.heading;
  const len = sym * 2.6;
  return (
    <g pointerEvents="none" data-testid="entrance-marker">
      {h !== undefined && (
        <g transform={`translate(${x} ${y}) rotate(${(h * 180) / Math.PI})`}>
          <line
            x1={sym * 0.7}
            y1={0}
            x2={len}
            y2={0}
            stroke="#ffb020"
            strokeWidth={sym * 0.22}
            strokeLinecap="round"
          />
          <path
            d={`M${len + sym * 0.5} 0 L${len - sym * 0.2} ${-sym * 0.45} L${len - sym * 0.2} ${sym * 0.45} Z`}
            fill="#ffb020"
            stroke="#7c2d12"
            strokeWidth={sym * 0.06}
          />
        </g>
      )}
      <g transform={`translate(${x} ${y}) rotate(${-rotDeg})`}>
        <circle r={sym * 0.7} fill="none" stroke="#ffb020" strokeWidth={sym * 0.18} />
        <text
          y={sym * 1.5}
          fontSize={sym * 0.5}
          textAnchor="middle"
          fontWeight={800}
          fill="#b45309"
          paintOrder="stroke"
          stroke="#fff"
          strokeWidth={sym * 0.12}
        >
          ENTRÉE SECOURS
        </text>
      </g>
    </g>
  );
}

function DrawingHint() {
  const { drawing, drawnPaths } = useTrackingStore();
  if (!drawing) return null;
  const n = drawnPaths.length;
  return (
    <div className="hint" role="status">
      Parcours du pompier {n} : touchez le plan point par point depuis l'entrée.
    </div>
  );
}

/** Parcours de simulation tracés au doigt (pointillés numérotés). */
function DrawnPaths({ sym }: { sym: number }) {
  const paths = useTrackingStore((s) => s.drawnPaths);
  return (
    <g pointerEvents="none" data-testid="drawn-paths">
      {paths.map((path, i) =>
        path.length === 0 ? null : (
          <g key={i}>
            <polyline
              points={path.map(([x, y]) => `${x},${y}`).join(" ")}
              fill="none"
              stroke="#7c3aed"
              strokeWidth={sym * 0.12}
              strokeDasharray={`${sym * 0.4} ${sym * 0.25}`}
            />
            {path.map(([x, y], k) => (
              <circle key={k} cx={x} cy={y} r={sym * 0.2} fill="#7c3aed" />
            ))}
          </g>
        ),
      )}
    </g>
  );
}
