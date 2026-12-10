/**
 * Bandeau d'alerte en haut de l'écran, visible dans tous les modes : alarmes
 * et détresses non acquittées, binômes sans nouvelles. Disparaît seul quand
 * la situation revient à la normale.
 */
import { acknowledgeAlarm, focusTeam } from "../app/trackingActions";
import { isAlarm } from "../domain/tracking";
import { useTrackingStore } from "../store/trackingStore";
import { formatDuration } from "./TrackingPanel";

export function AlarmBanner({ stage }: { stage: { width: number; height: number } }) {
  const { tracking, acked, now } = useTrackingStore();
  const teams = Object.values(tracking.teams);
  const alarms = teams.filter((t) => isAlarm(t.state) && acked[t.id] !== t.stateSince);
  const lost = teams.filter((t) => tracking.stale.includes(t.id) && !alarms.includes(t));
  if (alarms.length === 0 && lost.length === 0) return null;

  return (
    <div className="trk-banners" role="alert">
      {alarms.map((t) => (
        <div key={t.id} className="trk-banner alarm">
          <strong className="trk-blink">
            ⚠ {t.state === "DETRESSE" ? "DÉTRESSE" : "ALARME"} · Binôme {t.id.replace(/^B/, "")}
          </strong>
          <span>
            {t.state === "DETRESSE" ? "Bouton de détresse appuyé" : "Immobile depuis plus de 30 s"}{" "}
            · depuis {formatDuration(now - t.stateSince)}
          </span>
          <button className="btn small" onClick={() => focusTeam(t.id, stage)}>
            Voir sur le plan
          </button>
          <button className="btn small" onClick={() => acknowledgeAlarm(t.id)}>
            Acquitter
          </button>
        </div>
      ))}
      {lost.map((t) => (
        <div key={t.id} className="trk-banner lost">
          <strong>Binôme {t.id.replace(/^B/, "")} sans nouvelles</strong>
          <span>
            Dernière trame il y a {formatDuration(now - t.lastAt)} · dernière position affichée
          </span>
          <button className="btn small" onClick={() => focusTeam(t.id, stage)}>
            Voir sur le plan
          </button>
        </div>
      ))}
    </div>
  );
}
