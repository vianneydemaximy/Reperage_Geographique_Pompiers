import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getScenario, simulate, type PositionMessage } from "@reperage/tracking";
import { createDemoBuilding } from "../src/domain/demoBuilding";
import { RETEX_FORMAT, buildRetex } from "../src/domain/retex";
import { db } from "../src/services/db";
import * as journal from "../src/services/trackingLog";

const T0 = Date.UTC(2026, 11, 4, 10, 0, 0);

function messagesOf(id: string, rateHz = 2): PositionMessage[] {
  return simulate(getScenario(id)!, { rateHz, noiseM: 0, packetLoss: 0 }).map((e) => ({
    ...e.message,
    receivedAt: T0 + e.atMs,
  }));
}

describe("export RETEX (B6)", () => {
  const b = createDemoBuilding(new Date(T0));

  it("couloir + porte + détresse : une alerte dans l'Open space, acquittée, messages bruts", () => {
    const msgs = messagesOf("couloir-porte-detresse");
    const firstDistress = msgs.find((m) => m.status === "distress")!;
    const retex = buildRetex(
      b,
      {
        id: "s1",
        sourceKind: "simulator",
        label: "essai",
        startedAt: T0,
        endedAt: T0 + 60_000,
        acks: [{ at: firstDistress.receivedAt + 4_200, deviceId: "1" }],
      },
      [...msgs].reverse(), // l'ordre d'entrée ne compte pas
      new Date(T0 + 70_000),
    );
    expect(retex.format).toBe(RETEX_FORMAT);
    expect(retex.building).toMatchObject({ id: "demo-suivi", version: 1 });
    expect(retex.session.durationS).toBe(60);
    expect(retex.alerts).toEqual([
      expect.objectContaining({
        deviceId: "1",
        kind: "distress",
        room: "Open space",
        floor: "RDC",
        acknowledgedAfterS: 4.2,
        at: new Date(firstDistress.receivedAt).toISOString(),
      }),
    ]);
    expect(retex.devices).toHaveLength(1);
    expect(retex.devices[0]).toMatchObject({
      deviceId: "1",
      messages: msgs.length,
      lostPackets: 0,
      linkLossEpisodes: 0,
      lastPosition: { room: "Open space", floor: "RDC" },
    });
    expect(retex.messages).toHaveLength(msgs.length);
    expect(retex.messages[0]!.receivedAt).toBe(msgs[0]!.receivedAt);
  });

  it("perte de liaison au milieu d'une session : épisode compté, silence max mesuré", () => {
    const msgs = messagesOf("quatre-pompiers", 1).filter(
      // Trou de 8 s dans les messages du pompier 2.
      (m) => !(m.deviceId === "2" && m.receivedAt > T0 + 10_000 && m.receivedAt < T0 + 18_000),
    );
    const retex = buildRetex(
      b,
      { id: "s", sourceKind: "station", label: "ws", startedAt: T0, acks: [] },
      msgs,
    );
    const d2 = retex.devices.find((d) => d.deviceId === "2")!;
    expect(d2.linkLossEpisodes).toBe(1);
    expect(d2.maxSilenceS).toBeGreaterThanOrEqual(8);
    expect(retex.session.endedAt).toBeNull();
    expect(retex.devices).toHaveLength(4);
  });
});

describe("RETEX : acquittements et silences (relecture L7)", () => {
  const b = createDemoBuilding(new Date(T0));
  const msg = (seq: number, t: number, status: PositionMessage["status"]): PositionMessage => ({
    deviceId: "1",
    seq,
    x: 0,
    y: 3,
    heading: 0,
    floor: 0,
    status,
    battery: 90,
    receivedAt: T0 + t,
  });
  const meta = (acks: { at: number; deviceId: string }[], endedAt?: number) => ({
    id: "s",
    sourceKind: "simulator" as const,
    label: "t",
    startedAt: T0,
    endedAt,
    acks,
  });

  it("immobile acquitté puis détresse jamais acquittée : la détresse reste non acquittée", () => {
    const msgs = [msg(1, 0, "immobile"), msg(2, 5_000, "immobile"), msg(3, 20_000, "distress")];
    const r = buildRetex(b, meta([{ at: T0 + 10_000, deviceId: "1" }]), msgs);
    expect(r.alerts.map((a) => [a.kind, a.acknowledgedAfterS])).toEqual([
      ["immobile", 10],
      ["distress", null],
    ]);
  });

  it("un acquittement ne couvre que les alertes déjà ouvertes, jamais les suivantes", () => {
    const msgs = [msg(1, 0, "distress"), msg(2, 2_000, "normal"), msg(3, 30_000, "distress")];
    // Bandeau affiché sans interruption de 0 à 40 s : l'acquittement couvre les deux épisodes.
    const r = buildRetex(b, meta([{ at: T0 + 40_000, deviceId: "1" }]), msgs);
    expect(r.alerts.map((a) => a.acknowledgedAfterS)).toEqual([40, 10]);
    // Acquittée à 1 s puis nouvelle détresse à 30 s jamais acquittée.
    const r2 = buildRetex(b, meta([{ at: T0 + 1_000, deviceId: "1" }]), msgs);
    expect(r2.alerts.map((a) => a.acknowledgedAfterS)).toEqual([1, null]);
  });

  it("détresse puis aggravation dans le même épisode : un seul acquittement couvre les deux", () => {
    const msgs = [msg(1, 0, "immobile"), msg(2, 4_000, "distress")];
    const r = buildRetex(b, meta([{ at: T0 + 6_000, deviceId: "1" }]), msgs);
    expect(r.alerts.map((a) => a.acknowledgedAfterS)).toEqual([6, 2]);
  });

  it("balise muette jusqu'à la fin : silence final compté comme perte de liaison", () => {
    const msgs = [msg(1, 0, "normal"), msg(2, 1_000, "normal")];
    const r = buildRetex(b, meta([], T0 + 21_000), msgs);
    expect(r.devices[0]).toMatchObject({
      linkLostAtEnd: true,
      linkLossEpisodes: 1,
      maxSilenceS: 20,
    });
    const ok = buildRetex(b, meta([], T0 + 3_000), msgs);
    expect(ok.devices[0]).toMatchObject({ linkLostAtEnd: false, linkLossEpisodes: 0 });
  });
});

