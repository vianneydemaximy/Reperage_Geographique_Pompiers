import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { TRACKING_CONFIG as cfg } from "../src/config/tracking";
import {
  createDataCheck,
  feed,
  report,
  type CaptureEntry,
  type DataCheck,
  type StepId,
} from "../src/domain/dataCheck";
import { GatewaySimulator, seededRng } from "../src/domain/simulation";
import {
  createRecorder,
  listRecordings,
  loadEntries,
  recordingFile,
} from "../src/services/recorder";

const frame = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: "B1",
    x: 0,
    y: 0,
    etage: 0,
    etat: "NORMAL",
    bat: 100,
    rssi: -41,
    snr: 12,
    pas: 0,
    pied: 1,
    seq: 0,
    sauts: 0,
    ...over,
  }) + "\n";

/** Dix trames correctes, toutes les 2 s, d'un pompier qui marche. */
function healthy(): DataCheck {
  let c = feed(createDataCheck(0), { at: 0, status: "connected", message: "ok" }, cfg);
  for (let i = 0; i < 10; i++)
    c = feed(c, { at: 2000 * i, data: frame({ seq: i, pas: i, x: i * 1.3 }) }, cfg);
  return c;
}

const statusOf = (c: DataCheck, id: StepId, now = 18_000) =>
  report(c, now, cfg).find((s) => s.id === id)!.status;

describe("test de récupération de données", () => {
  it("valide toutes les étapes obligatoires sur un flux correct", () => {
    const bad = report(healthy(), 18_000, cfg).filter((s) => !s.optional && s.status !== "ok");
    expect(bad).toEqual([]);
  });

  it("reconstitue une trame reçue en plusieurs morceaux", () => {
    const line = frame();
    let c = feed(createDataCheck(0), { at: 0, data: line.slice(0, 20) }, cfg);
    expect(c.frames).toBe(0);
    c = feed(c, { at: 1, data: line.slice(20) }, cfg);
    expect(c.frames).toBe(1);
    expect(statusOf(c, "fields", 1)).toBe("ok");
  });

  it.each<[StepId, string]>([
    ["json", '{"id":"B1","x":1\n'],
    ["json", "B1 Etat=NORMAL     | immobile  2 s\n"],
    ["fields", frame({ seq: 10, pas: 9, x: 11.7, rssi: undefined })],
    ["values", frame({ seq: 10, pas: 9, x: 11.7, rssi: 40 })],
    ["values", frame({ seq: 10, pas: 9, x: 11.7, z: 999 })],
    ["sequence", frame({ seq: 200, pas: 9, x: 11.7 })],
    ["foot", frame({ seq: 10, pas: 9, x: 11.7, pied: 0 })],
    ["movement", frame({ seq: 10, pas: 9, x: 90 })],
    ["movement", frame({ seq: 10, pas: 0, x: 0 })],
  ])("signale « %s » en danger après validation", (step, data) => {
    const c = feed(healthy(), { at: 19_000, data }, cfg);
    expect(statusOf(c, step, 19_000)).toBe("warn");
  });

  it("accepte le champ facultatif d'élévation z", () => {
    const c = feed(healthy(), { at: 19_000, data: frame({ seq: 10, pas: 9, x: 11.7, z: 3.1 }) }, cfg);
    expect(statusOf(c, "fields", 19_000)).toBe("ok");
    expect(statusOf(c, "values", 19_000)).toBe("ok");
  });

  it("signale une ceinture devenue muette", () => {
    expect(statusOf(healthy(), "cadence", 40_000)).toBe("warn");
  });

  it("met la liaison en échec quand la passerelle est débranchée", () => {
    const c = feed(healthy(), { at: 19_000, status: "waiting", message: "débranchée" }, cfg);
    expect(statusOf(c, "link", 19_000)).toBe("fail");
  });

  it("passe en échec quand rien n'arrive", () => {
    const c = feed(createDataCheck(0), { at: 0, status: "connected", message: "ok" }, cfg);
    expect(statusOf(c, "data", 5_000)).toBe("pending");
    expect(statusOf(c, "data", 60_000)).toBe("fail");
    // Les étapes suivantes attendent : une seule croix désigne le point bloquant.
    expect(statusOf(c, "json", 60_000)).toBe("pending");
  });

  it("n'avertit pas pour une copie d'alarme arrivée en retard", () => {
    const c = feed(healthy(), { at: 19_000, data: frame({ seq: 8, pas: 9, x: 11.7 }) }, cfg);
    expect(statusOf(c, "sequence", 19_000)).toBe("ok");
  });

  it("accepte la fausse passerelle sur toute la durée du scénario", () => {
    const sim = new GatewaySimulator(cfg, seededRng(3));
    let c = createDataCheck(0);
    for (let at = 100; at <= 130_000; at += 100)
      for (const line of sim.advance(100)) c = feed(c, { at, data: `${line}\n` }, cfg);
    for (const id of ["data", "json", "fields", "values", "movement", "alarm", "victim"] as const)
      expect([id, statusOf(c, id, 130_000)]).toEqual([id, "ok"]);
  });
});

describe("enregistrement de la passerelle", () => {
  it("sauvegarde le flux brut et le relit à l'identique", async () => {
    const entries: CaptureEntry[] = [
      { at: 1000, status: "connected", message: "ok" },
      { at: 1500, data: "# Passerelle prete\r\n" + frame().slice(0, 10) },
      { at: 1600, data: frame().slice(10) },
    ];
    const rec = createRecorder(1000);
    for (const e of entries) rec.add(e);
    await rec.close();

    const [row] = await listRecordings();
    expect(row?.lineCount).toBe(2);
    const saved = await loadEntries(row!.id);
    expect(saved).toEqual(entries);
    expect(recordingFile(saved).lines.map((l) => l.line)).toEqual([
      "# Passerelle prete",
      frame().trim(),
    ]);
  });

  it("ne crée rien si aucune donnée n'est reçue", async () => {
    const before = (await listRecordings()).length;
    const rec = createRecorder(5000);
    rec.add({ at: 5000, status: "error", message: "port occupé" });
    await rec.close();
    expect((await listRecordings()).length).toBe(before);
  });
});
