import { describe, expect, it } from "vitest";
import {
  createBuilding,
  createLevel,
  createManualElement,
  type Building,
  type Level,
} from "@reperage/plan-schema";
import type { PositionMessage } from "@reperage/tracking";
import {
  acknowledgeAlert,
  activeAlerts,
  EMPTY_TRACKING,
  fromPlanPoint,
  levelForFloor,
  linkState,
  measuredRateHz,
  reduceMessage,
  roomAt,
  toPlanPoint,
  trackingPlanKey,
  trackingReadiness,
  TRAIL_LENGTH,
  type TrackingContext,
} from "../src/domain/tracking";
import { nextVersionNumber } from "../src/domain/editing";

const msg = (p: Partial<PositionMessage> = {}): PositionMessage => ({
  deviceId: "1",
  seq: 0,
  x: 0,
  y: 0,
  heading: 0,
  floor: 0,
  status: "normal",
  battery: 90,
  receivedAt: 1_000,
  ...p,
});

describe("repère pompier → plan (B2)", () => {
  // Entrée en bas d'un plan, le pompier entre vers le HAUT de l'écran (−y du plan).
  const up = { position: [12, 16] as [number, number], heading: -Math.PI / 2 };

  it("avancer tout droit suit la direction d'entrée", () => {
    const p = toPlanPoint(msg({ y: 5 }), up);
    expect(p.m[0]).toBeCloseTo(12);
    expect(p.m[1]).toBeCloseTo(11); // 5 m vers le haut = y du plan qui diminue
    expect(p.heading).toBeCloseTo(-Math.PI / 2);
  });

  it("x = droite du pompier ; tourner de 90° à droite", () => {
    const p = toPlanPoint(msg({ x: 3, heading: 90 }), up);
    expect(p.m[0]).toBeCloseTo(15); // face au haut de l'écran, sa droite est +x
    expect(p.m[1]).toBeCloseTo(16);
    expect(p.heading).toBeCloseTo(0); // il regarde vers +x du plan
  });

  it("entrée vers +x (y du plan vers le bas) : la droite du pompier est +y", () => {
    const east = { position: [0, 5] as [number, number], heading: 0 };
    const p = toPlanPoint(msg({ x: 2, y: 4 }), east);
    expect(p.m[0]).toBeCloseTo(4);
    expect(p.m[1]).toBeCloseTo(7); // y vers le bas
    const back = toPlanPoint(msg({ heading: 180 }), east);
    expect(Math.abs(back.heading)).toBeCloseTo(Math.PI);
  });

  it("conversion en pixels de l'image redressée et aller-retour", () => {
    const oblique = { position: [3, 4] as [number, number], heading: 0.7 };
    const p = toPlanPoint(msg({ x: -1.5, y: 6.2 }), oblique, { metersPerPixel: 0.02 });
    expect(p.px![0]).toBeCloseTo(p.m[0] / 0.02);
    const ff = fromPlanPoint(p.m, oblique);
    expect(ff.x).toBeCloseTo(-1.5);
    expect(ff.y).toBeCloseTo(6.2);
  });
});

function demo(): { b: Building; ctx: TrackingContext; rdc: Level; r1: Level } {
  const rdc: Level = {
    ...createLevel("RDC", 0),
    scale: { metersPerPixel: 0.02, method: "manual", uncertainty: 0.05 },
    elements: [
      createManualElement({
        kind: "room",
        name: "Open space",
        polygon: [
          [13.5, 2],
          [24, 2],
          [24, 9],
          [13.5, 9],
        ],
      }),
      createManualElement({
        kind: "room",
        name: "Bureau",
        polygon: [
          [14, 3],
          [16, 3],
          [16, 5],
          [14, 5],
        ],
      }),
      createManualElement({ kind: "label", text: "COULOIR", position: [12, 9] }),
    ],
  };
  const r1 = createLevel("R+1", 1);
  const b: Building = {
    ...createBuilding("Démo"),
    levels: [rdc, r1],
    referenceEntrance: { levelId: rdc.id, position: [12, 16], heading: -Math.PI / 2 },
  };
  b.metadata = { ...b.metadata, status: "validated", version: 1 };
  return {
    b,
    rdc,
    r1,
    ctx: { building: b, entrance: { levelId: rdc.id, position: [12, 16], heading: -Math.PI / 2 } },
  };
}

