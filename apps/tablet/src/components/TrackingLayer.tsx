/**
 * Calque du suivi dessiné sur le plan (repère du plan, mètres) : trajets,
 * halo d'incertitude, cône d'orientation, point du binôme, victimes.
 * Les symboles ont une taille fixe à l'écran (`sym` = mètres par symbole) et
 * restent droits quand le plan est tourné (`rotDeg`).
 */
import { useRef } from "react";
import type { Level, Point } from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../config/tracking";
import {
  DEFAULT_CALIBRATION,
  beaconToPlan,
  headingToPlan,
  relativeElevation,
  uncertaintyRadius,
} from "../domain/beaconFrame";
import { isAlarm, resolveLevel, type Team } from "../domain/tracking";
import { frameForLevel } from "../app/trackingActions";
import { usePlanStore } from "../store/planStore";
import { shownMatch, useTrackingStore } from "../store/trackingStore";

export const STATE_COLORS = {
  NORMAL: "#16a34a",
  PREALARME: "#f59e0b",
  ALARME: "#ef4444",
  DETRESSE: "#ef4444",
} as const;

const STALE_COLOR = "#6b7280";
const CONE_HALF_ANGLE = Math.PI / 5;

export const teamColor = (t: Pick<Team, "index">) =>
  TRACKING_CONFIG.teamColors[t.index % TRACKING_CONFIG.teamColors.length]!;

const STATE_TAG: Record<string, string> = {
  PREALARME: "PRÉ-ALARME",
  ALARME: "ALARME",
  DETRESSE: "DÉTRESSE",
};

/** Angle continu (évite qu'une rotation 350° → 10° fasse le tour complet). */
function unwrap(prev: number | undefined, next: number): number {
  if (prev === undefined) return next;
  const d = ((((next - prev) % 360) + 540) % 360) - 180;
  return prev + d;
}

