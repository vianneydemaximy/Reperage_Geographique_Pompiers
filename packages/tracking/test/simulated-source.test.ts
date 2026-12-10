import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SimulatedSource,
  TimelinePlayer,
  getScenario,
  simulate,
  type PositionMessage,
  type ScenarioInput,
  type SourceStatus,
} from "../src";

const scenario: ScenarioInput = {
  id: "test",
  name: "Test",
  description: "",
  durationS: 5,
  devices: [
    {
      deviceId: "1",
      speedMps: 1,
      path: [
        [0, 0],
        [0, 10],
      ],
    },
  ],
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

function collect() {
  const messages: PositionMessage[] = [];
  const statuses: SourceStatus[] = [];
  return {
    messages,
    statuses,
    onMessage: (m: PositionMessage) => messages.push(m),
    onStatus: (s: SourceStatus) => statuses.push(s),
  };
}

describe("SimulatedSource", () => {
  it("a le type « simulated » et précalcule la chronologie déterministe", () => {
    const src = new SimulatedSource(scenario, { noiseM: 0 });
    expect(src.kind).toBe("simulated");
    expect(src.timeline).toEqual(simulate(scenario, { noiseM: 0 }));
  });

  it("joue la chronologie en temps réel et horodate à la réception", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0 });
    src.start(c.onMessage, c.onStatus);
    expect(c.statuses[0]).toMatchObject({ state: "open" });
    expect(c.messages.map((m) => m.seq)).toEqual([0]); // t = 0 émis immédiatement
    vi.advanceTimersByTime(999);
    expect(c.messages).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1]).toMatchObject({ y: 1, receivedAt: Date.parse("2026-12-04T10:00:01Z") });
    vi.advanceTimersByTime(4000);
    expect(c.messages.map((m) => m.y)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(c.statuses[c.statuses.length - 1]).toEqual({
      state: "closed",
      detail: "Fin du scénario",
    });
  });

  it("utilise l'horloge injectée pour receivedAt", () => {
    const c = collect();
    let n = 100;
    const src = new SimulatedSource(scenario, { noiseM: 0, now: () => (n += 1) });
    src.start(c.onMessage);
    vi.advanceTimersByTime(2000);
    expect(c.messages.map((m) => m.receivedAt)).toEqual([101, 102, 103]);
  });

  it("respecte le multiplicateur de vitesse", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0, speed: 4 });
    src.start(c.onMessage);
    vi.advanceTimersByTime(1000);
    expect(c.messages).toHaveLength(5);
  });

  it("émet 1 à 2 messages par seconde et par pompier sur un scénario de 4 pompiers", () => {
    const s = getScenario("quatre-pompiers")!;
    for (const rateHz of [1, 2]) {
      const c = collect();
      const src = new SimulatedSource(s, { rateHz, packetLoss: 0 });
      src.start(c.onMessage);
      vi.advanceTimersByTime(30_000);
      src.stop();
      for (const id of ["1", "2", "3", "4"]) {
        const mine = c.messages.filter((m) => m.deviceId === id);
        const span = (mine[mine.length - 1]!.receivedAt - mine[0]!.receivedAt) / 1000;
        expect((mine.length - 1) / span).toBeCloseTo(rateHz, 5);
      }
    }
  });

  it("start() deux fois n'émet pas en double ; stop() est idempotent et annule les minuteries", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0 });
    src.start(c.onMessage, c.onStatus);
    src.start(c.onMessage, c.onStatus);
    vi.advanceTimersByTime(2000);
    expect(c.messages.map((m) => m.seq)).toEqual([0, 1, 2]);
    src.stop();
    src.stop();
    expect(c.statuses.filter((s) => s.state === "closed")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(c.messages).toHaveLength(3);
  });

  it("peut être relancé après stop()", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0 });
    src.start(c.onMessage);
    src.stop();
    src.start(c.onMessage);
    vi.advanceTimersByTime(1000);
    expect(c.messages.map((m) => m.seq)).toEqual([0, 0, 1]);
  });

  it("en boucle, rejoue le scénario avec des numéros de séquence toujours croissants", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0, loop: true });
    src.start(c.onMessage, c.onStatus);
    vi.advanceTimersByTime(13_000);
    const seqs = c.messages.map((m) => m.seq);
    expect(seqs.every((s, i) => i === 0 || s > seqs[i - 1]!)).toBe(true);
    expect(c.messages.filter((m) => m.y === 0).length).toBeGreaterThanOrEqual(3);
    expect(c.statuses.some((s) => s.state === "closed")).toBe(false);
    src.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("peut être arrêtée depuis le callback de message", () => {
    const c = collect();
    const src = new SimulatedSource(scenario, { noiseM: 0 });
    src.start((m) => {
      c.onMessage(m);
      if (m.seq === 1) src.stop();
    });
    vi.advanceTimersByTime(10_000);
    expect(c.messages.map((m) => m.seq)).toEqual([0, 1]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("TimelinePlayer", () => {
  it("rattrape un retard d'horloge sans dériver (livre tout ce qui est dû)", () => {
    const delivered: number[] = [];
    let clock = 0;
    const timeline = simulate(scenario, { noiseM: 0, rateHz: 2 });
    const player = new TimelinePlayer(
      timeline,
      (m) => delivered.push(m.seq),
      () => {},
      { clock: () => clock },
    );
    player.start();
    expect(delivered).toEqual([0]);
    // L'onglet a « gelé » 2,2 s : au réveil, tous les messages dus sont livrés d'un coup.
    clock = 2200;
    vi.advanceTimersByTime(500);
    expect(delivered).toEqual([0, 1, 2, 3, 4]);
    // La minuterie suivante vise l'instant dû (2,5 s), pas « maintenant + 0,5 s ».
    clock = 2500;
    vi.advanceTimersByTime(300);
    expect(delivered).toEqual([0, 1, 2, 3, 4, 5]);
    player.stop();
  });

  it("refuse une vitesse nulle ou négative", () => {
    expect(
      () =>
        new TimelinePlayer(
          [],
          () => {},
          () => {},
          { speed: 0 },
        ),
    ).toThrow(RangeError);
  });

  it("une chronologie vide se termine immédiatement", () => {
    const onEnd = vi.fn();
    new TimelinePlayer([], () => {}, onEnd).start();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