describe("pièce et étage (EF-A2)", () => {
  it("la plus petite pièce nommée qui contient le point, sinon le texte le plus proche", () => {
    const { rdc } = demo();
    expect(roomAt(rdc, [20, 5])).toEqual({ text: "Open space", exact: true });
    expect(roomAt(rdc, [15, 4])).toEqual({ text: "Bureau", exact: true });
    expect(roomAt(rdc, [12, 10])).toEqual({ text: "COULOIR", exact: false });
    expect(roomAt(rdc, [0, 30])).toBeNull();
  });

  it("étage relatif → niveau du plan", () => {
    const { b, rdc, r1 } = demo();
    expect(levelForFloor(b, rdc.id, 0)?.id).toBe(rdc.id);
    expect(levelForFloor(b, rdc.id, 1)?.id).toBe(r1.id);
    expect(levelForFloor(b, rdc.id, -1)).toBeNull();
  });
});

describe("état des pompiers (B4)", () => {
  it("fil d'Ariane, paquets perdus, doublons ignorés", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ seq: 1, y: 1 }), ctx);
    s = reduceMessage(s, msg({ seq: 2, y: 2, receivedAt: 2_000 }), ctx);
    s = reduceMessage(s, msg({ seq: 5, y: 3, receivedAt: 3_000 }), ctx); // 3 et 4 perdus
    s = reduceMessage(s, msg({ seq: 4, y: 9, receivedAt: 3_100 }), ctx); // en retard : ignoré
    const d = s.devices["1"]!;
    expect(d.trail).toHaveLength(3);
    expect(d.lost).toBe(2);
    expect(d.ignored).toBe(1);
    expect(d.last.seq).toBe(5);
    expect(d.pose.m[1]).toBeCloseTo(13);
  });

  it("une balise redémarrée (séquence repartie de 0) est acceptée", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ seq: 500 }), ctx);
    s = reduceMessage(s, msg({ seq: 0, y: 2, receivedAt: 5_000 }), ctx);
    expect(s.devices["1"]!.last.seq).toBe(0);
    expect(s.devices["1"]!.lost).toBe(0);
  });

  it("fil d'Ariane borné, pas de point si immobile", () => {
    const { ctx } = demo();
    let s = EMPTY_TRACKING;
    for (let i = 0; i < TRAIL_LENGTH + 50; i++)
      s = reduceMessage(s, msg({ seq: i, y: i * 0.5, receivedAt: i * 500 }), ctx);
    expect(s.devices["1"]!.trail).toHaveLength(TRAIL_LENGTH);
    const n = s.devices["1"]!.trail.length;
    s = reduceMessage(s, msg({ seq: 9_999, y: (TRAIL_LENGTH + 49) * 0.5 + 0.01 }), ctx);
    expect(s.devices["1"]!.trail.length).toBe(n);
  });

  it("étage : le pompier passe sur le niveau R+1", () => {
    const { ctx, r1 } = demo();
    const s = reduceMessage(EMPTY_TRACKING, msg({ floor: 1 }), ctx);
    expect(s.devices["1"]!.levelId).toBe(r1.id);
  });

  it("couleur et ordre stables par ordre d'apparition", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ deviceId: "3" }), ctx);
    s = reduceMessage(s, msg({ deviceId: "1" }), ctx);
    s = reduceMessage(s, msg({ deviceId: "3", seq: 1 }), ctx);
    expect(s.order).toEqual(["3", "1"]);
    expect(s.devices["1"]!.index).toBe(1);
  });

  it("fréquence mesurée sur 10 s", () => {
    const { ctx } = demo();
    let s = EMPTY_TRACKING;
    for (let i = 0; i < 10; i++) s = reduceMessage(s, msg({ seq: i, receivedAt: i * 500 }), ctx);
    expect(measuredRateHz(s.devices["1"]!)).toBeCloseTo(2);
  });
});

