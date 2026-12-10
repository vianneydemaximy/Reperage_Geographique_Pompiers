import { describe, expect, it } from "vitest";
import {
  DEVICE_STATUSES,
  PositionMessageSchema,
  StationMessageSchema,
  normalizeHeading,
  parseStationPayload,
  type StationMessage,
} from "../src";

const valid: StationMessage = {
  deviceId: "3",
  seq: 12,
  x: 1.25,
  y: -4.5,
  heading: 90,
  floor: 0,
  status: "normal",
  battery: 87.5,
};

describe("StationMessageSchema", () => {
  it("accepte un message conforme et le restitue à l'identique", () => {
    expect(StationMessageSchema.parse(valid)).toEqual(valid);
  });

  it("accepte les quatre statuts du cahier des charges", () => {
    expect(DEVICE_STATUSES).toEqual(["normal", "prealarm", "distress", "immobile"]);
    for (const status of DEVICE_STATUSES) {
      expect(StationMessageSchema.safeParse({ ...valid, status }).success).toBe(true);
    }
  });

  it("normalise le cap dans [0, 360)", () => {
    const cases: Array<[number, number]> = [
      [0, 0],
      [360, 0],
      [-90, 270],
      [450, 90],
      [-720, 0],
      [359.5, 359.5],
    ];
    for (const [input, expected] of cases) {
      expect(StationMessageSchema.parse({ ...valid, heading: input }).heading).toBeCloseTo(
        expected,
        9,
      );
    }
    expect(Object.is(normalizeHeading(-0), 0)).toBe(true);
  });

  it("accepte étages négatifs (sous-sol), batterie 0 et 100, seq 0", () => {
    expect(StationMessageSchema.safeParse({ ...valid, floor: -2 }).success).toBe(true);
    expect(StationMessageSchema.safeParse({ ...valid, battery: 0 }).success).toBe(true);
    expect(StationMessageSchema.safeParse({ ...valid, battery: 100 }).success).toBe(true);
    expect(StationMessageSchema.safeParse({ ...valid, seq: 0 }).success).toBe(true);
  });

  it.each([
    ["deviceId vide", { deviceId: "" }],
    ["deviceId trop long", { deviceId: "x".repeat(65) }],
    ["deviceId numérique", { deviceId: 3 }],
    ["seq négatif", { seq: -1 }],
    ["seq non entier", { seq: 1.5 }],
    ["x infini", { x: Infinity }],
    ["y NaN", { y: Number.NaN }],
    ["x en texte", { x: "1.2" }],
    ["cap infini", { heading: -Infinity }],
    ["étage non entier", { floor: 0.5 }],
    ["statut inconnu", { status: "panic" }],
    ["batterie > 100", { battery: 101 }],
    ["batterie < 0", { battery: -1 }],
  ])("rejette : %s", (_label, patch) => {
    expect(StationMessageSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it.each(["deviceId", "seq", "x", "y", "heading", "floor", "status", "battery"])(
    "rejette un message sans %s",
    (field) => {
      const partial: Record<string, unknown> = { ...valid };
      delete partial[field];
      expect(StationMessageSchema.safeParse(partial).success).toBe(false);
    },
  );

  it("ignore les champs inconnus (évolutions futures de la station)", () => {
    const parsed = StationMessageSchema.parse({ ...valid, rssi: -92 });
    expect(parsed).toEqual(valid);
  });

  it("PositionMessage = message station + receivedAt", () => {
    expect(PositionMessageSchema.parse({ ...valid, receivedAt: 1000 })).toEqual({
      ...valid,
      receivedAt: 1000,
    });
    expect(PositionMessageSchema.safeParse(valid).success).toBe(false);
  });
});

describe("parseStationPayload", () => {
  it("décode une chaîne JSON contenant un objet et ajoute receivedAt", () => {
    const r = parseStationPayload(JSON.stringify(valid), 42);
    expect(r.errors).toEqual([]);
    expect(r.messages).toEqual([{ ...valid, receivedAt: 42 }]);
  });

  it("accepte une valeur déjà décodée et un tableau de messages", () => {
    const r = parseStationPayload([valid, { ...valid, deviceId: "4", seq: 3 }], 7);
    expect(r.errors).toEqual([]);
    expect(r.messages.map((m) => m.deviceId)).toEqual(["3", "4"]);
    expect(r.messages.every((m) => m.receivedAt === 7)).toBe(true);
  });

  it("garde les messages valides d'un lot et décrit les invalides en français avec le chemin", () => {
    const r = parseStationPayload(
      JSON.stringify([valid, { ...valid, status: "panic" }, { ...valid, battery: 140 }]),
      0,
    );
    expect(r.messages).toHaveLength(1);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toMatch(/^message n°1 rejeté — status : /);
    expect(r.errors[0]).toMatch(/Option invalide/);
    expect(r.errors[1]).toMatch(/^message n°2 rejeté — battery : Trop grand/);
  });

  it("signale un JSON illisible sans lever d'exception", () => {
    const r = parseStationPayload("{pas du json", 0);
    expect(r.messages).toEqual([]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^JSON invalide/);
  });

  it.each([null, 42, '"texte"', true, undefined, {}])(
    "rejette proprement une trame non objet : %j",
    (data) => {
      const r = parseStationPayload(data, 0);
      expect(r.messages).toEqual([]);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).toMatch(/^message rejeté — /);
    },
  );

  it("un tableau vide ne produit ni message ni erreur", () => {
    expect(parseStationPayload("[]", 0)).toEqual({ messages: [], errors: [] });
  });

  it("nomme le champ imbriqué fautif d'un objet sans deviceId", () => {
    const { deviceId: _d, ...rest } = valid;
    const r = parseStationPayload(rest, 0);
    expect(r.errors[0]).toMatch(/deviceId : /);
  });

  it("un tableau vide (trame de vie de la station) n'est pas une erreur", () => {
    expect(parseStationPayload("[]", 0)).toEqual({ messages: [], errors: [] });
  });
});
