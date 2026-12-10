/** Outils d'ajout à la main (élément oublié par l'analyse), repliés par défaut. */
import {
  EQUIPMENT_LABELS_FR,
  EquipmentTypeSchema,
  type EquipmentType,
} from "@reperage/plan-schema";
import { cancelDraft, finishDraft, isFreeTool } from "../app/actions";
import { MIN_FREE_POINTS, TOOL_LABELS_FR, type ToolId } from "../domain/editing";
import { useUiStore } from "../store/uiStore";
import { Icon, type IconName } from "./Icon";

const TOOLS: { id: ToolId; icon: IconName }[] = [
  { id: "wall", icon: "wall" },
  { id: "door", icon: "door" },
  { id: "emergencyExit", icon: "exit" },
  { id: "equipment", icon: "extinguisher" },
  { id: "room", icon: "room" },
  { id: "stair", icon: "stairs" },
  { id: "route", icon: "route" },
  { id: "label", icon: "text" },
  { id: "youAreHere", icon: "pin" },
];

export function AddTools() {
  const ui = useUiStore();
  return (
    <div className="add-tools">
      <div className="tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={`btn tool ${ui.tool === t.id ? "active" : ""}`}
            onClick={() => ui.setTool(ui.tool === t.id ? "select" : t.id)}
            aria-pressed={ui.tool === t.id}
          >
            <Icon name={t.icon} size={24} />
            {TOOL_LABELS_FR[t.id]}
          </button>
        ))}
      </div>
      {ui.tool === "equipment" && (
        <select
          aria-label="Type d'équipement"
          value={ui.toolOptions.equipmentType}
          onChange={(e) =>
            ui.set({
              toolOptions: { ...ui.toolOptions, equipmentType: e.target.value as EquipmentType },
            })
          }
        >
          {EquipmentTypeSchema.options.map((t) => (
            <option key={t} value={t}>
              {EQUIPMENT_LABELS_FR[t]}
            </option>
          ))}
        </select>
      )}
      {ui.tool === "door" && ui.draft.length > 0 && (
        <button className="btn" onClick={cancelDraft}>
          Effacer les points
        </button>
      )}
      {isFreeTool(ui.tool) && (
        <div className="grid2">
          <button
            className="btn primary"
            onClick={finishDraft}
            disabled={ui.draft.length < (MIN_FREE_POINTS[ui.tool] ?? 2)}
          >
            Terminer
          </button>
          <button className="btn" onClick={cancelDraft} disabled={ui.draft.length === 0}>
            Effacer le tracé
          </button>
        </div>
      )}
      {ui.tool !== "select" && (
        <button className="btn link" onClick={() => ui.setTool("select")}>
          Arrêter d'ajouter
        </button>
      )}
    </div>
  );
}