describe("alertes et liaison (B5, EF-A3, EF-A4)", () => {
  it("détresse : alerte avec la dernière position, acquittement, nouvel épisode", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ seq: 1, y: 4, status: "distress" }), ctx);
    let a = s.devices["1"]!.alert!;
    expect(a.kind).toBe("distress");
    expect(a.since).toBe(1_000);
    expect(a.position[1]).toBeCloseTo(12);
    expect(activeAlerts(s).map((d) => d.deviceId)).toEqual(["1"]);
    // La position de l'alerte suit la dernière position connue.
    s = reduceMessage(s, msg({ seq: 2, y: 5, status: "distress", receivedAt: 2_000 }), ctx);
    a = s.devices["1"]!.alert!;
    expect(a.since).toBe(1_000);
    expect(a.position[1]).toBeCloseTo(11);
    s = acknowledgeAlert(s, "1");
    expect(activeAlerts(s)).toHaveLength(0);
    // Toujours en détresse : pas de nouveau bandeau.
    s = reduceMessage(s, msg({ seq: 3, status: "distress", receivedAt: 3_000 }), ctx);
    expect(activeAlerts(s)).toHaveLength(0);
    // Retour à la normale puis nouvelle détresse : nouvelle alerte.
    s = reduceMessage(s, msg({ seq: 4, status: "normal", receivedAt: 4_000 }), ctx);
    expect(s.devices["1"]!.alert).toBeNull();
    s = reduceMessage(s, msg({ seq: 5, status: "distress", receivedAt: 5_000 }), ctx);
    expect(activeAlerts(s)[0]!.alert!.since).toBe(5_000);
  });

  it("une alerte non acquittée reste affichée si le statut redevient normal", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ seq: 1, status: "immobile" }), ctx);
    s = reduceMessage(s, msg({ seq: 2, status: "normal", receivedAt: 2_000 }), ctx);
    expect(activeAlerts(s)[0]!.alert!.cleared).toBe(true);
    s = acknowledgeAlert(s, "1");
    expect(s.devices["1"]!.alert).toBeNull();
  });

  it("immobilité puis détresse : nouvelle alerte même si l'immobilité était acquittée", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ seq: 1, status: "immobile" }), ctx);
    s = acknowledgeAlert(s, "1");
    s = reduceMessage(s, msg({ seq: 2, status: "distress", receivedAt: 2_000 }), ctx);
    expect(activeAlerts(s)[0]!.alert!.kind).toBe("distress");
  });

  it("détresse avant immobilité dans le bandeau ; pré-alarme sans bandeau", () => {
    const { ctx } = demo();
    let s = reduceMessage(EMPTY_TRACKING, msg({ deviceId: "2", status: "immobile" }), ctx);
    s = reduceMessage(s, msg({ deviceId: "3", status: "distress", receivedAt: 5_000 }), ctx);
    s = reduceMessage(s, msg({ deviceId: "4", status: "prealarm" }), ctx);
    expect(activeAlerts(s).map((d) => d.deviceId)).toEqual(["3", "2"]);
  });

  it("liaison perdue au-delà de 5 s sans message", () => {
    const { ctx } = demo();
    const s = reduceMessage(EMPTY_TRACKING, msg({ receivedAt: 10_000 }), ctx);
    const d = s.devices["1"]!;
    expect(linkState(d, 14_000)).toEqual({ lost: false, ageMs: 4_000 });
    expect(linkState(d, 15_001).lost).toBe(true);
  });
});

describe("conditions d'accès au suivi", () => {
  it("plan validé + échelle + entrée avec direction", () => {
    const { b } = demo();
    expect(trackingReadiness(b).ok).toBe(true);
    expect(trackingReadiness({ ...b, metadata: { ...b.metadata, status: "draft" } }).ok).toBe(
      false,
    );
    const noHeading = { ...b, referenceEntrance: { ...b.referenceEntrance!, heading: undefined } };
    expect(trackingReadiness(noHeading)).toMatchObject({ ok: false });
    const provisional = {
      ...b,
      levels: b.levels.map((l, i) =>
        i === 0
          ? {
              ...l,
              scale: { metersPerPixel: 0.02, method: "provisional" as const, uncertainty: 1 },
            }
          : l,
      ),
    };
    expect(trackingReadiness(provisional)).toMatchObject({ ok: false });
  });
});

