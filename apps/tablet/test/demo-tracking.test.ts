/**
 * Critères de fin du lot B (PRD §4) rejoués sans navigateur : les scénarios du simulateur
 * passent par la même chaîne que l'application (reduceMessage sur le plan de démo).
 */
import { describe, expect, it } from "vitest";
import { validateBuilding, type Wall } from "@reperage/plan-schema";
import { DEMO_LAYOUT, getScenario, simulate, type PositionMessage } from "@reperage/tracking";
import { createDemoBuilding, cutDoors } from "../src/domain/demoBuilding";
import {
  EMPTY_TRACKING,
  acknowledgeAlert,
  activeAlerts,
  deviceRoom,
  floorLabel,
  inAlert,
  linkState,
  measuredRateHz,
  reduceMessage,
  roomAt,
  trackingReadiness,
  type TrackingContext,
  type TrackingState,
} from "../src/domain/tracking";

function play(scenarioId: string, rateHz: 1 | 2, untilS = Infinity, noiseM = 0) {
  const b = createDemoBuilding(new Date("2026-12-04T10:00:00Z"));
  const ready = trackingReadiness(b);
  if (!ready.ok) throw new Error(ready.reason);
  const ctx: TrackingContext = { building: b, entrance: ready.entrance };
  const timeline = simulate(getScenario(scenarioId)!, { rateHz, noiseM, packetLoss: 0 });
  let state: TrackingState = EMPTY_TRACKING;
  const t0 = 1_000_000;
  const seen: PositionMessage[] = [];
  for (const { atMs, message } of timeline) {
    if (atMs > untilS * 1000) break;
    const msg = { ...message, receivedAt: t0 + atMs };
    seen.push(msg);
    state = reduceMessage(state, msg, ctx);
  }
  return { b, state, seen, t0, level: b.levels[0]! };
}

describe("plan de démonstration", () => {
  it("est valide, validé, avec échelle fixée et entrée + direction", () => {
    const b = createDemoBuilding();
    expect(validateBuilding(JSON.parse(JSON.stringify(b))).ok).toBe(true);
    expect(trackingReadiness(b).ok).toBe(true);
    expect(b.referenceEntrance?.heading).toBeCloseTo(-Math.PI / 2);
  });

  it("les murs sont ouverts aux portes", () => {
    const segs = cutDoors(
      [
        [10.5, 2],
        [10.5, 16],
      ],
      DEMO_LAYOUT.doors,
    );
    // Deux portes sur ce mur (y = 5 et y = 12) → trois morceaux.
    expect(segs).toHaveLength(3);
    expect(segs[0]).toEqual([
      [10.5, 2],
      [10.5, 4.55],
    ]);
    const walls = createDemoBuilding().levels[0]!.elements.filter(
      (e): e is Wall => e.kind === "wall",
    );
    // Aucun mur ne passe au centre de l'entrée.
    const blocked = walls.some((w) => {
      const [[x0, y0], [x1, y1]] = w.points as [[number, number], [number, number]];
      return y0 === 16 && y1 === 16 && Math.min(x0, x1) < 12 && Math.max(x0, x1) > 12;
    });
    expect(blocked).toBe(false);
  });
});

