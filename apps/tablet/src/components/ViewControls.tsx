/** Contrôles flottants : zoom, rotation, orientation de référence, fond photo. */
import { orientToEntrance } from "../app/actions";
import { rotateAt, zoomAt } from "../domain/view";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";

export function ViewControls({
  width,
  height,
  hasPhoto,
}: {
  width: number;
  height: number;
  hasPhoto: boolean;
}) {
  const ui = useUiStore();
  const c: [number, number] = [width / 2, height / 2];
  const step = Math.PI / 12;
  return (
    <>
      <div className="floating right">
        <div className="toolbar">
          <button
            className="btn"
            aria-label="Zoomer"
            onClick={() => ui.set({ view: zoomAt(ui.view, 1.4, c) })}
          >
            <Icon name="plus" size={26} />
          </button>
          <button
            className="btn"
            aria-label="Dézoomer"
            onClick={() => ui.set({ view: zoomAt(ui.view, 1 / 1.4, c) })}
          >
            <Icon name="minus" size={26} />
          </button>
          <button
            className="btn"
            aria-label="Tourner à gauche"
            onClick={() => ui.set({ view: rotateAt(ui.view, -step, c) })}
          >
            <Icon name="rotateLeft" />
          </button>
          <button
            className="btn"
            aria-label="Tourner à droite"
            onClick={() => ui.set({ view: rotateAt(ui.view, step, c) })}
          >
            <Icon name="rotateRight" />
          </button>
          <button
            className="btn"
            aria-label="Revenir à l'orientation de référence"
            title="Orientation de référence (entrée des secours en bas)"
            onClick={() => orientToEntrance(width, height)}
          >
            <Icon name="home" />
          </button>
        </div>
      </div>
      {hasPhoto && (
        <div className="floating left layers">
          <button
            className="chip"
            aria-pressed={ui.showBackground}
            title="Photo redressée en fond"
            onClick={() => ui.set({ showBackground: !ui.showBackground })}
          >
            <Icon name="camera" size={20} /> Photo
          </button>
          <button
            className="chip"
            aria-pressed={ui.showVector}
            title="Ce que l'analyse a reconnu (murs, portes, issues…)"
            onClick={() => ui.set({ showVector: !ui.showVector })}
          >
            <Icon name="layers" size={20} /> Détections
          </button>
          {ui.showBackground && ui.showVector && (
            <label className="opacity" title="Opacité de la photo">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={ui.backgroundOpacity}
                aria-label={`Opacité de la photo ${Math.round(ui.backgroundOpacity * 100)} %`}
                onChange={(e) => ui.set({ backgroundOpacity: Number(e.target.value) })}
              />
            </label>
          )}
        </div>
      )}
    </>
  );
}
