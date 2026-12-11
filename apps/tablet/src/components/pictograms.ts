/**
 * Pictogrammes des équipements : un fichier par type dans `assets/pictograms/` (nom du fichier
 * = type). Origines et licences dans `assets/CREDITS.md`. Les types encore inconnus et « Autre »
 * n'en ont pas.
 */
import type { EquipmentType } from "@reperage/plan-schema";
import extinguisher from "../../../../assets/extinguisher.png";
import exitSign from "../../../../assets/pictograms/emergencyExit.svg?url";

/** Issue de secours (ISO 7010 E001) : ce n'est pas un type d'équipement. */
export const EXIT_PICTOGRAM = exitSign;

const files = import.meta.glob<string>("../../../../assets/pictograms/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

export const PICTOGRAMS: Partial<Record<EquipmentType, string>> = {
  ...Object.fromEntries(
    Object.entries(files).map(([path, url]) => [path.split("/").pop()!.replace(".svg", ""), url]),
  ),
  fireExtinguisher: extinguisher,
};
