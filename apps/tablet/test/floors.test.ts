import {
  createBuilding,
  createLevel,
  createManualElement,
  type Level,
} from "@reperage/plan-schema";
import { describe, expect, it } from "vitest";
import {
  frameForLevel,
  recalibrateAt,
  setTeamLevel,
  startRecalibration,
  teamPlanPosition,
} from "../src/app/trackingActions";
import { TRACKING_CONFIG } from "../src/config/tracking";
import { headingToPlan } from "../src/domain/beaconFrame";
import { floorLabel, mapBetweenLevels, nextFloor } from "../src/domain/floors";
import { parseTelemetryLine } from "../src/domain/telemetry";
import { EMPTY_TRACKING, applyMessage } from "../src/domain/tracking";
import { usePlanStore } from "../src/store/planStore";
import { useTrackingStore } from "../src/store/trackingStore";

/** Étage rectangulaire de `w` × `h` mètres dont le coin haut-gauche est en (`x`, `y`). */
function floor(label: string, order: number, x: number, y: number, w: number, h: number): Level {
  const level = createLevel(label, order);
  level.elements.push(
    createManualElement({
      kind: "wall",
      thickness: 0.2,
      points: [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ],
    }),
  );
  return level;
}

describe("étages", () => {
  it("nomme le prochain étage au-dessus ou en dessous", () => {
    const levels = [floor("RDC", 0, 0, 0, 10, 10)];
    expect(nextFloor(levels, 1)).toEqual({ label: "R+1", order: 1 });
    expect(nextFloor(levels, -1)).toEqual({ label: "Sous-sol", order: -1 });
    expect(floorLabel(-2)).toBe("Sous-sol 2");
  });

  it("reporte une position à la même place relative du bâtiment", () => {
    const rdc = floor("RDC", 0, 0, 0, 20, 10);
    const up = floor("R+1", 1, 5, 2, 40, 20);
    expect(mapBetweenLevels([5, 5], rdc, up)).toEqual([15, 12]);
  });
});

describe("changement d'étage pendant le suivi", () => {
  const rdc = floor("RDC", 0, 0, 0, 20, 10);
  const up = floor("R+1", 1, 5, 2, 40, 20);
  const building = {
    ...createBuilding("Test"),
    levels: [rdc, up],
    referenceEntrance: { levelId: rdc.id, position: [0, 5] as [number, number], heading: 0 },
  };

  const frame = (x: number, seq: number) =>
    parseTelemetryLine(
      `{"id":"B1","x":${x},"y":0,"z":0,"etage":0,"etat":"NORMAL","bat":100,"rssi":-51,"snr":11,"pas":${seq},"pied":1,"seq":${seq},"sauts":0}`,
    )!;

  it("garde l'endroit et le cap, et fige le trajet de l'étage quitté", () => {
    usePlanStore.getState().open(building);
    let tracking = EMPTY_TRACKING;
    for (const [i, x] of [0, 2, 4, 6].entries())
      tracking = applyMessage(
        tracking,
        frame(x, i + 1),
        1000 + i,
        () => rdc.id,
        TRACKING_CONFIG,
      ).state;
    useTrackingStore.getState().set({
      tracking,
      calibrations: {},
      teamLevels: {},
      floorSince: {},
      pastTrails: [],
      pinnedVictims: {},
      matching: {},
      particles: {},
      snapMode: "off",
    });
    const team = () => useTrackingStore.getState().tracking.teams.B1!;
    expect(teamPlanPosition(team())!.p).toEqual([6, 5]);

    setTeamLevel("B1", up.id);

    const there = teamPlanPosition(team())!;
    expect(there.levelId).toBe(up.id);
    expect(there.p[0]).toBeCloseTo(17);
    expect(there.p[1]).toBeCloseTo(12);
    expect(headingToPlan(0, frameForLevel(up))).toBeCloseTo(headingToPlan(0, frameForLevel(rdc)));

    const left = useTrackingStore.getState().pastTrails;
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ levelId: rdc.id });
    const frozen = JSON.stringify(left);
    startRecalibration("B1");
    recalibrateAt([30, 8], up);
    expect(teamPlanPosition(team())!.p[0]).toBeCloseTo(30);
    expect(JSON.stringify(useTrackingStore.getState().pastTrails)).toBe(frozen);
  });
});
