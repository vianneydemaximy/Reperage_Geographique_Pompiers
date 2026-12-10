/**
 * Enregistrement des données de la passerelle dans IndexedDB, par paquets, au
 * fil de l'eau : un onglet fermé ou rechargé ne fait pas perdre un essai.
 * L'export est un fichier JSON local, rejouable avec `replay` (dataCheck.ts).
 */
import { TRACKING_CONFIG } from "../config/tracking";
import { replay, report, type CaptureEntry } from "../domain/dataCheck";
import { splitLines } from "../domain/telemetry";
import { db, type RecordingRow } from "./db";
import { downloadBlob } from "./download";

const FLUSH_MS = 1000;

export type Recorder = {
  add(entry: CaptureEntry): void;
  /** Écrit ce qui reste en mémoire et arrête l'enregistrement. */
  close(): Promise<void>;
};

export function createRecorder(startedAt = Date.now()): Recorder {
  const id = `rec-${startedAt}`;
  let pending: CaptureEntry[] = [];
  let index = 0;
  let lineCount = 0;
  let received = false;
  let writing: Promise<void> = Promise.resolve();

  const flush = () => {
    writing = writing.then(async () => {
      // Rien n'est créé tant que la passerelle n'a pas envoyé de données.
      if (!received || pending.length === 0) return;
      const entries = pending;
      pending = [];
      for (const e of entries) if ("data" in e) lineCount += e.data.split("\n").length - 1;
      try {
        await db.transaction("rw", db.recordings, db.recordingBatches, async () => {
          await db.recordingBatches.put({
            id: `${id}:${index}`,
            recordingId: id,
            index,
            entries,
          });
          await db.recordings.put({ id, startedAt, updatedAt: Date.now(), lineCount });
        });
        index++;
      } catch (e) {
        console.warn("Enregistrement impossible", e);
      }
    });
    return writing;
  };

  const timer = setInterval(() => void flush(), FLUSH_MS);
  const onHide = () => void flush();
  globalThis.addEventListener?.("pagehide", onHide);

  return {
    add(entry) {
      if ("data" in entry) received = true;
      pending.push(entry);
    },
    async close() {
      clearInterval(timer);
      globalThis.removeEventListener?.("pagehide", onHide);
      await flush();
    },
  };
}

export async function listRecordings(): Promise<RecordingRow[]> {
  return db.recordings.orderBy("startedAt").reverse().toArray();
}

export async function loadEntries(id: string): Promise<CaptureEntry[]> {
  const batches = await db.recordingBatches.where("recordingId").equals(id).toArray();
  return batches.sort((a, b) => a.index - b.index).flatMap((b) => b.entries);
}

export async function deleteRecording(id: string): Promise<void> {
  await db.transaction("rw", db.recordings, db.recordingBatches, async () => {
    await db.recordings.delete(id);
    await db.recordingBatches.where("recordingId").equals(id).delete();
  });
}

/** Contenu du fichier exporté : flux brut, lignes reconstituées et bilan du test. */
export function recordingFile(entries: CaptureEntry[]) {
  let buffer = "";
  const lines: { at: number; line: string }[] = [];
  for (const e of entries) {
    if (!("data" in e)) continue;
    const split = splitLines(buffer, e.data);
    buffer = split.rest;
    for (const line of split.lines) lines.push({ at: e.at, line });
  }
  const check = replay(entries, TRACKING_CONFIG);
  const end = entries[entries.length - 1]?.at ?? check.startedAt;
  return {
    format: "reperage-gateway-recording",
    version: 1,
    startedAt: new Date(check.startedAt).toISOString(),
    config: TRACKING_CONFIG,
    check: report(check, end, TRACKING_CONFIG).map(({ id, status, detail }) => ({
      id,
      status,
      detail,
    })),
    lines,
    entries,
  };
}

export async function downloadRecording(id: string): Promise<void> {
  const file = recordingFile(await loadEntries(id));
  const stamp = file.startedAt.slice(0, 19).replace(/[:T]/g, "-");
  downloadBlob(
    new Blob([JSON.stringify(file, null, 1)], { type: "application/json" }),
    `passerelle-${stamp}.json`,
  );
}
