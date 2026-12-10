/**
 * Panneau du mode Suivi (B3, B4) : source des positions (simulateur ou station), liste des
 * pompiers avec pièce, étage, âge du dernier message, batterie et fréquence mesurée.
 */
import { useEffect, useState } from "react";
import type { Building } from "@reperage/plan-schema";
import { SCENARIOS } from "@reperage/tracking";
import {
  PLAN_SCENARIO_IDS,
  PLAN_SCENARIO_NAMES,
  type PlanScenarioVariant,
} from "../domain/planScenario";
import {
  askDeleteSession,
  clearDrawnPaths,
  exportSession,
  replaySession,
  confirmStop,
  follow,
  nextDrawnPath,
  startDrawing,
  startSimulator,
  startStation,
  stopSource,
} from "../app/tracking";
import {
  STATUS_LABELS_FR,
  deviceColor,
  formatAge,
  deviceRoom,
  floorLabel,
  inAlert,
  linkState,
  measuredRateHz,
  type DeviceTrack,
} from "../domain/tracking";
import type { TrackingSessionRow } from "../services/db";
import { activeSessionId, listSessions } from "../services/trackingLog";
import { useTrackingStore } from "../store/trackingStore";
import { Icon } from "./Icon";

export function TrackPanel({
  building,
  stageSize,
}: {
  building: Building;
  stageSize: { width: number; height: number };
}) {
  const t = useTrackingStore();
  const devices = t.state.order.map((id) => t.state.devices[id]!);
  const drawnCount = t.drawnPaths.filter((p) => p.length > 0).length;
  const status = t.sourceStatus;

  return (
    <aside className="side" data-testid="track-panel">
      <section>
        <h3>Source des positions</h3>
        <div className="grid2" role="group" aria-label="Source">
          <button
            className={`btn ${t.sourceKind === "simulator" ? "active" : ""}`}
            onClick={() => t.set({ sourceKind: "simulator" })}
            disabled={t.running}
          >
            Simulateur
          </button>
          <button
            className={`btn ${t.sourceKind === "station" ? "active" : ""}`}
            onClick={() => t.set({ sourceKind: "station" })}
            disabled={t.running}
          >
            Station
          </button>
        </div>

        {t.sourceKind === "simulator" ? (
          <>
            <label className="muted" htmlFor="scenario">
              Scénario {drawnCount > 0 && "(remplacé par les parcours tracés)"}
            </label>
            <select
              id="scenario"
              className="btn"
              value={t.scenarioId}
              disabled={t.running || drawnCount > 0}
              onChange={(e) => t.set({ scenarioId: e.target.value })}
            >
              <optgroup label="Sur ce plan (couloirs et portes détectés)">
                {(Object.keys(PLAN_SCENARIO_IDS) as PlanScenarioVariant[]).map((v) => (
                  <option key={v} value={PLAN_SCENARIO_IDS[v]}>
                    {PLAN_SCENARIO_NAMES[v]}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Scénarios de test (bâtiment fictif)">
                {SCENARIOS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <div className="row" role="group" aria-label="Fréquence">
              {([1, 2] as const).map((hz) => (
                <button
                  key={hz}
                  className={`btn small ${t.rateHz === hz ? "active" : ""}`}
                  onClick={() => t.set({ rateHz: hz })}
                  disabled={t.running}
                >
                  {hz} Hz
                </button>
              ))}
              {([1, 2, 4] as const).map((s) => (
                <button
                  key={s}
                  className={`btn small ${t.speed === s ? "active" : ""}`}
                  onClick={() => t.set({ speed: s })}
                  disabled={t.running}
                  aria-label={`Vitesse × ${s}`}
                >
                  ×{s}
                </button>
              ))}
            </div>
            <div className="row">
              {t.drawing ? (
                <>
                  <button className="btn small" onClick={nextDrawnPath}>
                    <Icon name="userPlus" size={20} /> Pompier suivant
                  </button>
                  <button className="btn small" onClick={() => t.set({ drawing: false })}>
                    Terminer le tracé
                  </button>
                </>
              ) : (
                <button className="btn small" onClick={startDrawing}>
                  <Icon name="edit" size={20} /> Tracer des parcours
                </button>
              )}
              {drawnCount > 0 && (
                <button className="btn small" onClick={clearDrawnPaths}>
                  Effacer ({drawnCount})
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <label className="muted" htmlFor="station-url">
              Adresse de la station (Wi-Fi local)
            </label>
            <input
              id="station-url"
              className="btn"
              inputMode="url"
              value={t.stationUrl}
              disabled={t.running}
              onChange={(e) => t.set({ stationUrl: e.target.value })}
            />
          </>
        )}

        {t.running ? (
          <button
            className="btn danger"
            onClick={() => confirmStop("Arrêter la réception ?", "Arrêter", stopSource)}
          >
            <Icon name="stop" size={20} /> Arrêter
          </button>
        ) : (
          <button
            className="btn primary"
            onClick={() =>
              t.sourceKind === "simulator" ? startSimulator() : startStation(t.stationUrl)
            }
          >
            <Icon name="play" size={20} /> Démarrer{" "}
            {t.sourceKind === "simulator" ? "la simulation" : "la réception"}
          </button>
        )}
        {t.running && t.sourceKind === "station" && status && status.state !== "open" && (
          <div className="link-warning" role="status" data-testid="station-link-warning">
            <Icon name="warn" />
            <span>
              Station non reliée : reconnexion automatique en cours. Les dernières positions restent
              affichées.
            </span>
          </div>
        )}
        {status && (
          <div className="muted" role="status" data-testid="source-status">
            {SOURCE_STATE_FR[status.state]}
            {status.detail ? ` — ${status.detail}` : ""}
            {status.invalidMessages ? ` · ${status.invalidMessages} message(s) rejeté(s)` : ""}
          </div>
        )}
      </section>

      <section>
        <h3>Recalage sur les murs</h3>
        <label className="check">
          <input
            type="checkbox"
            data-testid="map-matching"
            checked={t.mapMatching}
            onChange={(e) => t.set({ mapMatching: e.target.checked })}
          />
          Corriger la dérive des boîtiers avec les murs du plan
        </label>
        {t.mapMatching && (
          <label className="check">
            <input
              type="checkbox"
              data-testid="show-raw-trail"
              checked={t.showRawTrail}
              onChange={(e) => t.set({ showRawTrail: e.target.checked })}
            />
            Montrer aussi la trace brute (gris), pour comparer
          </label>
        )}
      </section>

      <section>
        <h3>Pompiers ({devices.length})</h3>
        {devices.length === 0 && (
          <p className="muted">
            Aucun message reçu. Démarrez la simulation ou la réception de la station.
          </p>
        )}
        {devices.map((d) => (
          <DeviceRow
            key={d.deviceId}
            d={d}
            building={building}
            entranceLevelId={building.referenceEntrance?.levelId ?? ""}
            now={t.now}
            selected={d.deviceId === t.followId}
            onSelect={() => follow(d.deviceId === t.followId ? null : d.deviceId, stageSize)}
          />
        ))}
      </section>

      <JournalSection buildingId={building.id} />
    </aside>
  );
}

const SOURCE_STATE_FR = {
  idle: "En attente",
  connecting: "Connexion…",
  open: "Connecté",
  closed: "Arrêté",
  error: "Erreur",
} as const;

function DeviceRow({
  d,
  building,
  now,
  selected,
  onSelect,
  entranceLevelId,
}: {
  d: DeviceTrack;
  building: Building;
  entranceLevelId: string;
  now: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const link = linkState(d, now);
  const room = deviceRoom(building, d, entranceLevelId);
  const alerted = inAlert(d);
  const rate = measuredRateHz(d);
  const status = d.last.status;
  return (
    <button
      className={`btn device-row ${selected ? "active" : ""} ${link.lost ? "lost" : ""} ${alerted ? "alerted" : ""}`}
      onClick={onSelect}
      data-testid={`device-row-${d.deviceId}`}
      aria-pressed={selected}
    >
      <span
        className="device-dot"
        style={{
          background: alerted ? "#dc2626" : link.lost ? "#6b7280" : deviceColor(d.index),
        }}
        aria-hidden
      >
        {d.deviceId}
      </span>
      <span className="grow" style={{ textAlign: "left" }}>
        <strong data-testid={`device-room-${d.deviceId}`}>
          {room ? (room.exact ? room.text : `près de ${room.text}`) : "Pièce inconnue"}
        </strong>
        <span className="muted" style={{ display: "block", fontSize: 14 }}>
          {floorLabel(building, d.levelId, d.last.floor, d.floorOffPlan)} ·{" "}
          {link.lost ? (
            <b className="lost-text">liaison perdue</b>
          ) : (
            `il y a ${formatAge(link.ageMs)}`
          )}{" "}
          ·{" "}
          <span className="inline-ico">
            <Icon name="battery" size={16} />
            &nbsp;{Math.round(d.last.battery)} %
          </span>
          {rate ? ` · ${rate.toFixed(1).replace(".", ",")} Hz` : ""}
          {d.lost > 0 ? ` · ${d.lost} perdu(s)` : ""}
        </span>
      </span>
      {status !== "normal" && (
        <span className={`status-chip ${status}`} data-testid={`device-status-${d.deviceId}`}>
          {STATUS_LABELS_FR[status]}
        </span>
      )}
    </button>
  );
}

/** Journal des sessions de suivi enregistrées sur l'appareil (PRD B6) : rejouer, exporter. */
function JournalSection({ buildingId }: { buildingId: string }) {
  const { journalVersion, running, replaying } = useTrackingStore();
  const [sessions, setSessions] = useState<TrackingSessionRow[]>([]);
  useEffect(() => {
    let alive = true;
    void listSessions(buildingId).then((rows) => alive && setSessions(rows));
    return () => {
      alive = false;
    };
  }, [buildingId, journalVersion, running]);
  return (
    <section data-testid="journal">
      <h3>Journal (RETEX)</h3>
      {sessions.length === 0 && (
        <p className="muted">Chaque réception est enregistrée sur l'appareil pour être rejouée.</p>
      )}
      {sessions.map((s) => {
        const live = s.id === activeSessionId();
        const duration = s.endedAt ? formatAge(s.endedAt - s.startedAt) : "en cours";
        return (
          <div key={s.id} className="journal-row" data-testid="journal-session">
            <div>
              <strong>
                {new Date(s.startedAt).toLocaleTimeString("fr-FR", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </strong>{" "}
              {s.sourceKind === "station" ? "Station" : "Simulateur"} · {duration} ·{" "}
              {s.messageCount} msg
              {s.interrupted ? " · interrompue" : ""}
              {replaying === s.id && running ? " · rejeu en cours" : ""}
              <span className="muted" style={{ display: "block", fontSize: 13 }}>
                {s.label}
              </span>
            </div>
            <div className="row">
              <button
                className="btn small"
                onClick={() => void replaySession(s.id)}
                disabled={running || live}
              >
                <Icon name="play" size={18} /> Rejouer
              </button>
              <button
                className="btn small"
                onClick={() => void exportSession(s.id)}
                disabled={live}
              >
                <Icon name="download" size={18} /> Exporter
              </button>
              <button
                className="btn small danger"
                onClick={() => askDeleteSession(s.id)}
                disabled={live}
                aria-label="Supprimer la session"
              >
                <Icon name="trash" size={18} />
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
