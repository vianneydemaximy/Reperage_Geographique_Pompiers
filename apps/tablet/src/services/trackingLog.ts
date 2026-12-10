/**
 * Journal du suivi en direct (PRD B6, EF-A6 « Could ») : chaque message reçu est enregistré
 * dans IndexedDB, par lots d'une seconde, pour être rejoué ou exporté en RETEX.
 * Hors ligne, sur l'appareil uniquement.
 */
import { newId } from "@reperage/plan-schema";
import type { PositionMessage } from "@reperage/tracking";
import { db, type TrackingSessionRow } from "./db";

const FLUSH_MS = 1000;

let session: TrackingSessionRow | null = null;
/** Dernière session close : les acquittements donnés après l'arrêt lui reviennent. */
let last: TrackingSessionRow | null = null;
let buffer: PositionMessage[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
let writing: Promise<void> = Promise.resolve();

/** Écrit le tampon et la ligne de session ; les écritures sont mises en file. */
function flush(s: TrackingSessionRow | null = session): Promise<void> {
  if (!s) return writing;
  const batch = s === session ? buffer : [];
  if (s === session) buffer = [];
  s.messageCount += batch.length;
  const row = { ...s, acks: [...s.acks] };
  writing = writing
    .then(() =>
      db.transaction("rw", db.trackingSessions, db.trackingMessages, async () => {
        if (batch.length)
          await db.trackingMessages.bulkAdd(batch.map((m) => ({ sessionId: s.id, m })));
        await db.trackingSessions.put(row);
      }),
    )
    .catch((e) => console.warn("Journal du suivi : écriture impossible", e));
  return writing;
}

function close(): TrackingSessionRow | null {
  const s = session;
  if (!s) return null;
  if (timer) clearInterval(timer);
  timer = null;
  s.endedAt = Date.now();
  void flush(s);
  session = null;
  last = s;
  return s;
}

/**
 * Ouvre une session d'enregistrement (la précédente est close). La session existe dès le retour
 * synchrone : les messages reçus juste après sont enregistrés.
 */
export function startRecording(
  meta: Omit<
    TrackingSessionRow,
    "id" | "startedAt" | "messageCount" | "acks" | "endedAt" | "interrupted"
  >,
): string {
  close();
  last = null;
  session = { ...meta, id: newId(), startedAt: Date.now(), messageCount: 0, acks: [] };
  buffer = [];
  void flush();
  timer = setInterval(() => void flush(), FLUSH_MS);
  return session.id;
}

export function record(m: PositionMessage): void {
  if (session) buffer.push(m);
}

/** Acquittement : rattaché à la session en cours, sinon à la dernière session close. */
export function recordAck(deviceId: string): void {
  const target = session ?? last;
  if (!target) return;
  target.acks.push({ at: Date.now(), deviceId });
  if (target !== session) void flush(target);
}

/** Oublie la dernière session close (rejeu, changement de plan). */
export function forgetLast(): void {
  last = null;
}

export async function stopRecording(): Promise<void> {
  close();
  await writing;
}

export function activeSessionId(): string | null {
  return session?.id ?? null;
}

// Fermeture ou mise en arrière-plan de la page : vider le tampon sans attendre la minuterie.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => void flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flush();
  });
}

/**
 * Sessions restées ouvertes après une fermeture de l'application : closes à l'heure de leur
 * dernier message enregistré et marquées « interrompues ».
 */
async function closeOrphans(rows: TrackingSessionRow[]): Promise<void> {
  for (const r of rows) {
    if (r.endedAt !== undefined || r.id === session?.id) continue;
    const msgs = await db.trackingMessages.where("sessionId").equals(r.id).sortBy("id");
    r.endedAt = msgs.length ? msgs[msgs.length - 1]!.m.receivedAt : r.startedAt;
    r.messageCount = msgs.length;
    r.interrupted = true;
    await db.trackingSessions.put(r);
  }
}

export async function listSessions(buildingId: string): Promise<TrackingSessionRow[]> {
  await writing;
  const rows = await db.trackingSessions.where("buildingId").equals(buildingId).toArray();
  await closeOrphans(rows);
  return rows.sort((a, b) => b.startedAt - a.startedAt);
}

export async function loadSession(
  id: string,
): Promise<{ session: TrackingSessionRow; messages: PositionMessage[] } | null> {
  await writing;
  const s = await db.trackingSessions.get(id);
  if (!s) return null;
  const rows = await db.trackingMessages.where("sessionId").equals(id).sortBy("id");
  return { session: s, messages: rows.map((r) => r.m) };
}

export async function deleteSession(id: string): Promise<void> {
  if (last?.id === id) last = null;
  await writing;
  await db.transaction("rw", db.trackingSessions, db.trackingMessages, async () => {
    await db.trackingSessions.delete(id);
    await db.trackingMessages.where("sessionId").equals(id).delete();
  });
}