describe("relecture de la pile (repère, étages, versions)", () => {
  it("l'alerte garde son étage sans plan même si le pompier redescend au RDC", async () => {
    const { createDemoBuilding } = await import("../src/domain/demoBuilding");
    const b = createDemoBuilding(new Date("2026-12-04T10:00:00Z"));
    const ready = trackingReadiness(b);
    if (!ready.ok) throw new Error(ready.reason);
    const ctx = { building: b, entrance: ready.entrance };
    const m = (seq: number, floor: number, status: PositionMessage["status"], y: number) =>
      ({
        deviceId: "2",
        seq,
        x: 0,
        y,
        heading: 0,
        floor,
        status,
        battery: 80,
        receivedAt: seq * 500,
      }) as PositionMessage;
    let st = reduceMessage(EMPTY_TRACKING, m(1, 2, "distress", 5), ctx);
    st = reduceMessage(st, m(2, 2, "normal", 5), ctx);
    st = reduceMessage(st, m(3, 0, "normal", 2), ctx);
    const d = st.devices["2"]!;
    expect(d.floorOffPlan).toBe(false);
    expect(d.alert).toMatchObject({ floor: 2, floorOffPlan: true, cleared: true });
    // Fil d'Ariane : les points de l'étage +2 portent leur étage (tronçon séparé, estompé).
    expect(d.trail.map((t) => t.floor)).toEqual([2, 0]);
  });

  it("refuse le suivi si deux niveaux ont le même rang d'étage", async () => {
    const { createDemoBuilding } = await import("../src/domain/demoBuilding");
    const b = createDemoBuilding(new Date("2026-12-04T10:00:00Z"));
    const lv = b.levels[0]!;
    const dup = { ...b, levels: [lv, { ...lv, id: "l2", label: "Mezzanine" }] };
    const r = trackingReadiness(dup);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/même étage.*renommez/);
  });

  it("l'empreinte du repère change avec l'échelle et la direction d'entrée, pas avec la version", async () => {
    const { createDemoBuilding } = await import("../src/domain/demoBuilding");
    const b = createDemoBuilding(new Date("2026-12-04T10:00:00Z"));
    const ready = trackingReadiness(b);
    if (!ready.ok) throw new Error(ready.reason);
    const k = trackingPlanKey(b, ready.entrance);
    expect(trackingPlanKey(b, ready.entrance)).toBe(k);
    expect(trackingPlanKey(b, { ...ready.entrance, heading: 0 })).not.toBe(k);
    const scaled = {
      ...b,
      levels: b.levels.map((l) => ({ ...l, scale: { ...l.scale, metersPerPixel: 0.03 } })),
    };
    expect(trackingPlanKey(scaled, ready.entrance)).not.toBe(k);
    // Retouche sans effet sur le repère (nouvelle version, nom de pièce) : même empreinte.
    const v2 = { ...b, metadata: { ...b.metadata, version: 2 } };
    expect(trackingPlanKey(v2, ready.entrance)).toBe(k);
    // Démo rouverte : mêmes identifiants, même repère.
    const again = createDemoBuilding(new Date("2026-12-05T10:00:00Z"));
    const r2 = trackingReadiness(again);
    if (!r2.ok) throw new Error(r2.reason);
    expect(trackingPlanKey(again, r2.entrance)).toBe(k);
  });

  it("numéro de version strictement croissant après une restauration", () => {
    expect(nextVersionNumber(3, [1, 2, 3])).toBe(4);
    // Version 1 restaurée alors que 1 à 3 existent : la suivante est 4, pas 2.
    expect(nextVersionNumber(1, [1, 2, 3])).toBe(4);
    expect(nextVersionNumber(0, [])).toBe(1);
  });
});
