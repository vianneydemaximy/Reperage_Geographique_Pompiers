/**
 * Bandeau rouge des alertes (B5, EF-A3) : détresse ou immobilité, en haut de l'écran, avec
 * la pièce et l'étage de la dernière position connue. Acquittement par un toucher.
 */
import type { Building } from "@reperage/plan-schema";
import { acknowledge, follow } from "../app/tracking";
import { activeAlerts, floorLabel, formatAge, roomAt } from "../domain/tracking";
import { useTrackingStore } from "../store/trackingStore";
import { Icon } from "./Icon";

const KIND_FR = { distress: "DÉTRESSE", immobile: "HOMME À TERRE (immobile)" } as const;

export function AlertBanner({
  building,
  stageSize,
}: {
  building: Building;
  stageSize: { width: number; height: number };
}) {
  const state = useTrackingStore((s) => s.state);
  const now = useTrackingStore((s) => s.now);
  const alerts = activeAlerts(state);
  if (alerts.length === 0) return null;
  return (
    <div className="alert-stack" role="alert" aria-live="assertive">
      {alerts.map((d) => {
        const a = d.alert!;
        const level = building.levels.find((l) => l.id === a.levelId);
        const entranceLevel = building.referenceEntrance?.levelId;
        // Étage et pièce de l'alerte figés à son déclenchement (pas ceux d'où est le pompier).
        const room = level && !a.floorOffPlan ? roomAt(level, a.position) : null;
        const approx = room && level?.id !== entranceLevel;
        return (
          <div
            key={d.deviceId}
            className={`alert-banner ${a.kind}`}
            data-testid={`alert-${d.deviceId}`}
            data-since={a.since}
            data-kind={a.kind}
          >
            <span className="alert-icon" aria-hidden>
              <Icon name="siren" size={40} />
            </span>
            <span className="grow">
              <strong>
                {KIND_FR[a.kind]} — Pompier {d.deviceId}
              </strong>
              <span style={{ display: "block" }}>
                {room
                  ? room.exact && !approx
                    ? room.text
                    : `près de ${room.text}`
                  : "Pièce inconnue"}
                {` · ${floorLabel(building, a.levelId, a.floor, a.floorOffPlan)}`} · depuis{" "}
                {formatAge(Math.max(0, now - a.since))}
                {a.cleared ? " · statut revenu à normal" : ""}
              </span>
            </span>
            <button className="btn" onClick={() => follow(d.deviceId, stageSize)}>
              Voir
            </button>
            <button className="btn alert-ack" onClick={() => acknowledge(d.deviceId)}>
              Acquitter
            </button>
          </div>
        );
      })}
    </div>
  );
}