export function TrackingLayer({
  level,
  sym,
  rotDeg,
  showEntryDirection = false,
}: {
  level: Level;
  sym: number;
  rotDeg: number;
  /** Flèche de direction d'entrée au point de départ (mode Suivi). */
  showEntryDirection?: boolean;
}) {
  const building = usePlanStore((s) => s.building);
  const {
    tracking,
    calibrations,
    teamLevels,
    selectedTeam,
    acked,
    snapMode,
    matching,
    particles,
    openings,
    victimPositions,
  } = useTrackingStore();
  const angles = useRef<Record<string, number>>({});
  const teams = Object.values(tracking.teams);
  const startHere = building?.referenceEntrance?.levelId === level.id;
  const showArrow = showEntryDirection && startHere;
  if (teams.length === 0 && tracking.victims.length === 0 && !showArrow) return null;

  const frame = frameForLevel(level);
  const arrowLen = sym * 2.6;
  const arrowDeg = (frame.entryAngle * 180) / Math.PI;
  const calOf = (id: string) => calibrations[id] ?? DEFAULT_CALIBRATION;
  const toPlan = (id: string, p: Point) => beaconToPlan(p, calOf(id), frame);
  /** Recalage sur les murs à afficher pour ce binôme (null = mesures brutes). */
  const matchOf = (id: string) => {
    const m = shownMatch({ snapMode, matching, particles }, id);
    return m && m.levelId === level.id ? m : null;
  };
  const here = teams.filter(
    (t) =>
      resolveLevel(building, teamLevels[t.id], t.beaconFloor, TRACKING_CONFIG.useBeaconFloor) ===
      level.id,
  );
  const coneR = sym * 2.4;
  const transition = `transform ${TRACKING_CONFIG.smoothingMs}ms linear`;

  return (
    <g className="tracking-layer" pointerEvents="none">
      <defs>
        {teams.map((t) => (
          <radialGradient
            key={t.id}
            id={`trk-cone-${t.id}`}
            gradientUnits="userSpaceOnUse"
            cx={0}
            cy={0}
            r={coneR}
          >
            <stop offset="0" stopColor={teamColor(t)} stopOpacity={0.75} />
            <stop offset="1" stopColor={teamColor(t)} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>

      {/* Trajets : un segment par passage continu sur ce niveau. */}
      {teams.map((t) => {
        const segs: Point[][] = [];
        let cur: Point[] = [];
        const flush = () => {
          if (cur.length) segs.push(cur);
          cur = [];
        };
        // Avant le début du recalage : trajet mesuré ; ensuite : trajet recalé.
        const m = matchOf(t.id);
        const since = m?.trail[0]?.at ?? Infinity;
        for (const tp of t.trail) {
          if (tp.at >= since) break;
          if (tp.levelId === level.id) cur.push(toPlan(t.id, tp.p));
          else flush();
        }
        for (const mp of m?.trail ?? []) {
          if (mp.gap) flush();
          cur.push(mp.p);
        }
        flush();
        return segs
          .filter((s) => s.length > 1)
          .map((s, i) => (
            <polyline
              key={`${t.id}-${i}`}
              points={s.map(([x, y]) => `${x},${y}`).join(" ")}
              fill="none"
              stroke={teamColor(t)}
              strokeOpacity={0.75}
              strokeWidth={sym * 0.14}
              strokeDasharray={`${sym * 0.35} ${sym * 0.25}`}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ));
      })}

      {/* Direction d'entrée : axe de départ des trajets (cap 0° du pied). */}
      {showArrow && (
        <g
          transform={`translate(${frame.entrance[0]} ${frame.entrance[1]}) rotate(${arrowDeg})`}
          opacity={0.9}
        >
          <line
            x1={sym * 0.8}
            y1={0}
            x2={arrowLen}
            y2={0}
            stroke="#ffb020"
            strokeWidth={sym * 0.16}
            strokeLinecap="round"
          />
          <path
            d={`M${arrowLen + sym * 0.5} 0 L${arrowLen - sym * 0.1} ${-sym * 0.4} L${arrowLen - sym * 0.1} ${sym * 0.4} Z`}
            fill="#ffb020"
          />
        </g>
      )}

      {/* Ouvertures non prévues par le plan, détectées par le passage d'un binôme. */}
      {openings
        .filter((o) => o.levelId === level.id && !o.addedToPlan)
        .map((o) => (
          <g key={o.id} transform={`translate(${o.position[0]} ${o.position[1]})`}>
            <rect
              transform={`rotate(${(o.angle * 180) / Math.PI})`}
              x={-0.45}
              y={-sym * 0.15}
              width={0.9}
              height={sym * 0.3}
              fill="#fff7ed"
              stroke="#ea580c"
              strokeWidth={sym * 0.08}
              strokeDasharray={`${sym * 0.15} ${sym * 0.1}`}
            />
            <text
              transform={`rotate(${-rotDeg})`}
              y={-sym * 0.45}
              fontSize={sym * 0.5}
              fontWeight={800}
              fill="#ea580c"
              textAnchor="middle"
              paintOrder="stroke"
              stroke="#fff"
              strokeWidth={sym * 0.1}
            >
              ?
            </text>
          </g>
        ))}

      {/* Victimes signalées (décalées pour ne pas cacher le binôme). */}
      {tracking.victims
        .filter((v) => v.levelId === level.id)
        .map((v) => {
          const [x, y] =
            snapMode !== "off" && victimPositions[v.id]
              ? victimPositions[v.id]!
              : toPlan(v.teamId, v.position);
          const s = sym * 0.9;
          const time = new Date(v.at).toLocaleTimeString("fr-FR").slice(0, 5);
          return (
            <g key={v.id} transform={`translate(${x} ${y}) rotate(${-rotDeg})`}>
              <g transform={`translate(${sym * 1.2} ${-sym * 1.2})`}>
                <rect
                  x={-s / 2}
                  y={-s / 2}
                  width={s}
                  height={s}
                  rx={s * 0.2}
                  fill="#1d4ed8"
                  stroke="#fff"
                  strokeWidth={sym * 0.08}
                />
                <text
                  y={s * 0.3}
                  fontSize={s * 0.75}
                  fontWeight={800}
                  fill="#fff"
                  textAnchor="middle"
                >
                  V
                </text>
                <text
                  y={s * 1.25}
                  fontSize={sym * 0.42}
                  fontWeight={700}
                  fill="#1d4ed8"
                  textAnchor="middle"
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth={sym * 0.1}
                >
                  {v.teamId} · {time}
                </text>
              </g>
            </g>
          );
        })}

      {here.map((t) => {
        const m = matchOf(t.id);
        const [x, y] = m ? m.matched : toPlan(t.id, t.position);
        const stale = tracking.stale.includes(t.id);
        const color = stale ? STALE_COLOR : teamColor(t);
        const halo = uncertaintyRadius(t.distance, calOf(t.id), TRACKING_CONFIG);
        const relZ = relativeElevation(t.elevation, calOf(t.id));
        const climbedOneFloor =
          (relZ !== null && relZ >= TRACKING_CONFIG.floorClimbThresholdM) ||
          (relZ === null && t.beaconFloor >= 1);
        const alarmed = t.state !== "NORMAL";
        const unacked = isAlarm(t.state) && acked[t.id] !== t.stateSince;
        const stateColor = STATE_COLORS[t.state];
        let headingDeg: number | null = null;
        if (t.heading !== null) {
          headingDeg = unwrap(
            angles.current[t.id],
            (headingToPlan(t.heading, frame, calOf(t.id)) * 180) / Math.PI,
          );
          angles.current[t.id] = headingDeg;
        }
        // Un binôme occupe environ 1 m au sol ; jamais moins qu'un point lisible à l'écran.
        const r = Math.max(0.5, sym * 0.3);
        return (
          <g key={t.id} style={{ transform: `translate(${x}px, ${y}px)`, transition }}>
            <circle
              r={halo}
              fill={color}
              fillOpacity={0.1}
              stroke={color}
              strokeOpacity={0.45}
              strokeWidth={sym * 0.06}
              strokeDasharray={`${sym * 0.2} ${sym * 0.15}`}
            />
            {headingDeg !== null && !stale && (
              <g style={{ transform: `rotate(${headingDeg}deg)`, transition }}>
                <path
                  d={`M0 0 L${coneR * Math.cos(-CONE_HALF_ANGLE)} ${coneR * Math.sin(-CONE_HALF_ANGLE)} A${coneR} ${coneR} 0 0 1 ${coneR * Math.cos(CONE_HALF_ANGLE)} ${coneR * Math.sin(CONE_HALF_ANGLE)} Z`}
                  fill={`url(#trk-cone-${t.id})`}
                />
              </g>
            )}
            <g transform={`rotate(${-rotDeg})`}>
              {alarmed && !stale && (
                <circle
                  className={unacked || t.state === "PREALARME" ? "trk-pulse" : undefined}
                  r={r * 1.9}
                  fill="none"
                  stroke={stateColor}
                  strokeWidth={sym * 0.16}
                />
              )}
              {t.id === selectedTeam && (
                <circle r={r * 2.5} fill="none" stroke="#111" strokeWidth={sym * 0.08} />
              )}
              <circle
                r={r}
                fill={color}
                stroke={alarmed && !stale ? stateColor : "#fff"}
                strokeWidth={sym * 0.14}
              />
              <text
                y={r * 0.36}
                fontSize={r * 0.95}
                fontWeight={800}
                fill="#fff"
                textAnchor="middle"
              >
                {t.id.replace(/^B/, "")}
              </text>
              {stale && (
                <text
                  x={r * 1.3}
                  y={-r * 0.9}
                  fontSize={sym * 0.6}
                  fontWeight={800}
                  fill={STALE_COLOR}
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth={sym * 0.1}
                >
                  ?
                </text>
              )}
              {(alarmed || stale) && (
                <text
                  y={-r * 2.5}
                  fontSize={sym * 0.45}
                  fontWeight={800}
                  fill={stale ? STALE_COLOR : stateColor}
                  textAnchor="middle"
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth={sym * 0.12}
                >
                  {t.id} · {stale ? "SANS NOUVELLES" : STATE_TAG[t.state]}
                </text>
              )}
              {climbedOneFloor && (
                <text
                  y={r * 2.8}
                  fontSize={sym * 0.42}
                  fontWeight={700}
                  fill={color}
                  textAnchor="middle"
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth={sym * 0.12}
                >
                  Montée d'1 étage
                </text>
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}
