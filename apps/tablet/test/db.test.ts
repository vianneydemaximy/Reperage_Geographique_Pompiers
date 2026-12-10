import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { PlanDatabase } from "../src/services/db";

describe("migration de la base locale", () => {
  it("crée les tables d'enregistrement dans une base v2 issue de la branche de Paul", async () => {
    const name = "db-paul-v2";
    const paul = new Dexie(name);
    paul.version(1).stores({
      buildings: "id, updatedAt",
      images: "id",
      versions: "id, buildingId, [buildingId+version]",
    });
    paul.version(2).stores({
      trackingSessions: "id, buildingId, startedAt",
      trackingMessages: "++id, sessionId",
    });
    await paul.open();
    paul.close();

    const ours = new PlanDatabase(name);
    await ours.recordings.put({ id: "r1", startedAt: 1, updatedAt: 1, lineCount: 0 });
    expect(await ours.recordings.count()).toBe(1);
    expect(await ours.recordingBatches.count()).toBe(0);
    ours.close();
  });
});
