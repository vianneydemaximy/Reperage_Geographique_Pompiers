/**
 * Stockage local hors ligne (IndexedDB via Dexie) : bâtiments, images
 * (originales et redressées) et versions validées.
 */
import Dexie, { type Table } from "dexie";
import { validateBuilding, type Building } from "@reperage/plan-schema";
import type { CaptureEntry } from "../domain/dataCheck";

export type BuildingRow = { id: string; name: string; updatedAt: string; data: Building };
export type ImageRow = {
  id: string;
  blob: Blob;
  createdAt: string;
  kind: "source" | "rectified" | "map";
};
export type VersionRow = {
  id: string;
  buildingId: string;
  version: number;
  createdAt: string;
  data: Building;
};

/** Enregistrement d'une connexion à la passerelle (voir services/recorder.ts). */
export type RecordingRow = {
  id: string;
  startedAt: number;
  updatedAt: number;
  lineCount: number;
};
export type RecordingBatchRow = {
  id: string;
  recordingId: string;
  index: number;
  entries: CaptureEntry[];
};

export class PlanDatabase extends Dexie {
  buildings!: Table<BuildingRow, string>;
  images!: Table<ImageRow, string>;
  versions!: Table<VersionRow, string>;
  recordings!: Table<RecordingRow, string>;
  recordingBatches!: Table<RecordingBatchRow, string>;

  constructor(name = "reperage-plans") {
    super(name);
    this.version(1).stores({
      buildings: "id, updatedAt",
      images: "id",
      versions: "id, buildingId, [buildingId+version]",
    });
    this.version(2).stores({
      recordings: "id, startedAt",
      recordingBatches: "id, recordingId",
    });
    // v3 : un navigateur passé par la branche de Paul est déjà en « version 2 » avec
    // d'autres tables (son journal) ; cette version y crée les nôtres.
    this.version(3).stores({
      recordings: "id, startedAt",
      recordingBatches: "id, recordingId",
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
    const maps = data?.site?.imagery;
    if (maps?.satelliteImageId) imageIds.add(maps.satelliteImageId);
    if (maps?.streetImageId) imageIds.add(maps.streetImageId);
    for (const l of data?.levels ?? []) {
      if (l.source?.imageId) imageIds.add(l.source.imageId);
      if (l.source?.rectifiedImageId) imageIds.add(l.source.rectifiedImageId);
    }
  }
  await db.transaction("rw", db.buildings, db.images, db.versions, async () => {
    await db.buildings.delete(id);
    await db.versions.where("buildingId").equals(id).delete();
    await db.images.bulkDelete([...imageIds]);
  });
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

export async function listVersions(buildingId: string): Promise<VersionRow[]> {
  const rows = await db.versions.where("buildingId").equals(buildingId).toArray();
  // Les versions enregistrées avec un ancien format sont migrées à la lecture.
  return rows
    .map((row) => {
      const res = validateBuilding(row.data);
      return res.ok ? { ...row, data: res.value } : row;
    })
    .sort((a, b) => b.version - a.version);
}
