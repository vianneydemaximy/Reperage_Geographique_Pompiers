/**
 * Stockage local hors ligne (IndexedDB via Dexie) : bâtiments, images
 * (originales et redressées) et versions validées.
 */
import Dexie, { type Table } from "dexie";
import { validateBuilding, type Building } from "@reperage/plan-schema";
import type { PositionMessage } from "@reperage/tracking";

export type BuildingRow = { id: string; name: string; updatedAt: string; data: Building };
export type ImageRow = { id: string; blob: Blob; createdAt: string; kind: "source" | "rectified" };
export type VersionRow = {
  id: string;
  buildingId: string;
  version: number;
  createdAt: string;
  data: Building;
};

/** Session de suivi enregistrée (journal RETEX, PRD B6). */
export type TrackingSessionRow = {
  id: string;
  buildingId: string;
  buildingName: string;
  buildingVersion: number;
  sourceKind: "simulator" | "station";
  /** Scénario ou adresse de la station. */
  label: string;
  /** ms (horloge de la tablette). */
  startedAt: number;
  endedAt?: number;
  /** Close à la reprise : l'application a été fermée pendant la réception. */
  interrupted?: boolean;
  messageCount: number;
  /** Acquittements d'alerte par le chef d'agrès. */
  acks: { at: number; deviceId: string }[];
};
export type TrackingMessageRow = { id?: number; sessionId: string; m: PositionMessage };

class PlanDatabase extends Dexie {
  buildings!: Table<BuildingRow, string>;
  images!: Table<ImageRow, string>;
  versions!: Table<VersionRow, string>;
  trackingSessions!: Table<TrackingSessionRow, string>;
  trackingMessages!: Table<TrackingMessageRow, number>;

  constructor(name = "reperage-plans") {
    super(name);
    this.version(1).stores({
      buildings: "id, updatedAt",
      images: "id",
      versions: "id, buildingId, [buildingId+version]",
    });
    // v2 : journal du suivi en direct (B6).
    this.version(2).stores({
      trackingSessions: "id, buildingId, startedAt",
      trackingMessages: "++id, sessionId",
    });
  }
}

export const db = new PlanDatabase();

/** Demande un stockage persistant (sinon iPadOS peut purger après 7 jours). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function listBuildings(): Promise<BuildingRow[]> {
  return db.buildings.orderBy("updatedAt").reverse().toArray();
}

export async function loadBuilding(id: string): Promise<Building | null> {
  const row = await db.buildings.get(id);
  if (!row) return null;
  const res = validateBuilding(row.data);
  if (!res.ok) {
    console.warn("Plan stocké invalide", res.errors);
    return row.data;
  }
  return res.value;
}

export async function saveBuilding(b: Building): Promise<void> {
  await db.buildings.put({ id: b.id, name: b.name, updatedAt: b.metadata.updatedAt, data: b });
}

/** Supprime un bâtiment, ses images et ses versions. */
export async function deleteBuilding(id: string): Promise<void> {
  const b = await db.buildings.get(id);
  const versions = await db.versions.where("buildingId").equals(id).toArray();
  const imageIds = new Set<string>();
  for (const data of [b?.data, ...versions.map((v) => v.data)]) {
    for (const l of data?.levels ?? []) {
      if (l.source?.imageId) imageIds.add(l.source.imageId);
      if (l.source?.rectifiedImageId) imageIds.add(l.source.rectifiedImageId);
    }
  }
  const sessions = await db.trackingSessions.where("buildingId").equals(id).primaryKeys();
  await db.transaction(
    "rw",
    [db.buildings, db.images, db.versions, db.trackingSessions, db.trackingMessages],
    async () => {
      await db.buildings.delete(id);
      await db.versions.where("buildingId").equals(id).delete();
      await db.images.bulkDelete([...imageIds]);
      await db.trackingSessions.bulkDelete(sessions);
      await db.trackingMessages.where("sessionId").anyOf(sessions).delete();
    },
  );
}

export async function putImage(id: string, blob: Blob, kind: ImageRow["kind"]): Promise<void> {
  await db.images.put({ id, blob, kind, createdAt: new Date().toISOString() });
}

export async function getImage(id: string): Promise<Blob | null> {
  return (await db.images.get(id))?.blob ?? null;
}

export async function addVersion(b: Building): Promise<void> {
  await db.versions.put({
    id: `${b.id}@${b.metadata.version}`,
    buildingId: b.id,
    version: b.metadata.version,
    createdAt: b.metadata.validatedAt ?? new Date().toISOString(),
    data: b,
  });
}

export async function getVersion(buildingId: string, version: number): Promise<Building | null> {
  return (await db.versions.get(`${buildingId}@${version}`))?.data ?? null;
}

export async function listVersions(buildingId: string): Promise<VersionRow[]> {
  return (await db.versions.where("buildingId").equals(buildingId).toArray()).sort(
    (a, b) => b.version - a.version,
  );
}
