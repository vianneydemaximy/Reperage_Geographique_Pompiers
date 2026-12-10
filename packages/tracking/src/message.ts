/**
 * Contrat du message de position station → tablette (PRD §B1, cahier des charges §8.4
 * « Format du message radio »). Voir docs/tracking.md.
 *
 * Repère « pompier » (celui de x, y et heading) :
 * - origine = point d'entrée de référence, où le pompier remet son boîtier à zéro au départ,
 *   debout dans l'encadrement de la porte, face à l'INTÉRIEUR du bâtiment ;
 * - +y = direction « devant » du pompier au départ ; +x = sa DROITE au départ ; mètres ;
 * - heading en degrés : 0 = devant initial (+y), sens horaire positif vu de dessus
 *   (90 = face à +x, à droite). Vecteur direction du cap h : (sin h, cos h).
 *
 * Les positions sont CUMULÉES depuis le point d'entrée (pas de dx/dy) : un paquet perdu ne
 * décale pas toute la trajectoire.
 */
import { z } from "zod";
// Import ciblé : `z.locales.fr` embarquerait toutes les langues de Zod dans la PWA.
import fr from "zod/v4/locales/fr.js";

/** Statut du porteur, émis par la balise ceinture. */
export const DeviceStatusSchema = z.enum(["normal", "prealarm", "distress", "immobile"]);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const DEVICE_STATUSES: readonly DeviceStatus[] = DeviceStatusSchema.options;

/** Ramène un angle en degrés dans [0, 360). */
export function normalizeHeading(deg: number): number {
  const h = ((deg % 360) + 360) % 360;
  // -0 et les arrondis flottants (359.99999… → 360) retombent sur 0.
  return h === 360 || Object.is(h, -0) ? 0 : h;
}

/** Ce que la station envoie (un message par pompier et par émission, 1 à 2 Hz). */
export const StationMessageSchema = z.object({
  /** Numéro d'équipement (pompier). */
  deviceId: z.string().min(1).max(64),
  /** Numéro de séquence croissant, sert à repérer les paquets perdus. */
  seq: z.number().int().min(0),
  /** Position cumulée en mètres depuis le point d'entrée, repère pompier (+x à droite). */
  x: z.number(),
  /** Position cumulée en mètres depuis le point d'entrée, repère pompier (+y devant). */
  y: z.number(),
  /** Cap en degrés (0 = devant initial, sens horaire), normalisé dans [0, 360). */
  heading: z.number().transform(normalizeHeading),
  /** Écart d'étages depuis le niveau de l'entrée (+1 = un étage au-dessus). */
  floor: z.number().int(),
  status: DeviceStatusSchema,
  /** Niveau de batterie en %. */
  battery: z.number().min(0).max(100),
});

/** Message tel que l'application le manipule : celui de la station + horodatage de réception. */
export const PositionMessageSchema = StationMessageSchema.extend({
  /** Horodatage tablette (ms, horloge de la tablette) ajouté à la réception. */
  receivedAt: z.number(),
});

export type StationMessage = z.output<typeof StationMessageSchema>;
export type PositionMessage = z.output<typeof PositionMessageSchema>;

export interface ParsedPayload {
  messages: PositionMessage[];
  /** Une entrée par message rejeté, en français, avec le chemin du champ fautif. */
  errors: string[];
}

const frenchErrors = fr().localeError;

function formatIssues(index: number | null, issues: readonly z.core.$ZodIssue[]): string {
  const where = index === null ? "message" : `message n°${index}`;
  const details = issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(racine)";
      return `${path} : ${issue.message}`;
    })
    .join(" ; ");
  return `${where} rejeté — ${details}`;
}

/**
 * Décode une trame reçue de la station : chaîne JSON ou valeur déjà décodée, un objet ou un
 * tableau d'objets. Les messages invalides sont ignorés et décrits dans `errors`. Ne lève
 * jamais d'exception.
 */
export function parseStationPayload(data: unknown, receivedAt: number): ParsedPayload {
  let value: unknown = data;
  if (typeof data === "string") {
    try {
      value = JSON.parse(data);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      return { messages: [], errors: [`JSON invalide : ${reason}`] };
    }
  }
  const isBatch = Array.isArray(value);
  const items: unknown[] = isBatch ? (value as unknown[]) : [value];
  const messages: PositionMessage[] = [];
  const errors: string[] = [];
  items.forEach((item, i) => {
    const r = StationMessageSchema.safeParse(item, { error: frenchErrors });
    if (r.success) {
      messages.push({ ...r.data, receivedAt });
    } else {
      errors.push(formatIssues(isBatch ? i : null, r.error.issues));
    }
  });
  return { messages, errors };
}
