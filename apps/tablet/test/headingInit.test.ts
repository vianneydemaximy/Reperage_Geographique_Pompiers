import { createBuilding, createLevel } from "@reperage/plan-schema";
import { describe, expect, it, vi } from "vitest";
import {
  connectGateway,
  setSnapMode,
  stopSource,
  teamPlanPosition,
} from "../src/app/trackingActions";
import { engageAt, initHeading, rotationToArrow } from "../src/domain/beaconFrame";
import { usePlanStore } from "../src/store/planStore";
import { useTrackingStore } from "../src/store/trackingStore";

/** Passerelle factice : le test envoie lui-même les lignes reçues sur le port. */
const port = vi.hoisted(() => ({ send: (_line: string) => {} }));
vi.mock("../src/services/gateway", () => ({
  serialUnavailableReason: () => null,
  startSimulatedGateway: () => ({ stop: async () => {} }),
  openSerialGateway: async (handlers: { onLine: (line: string) => void }) => {
    port.send = handlers.onLine;
    return { stop: async () => {} };
  },
}));

describe("direction de départ", () => {
  it("attend quelques pas avant de fixer la direction", () => {
    const cal = engageAt([10, 4], 0);
    expect(initHeading([11.3, 4], cal, false, 2)).toBeNull();
    // Le pied avance vers −x de son repère : il faut un demi-tour.
    const oriented = initHeading([7.4, 4], cal, false, 2)!;
    expect(oriented.awaitingHeading).toBe(false);
    expect(Math.abs(oriented.rotationDeg)).toBe(180);
  });

  it("tient compte d'un capteur monté en miroir", () => {
    expect(rotationToArrow(Math.PI / 2, false)).toBe(-90);
    expect(rotationToArrow(Math.PI / 2, true)).toBe(90);
  });

  it("après « Connecter la passerelle », les premiers pas suivent la flèche", async () => {
    const level = createLevel("RDC", 0);
    // Flèche vers le haut du plan (−y).
    usePlanStore.getState().open({
      ...createBuilding("Test"),
      levels: [level],
      referenceEntrance: { levelId: level.id, position: [5, 5], heading: -Math.PI / 2 },
    });
    await connectGateway();
    setSnapMode("off");
    let seq = 0;
    const receive = (x: number, y: number, foot: 0 | 1) =>
      port.send(
        `{"id":"B1","x":${x.toFixed(1)},"y":${y.toFixed(1)},"etage":0,"etat":"NORMAL","bat":100,"rssi":-45,"snr":11,"pas":${seq},"pied":${foot},"seq":${seq++},"sauts":0}`,
      );
    const cal = () => useTrackingStore.getState().calibrations.B1;
    const shown = () => teamPlanPosition(useTrackingStore.getState().tracking.teams.B1!)!.p;

    // Pied pas encore relié : la ceinture envoie 0, 0 et rien n'est engagé.
    receive(0, 0, 0);
    expect(cal()).toBeUndefined();
    // Pied relié, avec une position déjà accumulée depuis son allumage.
    receive(12, -3, 1);
    expect(cal()).toMatchObject({ origin: [12, -3], awaitingHeading: true });
    // Il marche à 170° de son zéro : un pas ne suffit pas, deux fixent la direction.
    const rad = (170 * Math.PI) / 180;
    const walk = (m: number) => receive(12 + m * Math.cos(rad), -3 + m * Math.sin(rad), 1);
    walk(1.3);
    expect(cal()!.awaitingHeading).toBe(true);
    walk(2.6);
    expect(cal()!.awaitingHeading).toBe(false);
    walk(5.2);
    expect(shown()[0]).toBeCloseTo(5, 0);
    expect(shown()[1]).toBeCloseTo(5 - 5.2, 0);
    await stopSource();
  });
});
