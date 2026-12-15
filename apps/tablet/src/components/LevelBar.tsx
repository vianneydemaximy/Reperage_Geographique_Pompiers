/**
 * Barre des étages, de haut en bas. En suivi, chaque étage montre les binômes qui s'y
 * trouvent ; ailleurs, on peut ajouter un étage.
 */
import { levelsTopDown, type Building } from "@reperage/plan-schema";
import { selectLevel } from "../app/actions";
import { TRACKING_CONFIG } from "../config/tracking";
import { isAlarm, resolveLevel } from "../domain/tracking";
import { useTrackingStore } from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";
import { teamColor } from "./TrackingLayer";

export function LevelBar({ building, levelId }: { building: Building; levelId: string }) {
  const mode = useUiStore((s) => s.mode);
  const { tracking, teamLevels } = useTrackingStore();
  const tracked = mode === "track";
  const teamsOn = (id: string) =>
    tracked
      ? Object.values(tracking.teams).filter(
          (t) =>
            resolveLevel(
              building,
              teamLevels[t.id],
              t.beaconFloor,
              TRACKING_CONFIG.useBeaconFloor,
            ) === id,
        )
      : [];

  return (
    <nav className="levels" aria-label="Étages">
      {levelsTopDown(building).map((l) => (
        <button
          key={l.id}
          className={`btn ${l.id === levelId ? "active" : ""}`}
          onClick={() => selectLevel(l.id)}
          aria-current={l.id === levelId}
        >
          {l.label}
          {teamsOn(l.id).map((t) => (
            <span
              key={t.id}
              className="level-team"
              style={{ background: isAlarm(t.state) ? "var(--danger)" : teamColor(t) }}
              title={`Binôme ${t.id.replace(/^B/, "")}`}
            >
              {t.id.replace(/^B/, "")}
            </span>
          ))}
        </button>
      ))}
      {!tracked && (
        <button
          className="btn"
          onClick={() => useUiStore.getState().set({ dialog: { kind: "addFloor" } })}
        >
          <Icon name="plus" /> Étage
        </button>
      )}
    </nav>
  );
}
