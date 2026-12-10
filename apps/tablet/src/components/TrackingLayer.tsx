/**
 * Calque SVG du suivi (B4) : fil d'Ariane, pastille numérotée et cap de chaque pompier
 * présent sur le niveau affiché ; pastille rouge clignotante en alerte, grise si la
 * liaison est perdue. Coordonnées monde (mètres) ; tailles constantes à l'écran.
 */
import { memo } from "react";
import type { Point } from "@reperage/plan-schema";
import { deviceColor, inAlert, linkState, type DeviceTrack } from "../domain/tracking";
import { useTrackingStore } from "../store/trackingStore";

const pts = (p: Point[]) => p.map(([x, y]) => `${x},${y}`).join(" ");

export function TrackingLayer({
  levelId,
  entranceLevelId,
  sym,
  rotDeg,
}: {
  levelId: string;
  entranceLevelId: string;
  /** Taille d'un symbole en mètres (voir PlanCanvas). */
  sym: number;
  rotDeg: number;
}) {
  const { state, now, followId, mapMatching, showRawTrail } = useTrackingStore();
  const devices = state.order.map((id) => state.devices[id]!);
  return (
    <g data-testid="tracking-layer" pointerEvents="none">
      {mapMatching &&
        showRawTrail &&
        devices.map((d) => (
          <Trail
            key={`r-${d.deviceId}`}
            d={d}
            raw
            levelId={levelId}
            entranceLevelId={entranceLevelId}
            sym={sym}
          />
        ))}
      {devices.map((d) => (
        <Trail
          key={`t-${d.deviceId}`}
          d={d}
          levelId={levelId}
          entranceLevelId={entranceLevelId}
          sym={sym}
        />
      ))}
      {devices
        .filter((d) => d.levelId === levelId)
        .map((d) => (
          <Badge
            key={d.deviceId}
            d={d}
            sym={sym}
            rotDeg={rotDeg}
            lost={linkState(d, now).lost}
            selected={d.deviceId === followId}
          />
        ))}
      {devices
        // Anneau d'alerte laissé à la position de l'alerte quand le pompier est affiché ailleurs
        // (autre niveau, ou étage sans plan reporté sur ce niveau).
        .filter(
          (d) =>
            d.alert &&
            d.alert.levelId === levelId &&
            (d.levelId !== levelId || d.alert.floorOffPlan !== d.floorOffPlan),
        )
        .map((d) => (
          <circle
            key={`a-${d.deviceId}`}
            cx={d.alert!.position[0]}
            cy={d.alert!.position[1]}
            r={sym * 1.2}
            className="blink"
            fill="none"
            stroke="#dc2626"
            strokeWidth={sym * 0.25}
          />
        ))}
    </g>
  );
}

const Trail = memo(function Trail({
  d,
  raw = false,
  levelId,
  entranceLevelId,
  sym,
}: {
  d: DeviceTrack;
  /** Trace brute du boîtier (sans recalage), en gris, pour comparer. */
  raw?: boolean;
  levelId: string;
  entranceLevelId: string;
  sym: number;
}) {
  // Morceaux consécutifs sur ce niveau et le même étage (un pompier peut changer d'étage).
  // Un étage sans plan est reporté sur le niveau d'entrée : son tronçon est estompé pour ne
  // pas laisser croire que le pompier a parcouru ce niveau-là.
  const runs: { points: Point[]; offPlan: boolean }[] = [];
  let run: Point[] = [];
  let floor: number | null = null;
  const close = () => {
    // Sur le niveau d'entrée, seul l'étage 0 a son plan ; les autres étages y sont reportés.
    if (run.length) runs.push({ points: run, offPlan: levelId === entranceLevelId && floor !== 0 });
    run = [];
  };
  for (const t of raw ? d.rawTrail : d.trail) {
    if (t.levelId !== levelId || t.floor !== floor) close();
    floor = t.floor;
    if (t.levelId === levelId) run.push(t.p);
  }
  close();
  return (
    <g data-testid={raw ? `raw-trail-${d.deviceId}` : undefined}>
      {runs
        .filter((r) => r.points.length > 1)
        .map((r, i) => (
          <polyline
            key={i}
            points={pts(r.points)}
            fill="none"
            stroke={raw ? "#64748b" : deviceColor(d.index)}
            strokeOpacity={r.offPlan ? 0.25 : raw ? 0.6 : 0.75}
            data-off-plan={r.offPlan || undefined}
            strokeWidth={sym * (raw ? 0.14 : 0.22)}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={`${sym * 0.05} ${sym * 0.35}`}
          />
        ))}
    </g>
  );
});

function Badge({
  d,
  sym,
  rotDeg,
  lost,
  selected,
}: {
  d: DeviceTrack;
  sym: number;
  rotDeg: number;
  lost: boolean;
  selected: boolean;
}) {
  const [x, y] = d.pose.m;
  const alarm = Boolean(d.alert && !d.alert.acknowledged);
  // L'alerte prime sur la perte de liaison : le pompier à terre au sous-sol reste rouge.
  const alerted = inAlert(d);
  const status = d.last.status;
  const fill = alerted ? "#dc2626" : lost ? "#6b7280" : deviceColor(d.index);
  const r = sym * 0.95;
  const floorTag = d.floorOffPlan ? `${d.last.floor >= 0 ? "+" : ""}${d.last.floor}` : null;
  return (
    <g
      transform={`translate(${x} ${y})`}
      data-testid={`device-${d.deviceId}`}
      data-lost={lost}
      data-status={status}
      data-alert={alerted}
      className={alarm ? "blink" : undefined}
    >
      {selected && <circle r={r * 1.7} fill="none" stroke="#ffd400" strokeWidth={sym * 0.2} />}
      {alerted && <circle r={r * 1.45} fill="none" stroke="#dc2626" strokeWidth={sym * 0.3} />}
      {status === "prealarm" && !alerted && (
        <circle r={r * 1.45} fill="none" stroke="#f59e0b" strokeWidth={sym * 0.22} />
      )}
      {/* Cap : petit triangle devant la pastille. */}
      <g transform={`rotate(${(d.pose.heading * 180) / Math.PI})`}>
        <path
          d={`M${r * 1.75} 0 L${r * 0.85} ${-r * 0.55} L${r * 0.85} ${r * 0.55} Z`}
          fill={fill}
          stroke="#fff"
          strokeWidth={sym * 0.08}
        />
      </g>
      <circle
        r={r}
        fill={fill}
        stroke={lost ? "#111" : "#fff"}
        strokeWidth={sym * 0.16}
        strokeDasharray={lost ? `${sym * 0.25} ${sym * 0.15}` : undefined}
      />
      <g transform={`rotate(${-rotDeg})`}>
        <text
          fontSize={r * 1.15}
          fontWeight={800}
          fill="#fff"
          textAnchor="middle"
          dominantBaseline="central"
        >
          {alerted ? "!" : d.deviceId}
        </text>
        {(floorTag || alerted) && (
          <text
            y={-r * 1.9}
            fontSize={r * 0.8}
            fontWeight={800}
            fill="#111"
            stroke="#fff"
            strokeWidth={sym * 0.12}
            paintOrder="stroke"
            textAnchor="middle"
          >
            {alerted ? d.deviceId : ""}
            {floorTag ? ` ét. ${floorTag}` : ""}
          </text>
        )}
      </g>
    </g>
  );
}
