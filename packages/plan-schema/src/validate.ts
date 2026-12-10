import { BuildingSchema, PlanElementSchema, SCHEMA_VERSION } from "./schema";
import type { Building, PlanElement } from "./types";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function formatIssues(issues: { path: PropertyKey[]; message: string }[]): string[] {
  return issues.map((i) => `${i.path.map(String).join(".") || "(racine)"} : ${i.message}`);
}

/** Valide un bâtiment (après migration éventuelle). Ne lève jamais d'exception. */
export function validateBuilding(input: unknown): ValidationResult<Building> {
  const migrated = migrateBuilding(input);
  if (!migrated.ok) return migrated;
  const res = BuildingSchema.safeParse(migrated.value);
  return res.success
    ? { ok: true, value: res.data }
    : { ok: false, errors: formatIssues(res.error.issues) };
}

export function validateElement(input: unknown): ValidationResult<PlanElement> {
  const res = PlanElementSchema.safeParse(input);
  return res.success
    ? { ok: true, value: res.data }
    : { ok: false, errors: formatIssues(res.error.issues) };
}

/** Parse un JSON texte (import de fichier) puis valide. */
export function parseBuildingJson(text: string): ValidationResult<Building> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`JSON invalide : ${(e as Error).message}`] };
  }
  return validateBuilding(data);
}

/**
 * Migrations entre versions du schéma. Chaque nouvelle version ajoute une
 * étape `from → to` ici ; on n'écrit jamais dans l'ancien format.
 */
export function migrateBuilding(input: unknown): ValidationResult<unknown> {
  if (typeof input !== "object" || input === null) {
    return { ok: false, errors: ["Le document n'est pas un objet"] };
  }
  const version = (input as { schemaVersion?: unknown }).schemaVersion;
  if (version === SCHEMA_VERSION) return { ok: true, value: input };
  if (version === "0.1.0") return { ok: true, value: from01(input as Record<string, unknown>) };
  return {
    ok: false,
    errors: [
      `schemaVersion « ${String(version)} » non prise en charge (attendu ${SCHEMA_VERSION})`,
    ],
  };
}

/** 0.1.0 → 0.2.0 : le repère « Vous êtes ici » n'existe plus, ses éléments sont retirés. */
function from01(doc: Record<string, unknown>): unknown {
  const levels = Array.isArray(doc.levels) ? (doc.levels as unknown[]) : doc.levels;
  return {
    ...doc,
    schemaVersion: SCHEMA_VERSION,
    levels: Array.isArray(levels)
      ? levels.map((level) => {
          const l = level as { elements?: unknown };
          return Array.isArray(l?.elements)
            ? {
                ...l,
                elements: l.elements.filter(
                  (e) => (e as { kind?: unknown })?.kind !== "youAreHere",
                ),
              }
            : level;
        })
      : levels,
  };
}