describe("journal IndexedDB", () => {
  afterEach(() => vi.useRealTimers());

  it("enregistre par lots, se relit dans l'ordre, se supprime", async () => {
    const id = await journal.startRecording({
      buildingId: "b1",
      buildingName: "Test",
      buildingVersion: 1,
      sourceKind: "simulator",
      label: "essai",
    });
    const msgs = messagesOf("couloir-porte-detresse").slice(0, 25);
    msgs.forEach((m) => journal.record(m));
    journal.recordAck("1");
    await journal.stopRecording();
    const rows = await journal.listSessions("b1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, messageCount: 25, label: "essai" });
    expect(rows[0]!.endedAt).toBeGreaterThanOrEqual(rows[0]!.startedAt);
    expect(rows[0]!.acks).toHaveLength(1);
    const loaded = (await journal.loadSession(id))!;
    expect(loaded.messages.map((m) => m.seq)).toEqual(msgs.map((m) => m.seq));
    await journal.deleteSession(id);
    expect(await journal.listSessions("b1")).toHaveLength(0);
    expect(await journal.loadSession(id)).toBeNull();
  });

  it("les messages reçus juste après le démarrage sont enregistrés (session synchrone)", async () => {
    const id = journal.startRecording({
      buildingId: "b2",
      buildingName: "Test",
      buildingVersion: 1,
      sourceKind: "simulator",
      label: "sync",
    });
    const msgs = messagesOf("couloir-porte-detresse").slice(0, 5);
    msgs.forEach((m) => journal.record(m)); // sans attendre
    await journal.stopRecording();
    expect((await journal.loadSession(id))!.messages.map((m) => m.seq)).toEqual(
      msgs.map((m) => m.seq),
    );
  });

  it("un acquittement donné après l'arrêt revient à la dernière session", async () => {
    const id = journal.startRecording({
      buildingId: "b3",
      buildingName: "Test",
      buildingVersion: 1,
      sourceKind: "station",
      label: "ws",
    });
    await journal.stopRecording();
    journal.recordAck("2");
    const s = (await journal.loadSession(id))!.session;
    expect(s.acks.map((a) => a.deviceId)).toEqual(["2"]);
    journal.forgetLast();
    journal.recordAck("3");
    expect((await journal.loadSession(id))!.session.acks).toHaveLength(1);
  });

  it("session restée ouverte (application fermée) : close à son dernier message, « interrompue »", async () => {
    const m = messagesOf("couloir-porte-detresse")[3]!;
    await db.trackingSessions.put({
      id: "orphan",
      buildingId: "b4",
      buildingName: "Test",
      buildingVersion: 1,
      sourceKind: "station",
      label: "ws",
      startedAt: T0,
      messageCount: 0,
      acks: [],
    });
    await db.trackingMessages.add({ sessionId: "orphan", m });
    const [row] = await journal.listSessions("b4");
    expect(row).toMatchObject({
      id: "orphan",
      interrupted: true,
      endedAt: m.receivedAt,
      messageCount: 1,
    });
  });
});

describe("RETEX sur un plan au repère incomplet ou ambigu", () => {
  const msgs = messagesOf("couloir-porte-detresse");
  const meta = { id: "s", sourceKind: "simulator" as const, label: "t", startedAt: T0, acks: [] };

  it("niveaux de même étage ou brouillon : alertes toujours recalculées", () => {
    const b = createDemoBuilding(new Date(T0));
    const lv = b.levels[0]!;
    const odd = {
      ...b,
      metadata: { ...b.metadata, status: "draft" as const },
      levels: [lv, { ...lv, id: "annexe", label: "Annexe", elements: [] }],
    };
    const r = buildRetex(odd, meta, msgs);
    expect(r.warning).toBeNull();
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0]!.room).toBe("Open space");
  });

  it("sans entrée : avertissement explicite, messages bruts conservés", () => {
    const b = createDemoBuilding(new Date(T0));
    const r = buildRetex({ ...b, referenceEntrance: undefined }, meta, msgs);
    expect(r.warning).toMatch(/entrée/);
    expect(r.alerts).toHaveLength(0);
    expect(r.messages).toHaveLength(msgs.length);
  });
});
