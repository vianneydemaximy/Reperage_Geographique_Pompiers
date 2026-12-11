/**
 * Rendu SVG d'un élément du plan, en coordonnées monde (mètres). Les symboles
 * gardent une taille constante à l'écran (`sym` = taille en mètres d'un
 * symbole de ~22 px) et les textes restent droits malgré la rotation.
 */
import { memo } from "react";
import {
  EQUIPMENT_SHORT,
  PLAN_COLORS,
  isSafetyGreen,
  type PlanElement,
  type Point,
} from "@reperage/plan-schema";
import { EXIT_PICTOGRAM, PICTOGRAMS } from "./pictograms";

const pts = (p: Point[]) => p.map(([x, y]) => `${x},${y}`).join(" ");

type Props = {
  el: PlanElement;
  sym: number;
  /** Rotation de la vue en degrés (pour garder les textes droits). */
  viewRotationDeg: number;
  selected: boolean;
  highlighted: boolean;
  emphasizeExits: boolean;
};

function ElementViewImpl({
  el,
  sym,
  viewRotationDeg,
  selected,
  highlighted,
  emphasizeExits,
}: Props) {
  const c = PLAN_COLORS;
  const cls = [
    el.status === "auto" ? "el-auto" : "",
    selected ? "el-selected" : "",
    highlighted ? "pulse" : "",
    emphasizeExits && (el.kind === "emergencyExit" || el.kind === "evacuationRoute") ? "pulse" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // Contour pointillé = détection automatique non vérifiée.
  const dash = el.status === "auto" ? `${sym * 0.25} ${sym * 0.18}` : undefined;
  const upright = (x: number, y: number) => `rotate(${-viewRotationDeg} ${x} ${y})`;

  switch (el.kind) {
    case "wall":
      return (
        <polyline
          className={cls}
          points={pts(el.points)}
          fill="none"
          stroke={c.wall}
          strokeWidth={Math.max(el.thickness, sym * 0.12)}
          strokeLinecap="square"
          strokeDasharray={el.status === "auto" && el.confidence < 0.5 ? dash : undefined}
        />
      );
    case "room":
      return (
        <g className={cls}>
          <polygon
            points={pts(el.polygon)}
            fill={highlighted ? "#ffd400" : c.room}
            fillOpacity={highlighted ? 0.6 : 0.35}
            stroke="#64748b"
            strokeWidth={sym * 0.06}
          />
        </g>
      );
    case "stair":
    case "elevator":
      return (
        <polygon
          className={cls}
          points={pts(el.polygon)}
          fill={c[el.kind]}
          fillOpacity={0.3}
          stroke={c[el.kind]}
          strokeWidth={sym * 0.1}
          strokeDasharray={dash}
        />
      );
    case "evacuationRoute":
      return el.polygon ? (
        <polygon
          className={cls}
          points={pts(el.polygon)}
          fill={c.evacuationRoute}
          fillOpacity={0.5}
        />
      ) : (
        <polyline
          className={cls}
          points={pts(el.path ?? [])}
          fill="none"
          stroke={c.evacuationRoute}
          strokeWidth={sym * 0.3}
          strokeLinejoin="round"
          strokeDasharray={el.alternate ? `${sym * 0.5} ${sym * 0.3}` : undefined}
        />
      );
    case "door": {
      const [x, y] = el.position;
      const dx = (Math.cos(el.angle) * el.width) / 2;
      const dy = (Math.sin(el.angle) * el.width) / 2;
      return (
        <line
          className={cls}
          x1={x - dx}
          y1={y - dy}
          x2={x + dx}
          y2={y + dy}
          stroke={c.door}
          strokeWidth={sym * 0.22}
          strokeLinecap="round"
        />
      );
    }
    case "emergencyExit": {
      const [x, y] = el.position;
      const s = sym * 1.1;
      return (
        <g className={cls} transform={`translate(${x} ${y}) rotate(${-viewRotationDeg})`}>
          {el.status === "auto" ? (
            // Non vérifiée : simple cadre, le pictogramme de la photo reste visible dessous
            // (la détection ne distingue pas à coup sûr une issue d'un autre panneau vert).
            <>
              {selected && (
                <circle r={s * 0.95} fill="none" stroke="#ffd400" strokeWidth={s * 0.16} />
              )}
              <rect
                x={-s / 2}
                y={-s / 2}
                width={s}
                height={s}
                rx={s * 0.12}
                fill="rgba(255,255,255,0.001)"
                stroke={c.emergencyExit}
                strokeWidth={s * 0.1}
                strokeDasharray={dash}
              />
            </>
          ) : (
            <image href={EXIT_PICTOGRAM} x={-s / 2} y={-s / 2} width={s} height={s} />
          )}
        </g>
      );
    }
    case "equipment": {
      const [x, y] = el.position;
      const s = sym;
      const short = EQUIPMENT_SHORT[el.equipmentType];
      // Type à préciser : contour seul, pour ne pas crier autant qu'un équipement identifié.
      const unknown = short === "?";
      const base = isSafetyGreen(el.equipmentType) ? c.emergencyExit : c.equipment;
      if (unknown) {
        // Type à préciser : anneau sans fond (le pictogramme de la photo reste visible
        // dessous, c'est lui qu'il faut reconnaître) et petit « ? » en haut à droite.
        // Sélectionné : anneau jaune épais, impossible à manquer.
        return (
          <g className={cls} transform={`translate(${x} ${y}) rotate(${-viewRotationDeg})`}>
            {selected && (
              <circle r={s * 0.95} fill="none" stroke="#ffd400" strokeWidth={s * 0.16} />
            )}
            <circle
              r={s * 0.6}
              fill="rgba(255,255,255,0.001)"
              stroke={selected ? "#0a3438" : "#5b7c80"}
              strokeWidth={s * 0.07}
              strokeDasharray={`${s * 0.16} ${s * 0.1}`}
            />
            <g transform={`translate(${s * 0.5} ${-s * 0.5})`}>
              <circle r={s * 0.24} fill="#ffffff" stroke="#5b7c80" strokeWidth={s * 0.05} />
              <text
                fontSize={s * 0.3}
                fill="#3d5a5e"
                fontWeight={700}
                textAnchor="middle"
                dominantBaseline="central"
              >
                ?
              </text>
            </g>
          </g>
        );
      }
      const picto = PICTOGRAMS[el.equipmentType];
      if (picto) {
        return (
          <g className={cls} transform={`translate(${x} ${y}) rotate(${-viewRotationDeg})`}>
            <image href={picto} x={-s / 2} y={-s / 2} width={s} height={s} />
            {/* Contour pointillé = détection non vérifiée, comme les autres symboles. */}
            {dash && (
              <rect
                x={-s / 2}
                y={-s / 2}
                width={s}
                height={s}
                rx={s * 0.22}
                fill="none"
                stroke="#fff"
                strokeWidth={s * 0.06}
                strokeDasharray={dash}
              />
            )}
          </g>
        );
      }
      return (
        <g className={cls} transform={`translate(${x} ${y}) rotate(${-viewRotationDeg})`}>
          <rect
            x={-s / 2}
            y={-s / 2}
            width={s}
            height={s}
            rx={s * 0.12}
            fill={base}
            stroke="#fff"
            strokeWidth={s * 0.06}
            strokeDasharray={dash}
          />
          <text
            fontSize={s * (short.length > 2 ? 0.36 : 0.5)}
            fill="#fff"
            fontWeight={700}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {short}
          </text>
        </g>
      );
    }
    case "label": {
      const [x, y] = el.position;
      const h = Math.max(el.height ?? 0, sym * 0.55);
      return (
        <text
          className={cls}
          x={x}
          y={y}
          fontSize={h}
          fill={highlighted ? "#b45309" : c.label}
          fontWeight={highlighted ? 800 : 600}
          textAnchor="middle"
          dominantBaseline="central"
          transform={upright(x, y)}
          paintOrder="stroke"
          stroke="#fff"
          strokeWidth={h * 0.18}
        >
          {el.text}
        </text>
      );
    }
  }
}

export const ElementView = memo(ElementViewImpl);