describe("scénarios sur le plan de démo (critères de fin du lot B)", () => {
  it("couloir + porte : la pièce affichée suit le pompier (Couloir puis Open space)", () => {
    const early = play("couloir-porte-detresse", 2, 10);
    const d1 = early.state.devices["1"]!;
    expect(roomAt(early.level, d1.pose.m)).toEqual({ text: "Couloir", exact: true });
    const end = play("couloir-porte-detresse", 2);
    const d = end.state.devices["1"]!;
    expect(roomAt(end.level, d.pose.m)).toEqual({ text: "Open space", exact: true });
  });

  it("couloir + porte avec bruit de 10 cm : la pièce reste la bonne", () => {
    const end = play("couloir-porte-detresse", 2, Infinity, 0.1);
    expect(roomAt(end.level, end.state.devices["1"]!.pose.m)?.text).toBe("Open space");
  });

  it("détresse : l'alerte s'ouvre au premier message en détresse, à la dernière position", () => {
    const { state, seen } = play("couloir-porte-detresse", 2);
    const first = seen.find((m) => m.status === "distress")!;
    const alert = state.devices["1"]!.alert!;
    expect(alert.kind).toBe("distress");
    expect(alert.since).toBe(first.receivedAt);
    expect(activeAlerts(state).map((d) => d.deviceId)).toEqual(["1"]);
  });

  it("quatre pompiers à 1 Hz et 2 Hz : 4 pastilles, fréquence mesurée conforme", () => {
    for (const hz of [1, 2] as const) {
      const { state } = play("quatre-pompiers", hz, 30);
      expect(state.order).toHaveLength(4);
      for (const id of state.order) {
        const rate = measuredRateHz(state.devices[id]!)!;
        // 5 % de pertes conseillées par le scénario ignorées ici (packetLoss 0).
        expect(rate).toBeGreaterThan(hz * 0.9);
        expect(rate).toBeLessThan(hz * 1.1);
      }
    }
  });

  it("perte de liaison : pompier 2 muet depuis 25 s → « liaison perdue » à 31 s, pas avant 30 s", () => {
    const at = (s: number) => play("perte-liaison", 1, s);
    const before = at(29);
    expect(linkState(before.state.devices["2"]!, before.t0 + 29_000).lost).toBe(false);
    const after = at(31);
    const now = after.t0 + 31_000;
    expect(linkState(after.state.devices["2"]!, now).lost).toBe(true);
    expect(linkState(after.state.devices["1"]!, now).lost).toBe(false);
  });
});

describe("corrections de relecture (L6)", () => {
  const b = createDemoBuilding(new Date("2026-12-04T10:00:00Z"));
  const ready = trackingReadiness(b);
  if (!ready.ok) throw new Error(ready.reason);
  const ctx: TrackingContext = { building: b, entrance: ready.entrance };
  const base: PositionMessage = {
    deviceId: "7",
    seq: 1,
    x: 0,
    y: 3,
    heading: 0,
    floor: 0,
    status: "normal",
    battery: 80,
    receivedAt: 1000,
  };
  const feed = (msgs: Partial<PositionMessage>[]) =>
    msgs.reduce<TrackingState>(
      (st, patch, i) =>
        reduceMessage(st, { ...base, seq: i + 1, receivedAt: 1000 + i * 500, ...patch }, ctx),
      EMPTY_TRACKING,
    );

  it("étage sans plan : la pastille reste sur le niveau d'entrée, étage indiqué, alerte positionnée", () => {
    const st = feed([{ floor: 1 }, { floor: 1, status: "distress" }]);
    const d = st.devices["7"]!;
    expect(d.levelId).toBe(ready.entrance.levelId);
    expect(d.floorOffPlan).toBe(true);
    expect(d.alert).toMatchObject({ kind: "distress", floor: 1, levelId: ready.entrance.levelId });
    expect(deviceRoom(b, d, ready.entrance.levelId)).toBeNull();
    expect(floorLabel(b, d.levelId, 1, true)).toBe("étage +1 (sans plan)");
    expect(floorLabel(b, d.levelId, 0, false)).toBe("RDC");
  });

  it("une détresse suivie d'une immobilité reste une détresse, avec son heure de début", () => {
    const st = feed([{ status: "distress" }, { status: "immobile" }, { status: "immobile" }]);
    expect(st.devices["7"]!.alert).toMatchObject({ kind: "distress", since: 1000 });
  });

  it("immobilité acquittée puis détresse : nouvelle alerte ; la pastille reste en alerte", () => {
    let st = feed([{ status: "immobile" }]);
    st = acknowledgeAlert(st, "7");
    expect(activeAlerts(st)).toHaveLength(0);
    expect(inAlert(st.devices["7"]!)).toBe(true);
    st = reduceMessage(st, { ...base, seq: 5, receivedAt: 4000, status: "distress" }, ctx);
    expect(st.devices["7"]!.alert).toMatchObject({
      kind: "distress",
      acknowledged: false,
      since: 4000,
    });
    st = reduceMessage(st, { ...base, seq: 6, receivedAt: 4500, status: "normal" }, ctx);
    expect(activeAlerts(st)).toHaveLength(1); // reste affichée jusqu'à l'acquittement
  });
});
