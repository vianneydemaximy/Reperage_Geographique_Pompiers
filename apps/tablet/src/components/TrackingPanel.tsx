/**
 * Panneau du mode Suivi : source des données (passerelle USB ou simulation),
 * fiche de chaque binôme, victimes, journal et export de la session.
 * Aucune logique ici : tout passe par app/trackingActions.ts.
 */
import { levelsTopDown, type Building } from "@reperage/plan-schema";
import {
  acknowledgeAlarm,
  addOpeningToPlan,
  cancelPlacingStart,
  clearTrace,
  frameForLevel,
  resetOperation,
  setTeamRotation,
  focusPoint,
  snapReasonFor,
  setSnapMode,
  cancelRecalibration,
  connectGateway,
  engageTeam,
  exportSession,
  focusTeam,
  setTeamLevel,
  startRecalibration,
  startSimulation,
  stopSource,
  toggleSound,
} from "../app/trackingActions";
import { TRACKING_CONFIG } from "../config/tracking";
import { DEFAULT_CALIBRATION, relativeElevation, uncertaintyRadius } from "../domain/beaconFrame";
import {
  STATE_LABELS_FR,
  isAlarm,
  linkQuality,
  resolveLevel,
  signalBars,
  type EventLevel,
  type Team,
} from "../domain/tracking";
import { serialUnavailableReason } from "../services/gateway";
import { shownMatch, useTrackingStore } from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";
import { DataTestPanel } from "./DataTestPanel";
import { STATE_COLORS, teamColor } from "./TrackingLayer";

type Stage = { width: number; height: number };

const EVENT_COLORS: Record<EventLevel, string> = {
  info: "var(--muted)",
  ok: "var(--ok)",
  warn: "#f59e0b",
  alarm: "var(--danger)",
  victim: "#3b82f6",
};

const SNAP_MODES = [
  { id: "off", label: "Aucun", title: "Mesures brutes du pied" },
  {
    id: "walls",
    label: "🧱 Murs",
    title: "Le point glisse le long des murs, dans la limite de la marge d'erreur des mesures",
  },
  {
    id: "particles",
    label: "✳ Particules",
    title:
      "Filtre particulaire : le plan prime, les hypothèses qui traversent un mur sont écartées",
  },
] as const;

/** « 1:05 » */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const time = (t: number) => new Date(t).toLocaleTimeString("fr-FR");

function Bars({ n }: { n: number }) {
  return (
    <span className="trk-bars" aria-label={`Signal ${n} sur 4`}>
      {[1, 2, 3, 4].map((i) => (
        <i key={i} className={i <= n ? "on" : ""} style={{ height: 4 + i * 3 }} />
      ))}
    </span>
  );
}

export function TrackingPanel({ building, stage }: { building: Building; stage: Stage }) {
  const st = useTrackingStore();
  const teams = Object.values(st.tracking.teams).sort((a, b) => a.index - b.index);
  const serialReason = serialUnavailableReason();
  const levelId = useUiStore((s) => s.levelId);
  const askConfirm = () =>
    useUiStore.getState().set({
      dialog: {
        kind: "confirm",
        title: "Réinitialiser l'opération ?",
        message:
          "Les binômes, trajets, victimes, ouvertures et le journal seront effacés, et le point de départ retiré du plan. Vous devrez toucher le plan pour placer un nouveau point de départ. La source de données reste connectée.",
        confirmLabel: "Réinitialiser",
        danger: true,
        onConfirm: resetOperation,
      },
    });
  const level = building.levels.find((l) => l.id === levelId) ?? building.levels[0];
  const snapReason = level ? snapReasonFor(level) : null;
  const openings = st.openings.filter((o) => !o.addedToPlan);
  const running = st.source !== "none";
  const statusColor =
    st.status?.kind === "connected"
      ? "var(--ok)"
      : st.status?.kind === "error"
        ? "var(--danger)"
        : st.status
          ? "#f59e0b"
          : "var(--muted)";

  return (
    <aside className="side">
      <section>
        <h3>Source des données</h3>
        <div className="trk-status">
          <span className="trk-dot" style={{ background: statusColor }} />
          <span>{st.status?.message ?? "Aucune source : suivi arrêté"}</span>
        </div>
        {running && (
          <p className="muted">
            {st.linesReceived} trame{st.linesReceived > 1 ? "s" : ""} reçue
            {st.linesReceived > 1 ? "s" : ""}
            {st.lastLineAt !== null &&
              ` · dernière il y a ${formatDuration(st.now - st.lastLineAt)}`}
            {st.invalidLines > 0 && ` · ${st.invalidLines} illisible(s)`}
          </p>
        )}
        <button
          className={`btn ${st.source === "serial" ? "active" : "primary"}`}
          onClick={() => void connectGateway()}
          disabled={serialReason !== null}
          title={serialReason ?? "Choisir le port USB de la passerelle LoRa"}
        >
          🔌 Connecter la passerelle
        </button>
        {serialReason && <p className="muted">{serialReason}</p>}
        <button
          className={`btn ${st.source === "simulation" ? "active" : ""}`}
          onClick={() => void startSimulation()}
        >
          🧪 Tester avec de fausses données
        </button>
        <div className="grid2">
          <button className="btn small" onClick={() => void stopSource()} disabled={!running}>
            ⏹ Arrêter
          </button>
          <button
            className={`btn small ${st.soundOn ? "active" : ""}`}
            onClick={toggleSound}
            aria-pressed={st.soundOn}
          >
            {st.soundOn ? "🔊 Son activé" : "🔇 Son coupé"}
          </button>
        </div>
        {!building.referenceEntrance && (
          <p className="trk-warn">
            Aucune entrée de secours sur ce plan : placez-la en mode Modifier, sinon les binômes
            partent du centre du niveau.
          </p>
        )}
      </section>

      <DataTestPanel />

      <section>
        <h3>Opération</h3>
        {st.placingStart ? (
          <div className="trk-recal" role="status">
            <strong>Placez le point de départ</strong>
            <span>
              Touchez sur le plan l'entrée par laquelle les binômes vont s'engager (porte ou issue :
              le point s'y accroche).
            </span>
            <button className="btn small" onClick={cancelPlacingStart}>
              Plus tard
            </button>
          </div>
        ) : (
          level &&
          building.referenceEntrance && (
            <p className="muted">
              Direction d'entrée (flèche orange) :{" "}
              {
                {
                  chief: "réglée à la numérisation du plan",
                  walls: "alignée sur les murs de l'entrée",
                  center: "vers le centre du plan (aucun mur net près de l'entrée)",
                  config: "fixée dans la configuration",
                }[frameForLevel(level).entrySource]
              }
              .
            </p>
          )
        )}
        <div className="grid2">
          <button className="btn small" onClick={clearTrace} disabled={teams.length === 0}>
            ↺ Réinitialiser le tracé
          </button>
          <button className="btn small danger" onClick={askConfirm}>
            ⟲ Réinitialiser l'opération
          </button>
        </div>
      </section>

      <section>
        <h3>Recalage sur les murs</h3>
        <div className="trk-modes" role="group" aria-label="Méthode de recalage">
          {SNAP_MODES.map((m) => (
            <button
              key={m.id}
              className={`btn small ${st.snapMode === m.id ? "active" : ""}`}
              onClick={() => setSnapMode(m.id)}
              aria-pressed={st.snapMode === m.id}
              title={m.title}
            >
              {m.label}
            </button>
          ))}
        </div>
        {st.snapMode !== "off" && snapReason && <p className="trk-warn">{snapReason}</p>}
        {openings.length > 0 && (
          <>
            <p className="muted">
              Ouvertures non prévues par le plan ({openings.length}) : un binôme a franchi un mur
              au-delà de la marge d'erreur des mesures. Plan obsolète ou mur mal détecté ?
            </p>
            {openings.map((o) => (
              <div key={o.id} className="grid2">
                <button
                  className="btn small trk-left"
                  onClick={() => focusPoint(o.levelId, o.position, stage)}
                >
                  🟧 {time(o.at)} · {o.teamId}
                </button>
                <button className="btn small" onClick={() => addOpeningToPlan(o.id)}>
                  Ajouter une porte
                </button>
              </div>
            ))}
          </>
        )}
      </section>

      {st.recalTeam && (
        <section className="trk-recal" role="status">
          <strong>Recalage de {st.recalTeam}</strong>
          <span>Touchez sur le plan la position réelle du binôme.</span>
          <button className="btn small" onClick={cancelRecalibration}>
            Annuler
          </button>
        </section>
      )}

      <section>
        <h3>Binômes ({teams.length})</h3>
        {teams.length === 0 && (
          <p className="muted">
            {running ? "En attente de la première trame…" : "Lancez une source de données."}
          </p>
        )}
        {teams.map((t) => (
          <TeamCard key={t.id} team={t} building={building} stage={stage} />
        ))}
      </section>

      {st.tracking.victims.length > 0 && (
        <section>
          <h3>Victimes signalées ({st.tracking.victims.length})</h3>
          {st.tracking.victims.map((v) => (
            <button
              key={v.id}
              className="btn small trk-left"
              onClick={() => focusTeam(v.teamId, stage)}
            >
              🟦 {time(v.at)} · par {v.teamId} ·{" "}
              {building.levels.find((l) => l.id === v.levelId)?.label ?? "étage inconnu"}
            </button>
          ))}
        </section>
      )}

      <section>
        <h3>Journal</h3>
        <div className="trk-log">
          {st.tracking.events.length === 0 && <p className="muted">Aucun événement.</p>}
          {st.tracking.events.map((e) => (
            <div key={e.id}>
              <time>{time(e.at)}</time>
              <span style={{ color: EVENT_COLORS[e.level] }}>
                <b>{e.teamId}</b> · {e.text}
              </span>
            </div>
          ))}
        </div>
        <button className="btn small" onClick={exportSession} disabled={st.startedAt === null}>
          ⬇ Exporter la session (JSON)
        </button>
      </section>
    </aside>
  );
}

function TeamCard({ team: t, building, stage }: { team: Team; building: Building; stage: Stage }) {
  const st = useTrackingStore();
  const stale = st.tracking.stale.includes(t.id);
  const levelId = resolveLevel(
    building,
    st.teamLevels[t.id],
    t.beaconFloor,
    TRACKING_CONFIG.useBeaconFloor,
  );
  const level = building.levels.find((l) => l.id === levelId);
  const quality = linkQuality(t);
  const unacked = isAlarm(t.state) && st.acked[t.id] !== t.stateSince;
  const cal = st.calibrations[t.id] ?? DEFAULT_CALIBRATION;
  const halo = uncertaintyRadius(t.distance, cal, TRACKING_CONFIG);
  const relZ = relativeElevation(t.elevation, cal);
  const climbedOneFloor =
    (relZ !== null && relZ >= TRACKING_CONFIG.floorClimbThresholdM) ||
    (relZ === null && t.beaconFloor >= 1);
  const match = shownMatch(st, t.id);
  const correction = match ? Math.hypot(match.correction[0], match.correction[1]) : 0;
  const battery =
    TRACKING_CONFIG.batteryMeasured && t.battery !== null ? `${t.battery} %` : "non mesurée";

  return (
    <div
      className={`trk-card ${st.selectedTeam === t.id ? "selected" : ""}`}
      style={{ borderColor: t.state !== "NORMAL" ? STATE_COLORS[t.state] : undefined }}
    >
      <div className="trk-head">
        <span className="trk-badge" style={{ background: stale ? "#6b7280" : teamColor(t) }}>
          {t.id}
        </span>
        <div className="trk-name">
          <strong>Binôme {t.id.replace(/^B/, "")}</strong>
          <span className="muted">depuis {formatDuration(st.now - t.stateSince)}</span>
        </div>
        <span
          className={`trk-state ${unacked ? "trk-blink" : ""}`}
          style={{ background: stale ? "#6b7280" : STATE_COLORS[t.state] }}
        >
          {stale ? "Sans nouvelles" : STATE_LABELS_FR[t.state]}
        </span>
      </div>

      {cal.awaitingHeading && (
        <p className="trk-warn" role="status">
          Direction à initialiser : faites quelques pas dans le sens de la flèche orange.
        </p>
      )}

      <dl className="trk-meta">
        <dt>Signal</dt>
        <dd>
          <Bars n={stale ? 0 : signalBars(t.rssi)} /> {t.rssi ?? "—"} dBm · SNR {t.snr ?? "—"} ·{" "}
          {t.hops === 0 ? "direct" : `relayé (${t.hops} saut${t.hops > 1 ? "s" : ""})`}
        </dd>
        <dt>Réception</dt>
        <dd>
          {quality === null ? "—" : `${Math.round(quality * 100)} % des trames`} · dernière il y a{" "}
          <span className={stale ? "trk-bad" : ""}>{formatDuration(st.now - t.lastAt)}</span>
        </dd>
        <dt>Pied</dt>
        <dd className={t.footOk === false ? "trk-bad" : ""}>
          {t.footOk === null ? "—" : t.footOk ? "✓ connecté" : "✗ perdu (position figée)"}
        </dd>
        {t.torsoSensorOk === false && (
          <>
            <dt>Torse</dt>
            <dd className="trk-bad">✗ capteur absent : pas d'alarme d'immobilité</dd>
          </>
        )}
        {t.immobileS !== null && (
          <>
            <dt>Immobile</dt>
            <dd>{t.immobileS} s</dd>
          </>
        )}
        <dt>Parcours</dt>
        <dd>
          {t.steps} pas · {Math.round(t.distance * TRACKING_CONFIG.distanceScale)} m · ±
          {halo.toFixed(1)} m
        </dd>
        {(relZ !== null || climbedOneFloor) && (
          <>
            <dt>Élévation</dt>
            <dd>
              {climbedOneFloor ? (
                <strong>Montée d'1 étage{relZ !== null ? ` (+${relZ.toFixed(1)} m)` : ""}</strong>
              ) : (
                `${relZ! >= 0 ? "+" : ""}${relZ!.toFixed(1)} m`
              )}
            </dd>
          </>
        )}
        <dt>Plan</dt>
        <dd>
          {!match
            ? "mesure brute"
            : match.againstWall
              ? `glisse le long d'un mur (correction ${correction.toFixed(1)} m)`
              : correction >= 0.05
                ? `recalé de ${correction.toFixed(1)} m`
                : "mesure brute (aucun mur traversé)"}
        </dd>
        <dt>Direction</dt>
        <dd>
          {t.headingSource === "compass"
            ? "cap du pied"
            : t.headingSource === "motion"
              ? "déduite de la marche"
              : "inconnue (pas encore de déplacement)"}
        </dd>
        <dt>Batterie</dt>
        <dd>{battery}</dd>
        <dt>Orientation</dt>
        <dd>
          <OrientationGauge
            teamId={t.id}
            value={(st.calibrations[t.id] ?? DEFAULT_CALIBRATION).rotationDeg}
          />
        </dd>
      </dl>

      {building.levels.length > 1 && (
        <div className="trk-floors" role="group" aria-label={`Étage du binôme ${t.id}`}>
          <span className="muted">Étage</span>
          {levelsTopDown(building).map((l) => (
            <button
              key={l.id}
              className={`btn small ${l.id === levelId ? "active" : ""}`}
              aria-pressed={l.id === levelId}
              onClick={() => {
                setTeamLevel(t.id, l.id);
                focusTeam(t.id, stage);
              }}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}
      {level && level.scale.method === "provisional" && (
        <p className="trk-warn">
          Échelle non réglée sur cet étage : les distances y sont approximatives.
        </p>
      )}

      <div className="grid2">
        <button className="btn small" onClick={() => focusTeam(t.id, stage)}>
          👁 Voir
        </button>
        <button
          className="btn small"
          onClick={() => engageTeam(t.id)}
          title="Le binôme est à l'entrée de secours : sa position est remise à zéro"
        >
          ⤓ Engager
        </button>
        <button
          className={`btn small ${st.recalTeam === t.id ? "active" : ""}`}
          onClick={() => startRecalibration(t.id)}
          title="Toucher ensuite sa position réelle sur le plan"
        >
          ✥ Recaler
        </button>
        {unacked && (
          <button className="btn small danger" onClick={() => acknowledgeAlarm(t.id)}>
            ✔ Acquitter
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Jauge d'orientation d'un binôme : fait pivoter son trajet autour du point de
 * départ, pour corriger l'écart entre le cap 0° du pied et l'axe d'entrée.
 */
function OrientationGauge({ teamId, value }: { teamId: string; value: number }) {
  const nudge = (d: number) => setTeamRotation(teamId, value + d);
  return (
    <div className="trk-gauge">
      <input
        type="range"
        min={-180}
        max={180}
        step={1}
        value={value}
        onChange={(e) => setTeamRotation(teamId, Number(e.target.value))}
        aria-label={`Orientation du binôme ${teamId}, en degrés`}
      />
      <div className="trk-gauge-row">
        <button className="btn small" onClick={() => nudge(-5)} aria-label="Tourner de 5° à gauche">
          −5°
        </button>
        <button className="btn small" onClick={() => nudge(-1)} aria-label="Tourner de 1° à gauche">
          −1°
        </button>
        <button
          className="btn small trk-gauge-value"
          onClick={() => setTeamRotation(teamId, 0)}
          title="Remettre à 0°"
        >
          {value > 0 ? "+" : ""}
          {value}°
        </button>
        <button className="btn small" onClick={() => nudge(1)} aria-label="Tourner de 1° à droite">
          +1°
        </button>
        <button className="btn small" onClick={() => nudge(5)} aria-label="Tourner de 5° à droite">
          +5°
        </button>
      </div>
    </div>
  );
}
