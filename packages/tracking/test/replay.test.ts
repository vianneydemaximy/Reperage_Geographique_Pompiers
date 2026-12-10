import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplaySource, timelineFromMessages, type PositionMessage } from "../src";

const m = (seq: number, receivedAt: number, patch: Partial<PositionMessage> = {}) =>
  ({
    deviceId: "1",
    seq,
    x: seq,
    y: 0,
    heading: 0,
    floor: 0,
    status: "normal",
    battery: 90,
    receivedAt,
    ...patch,
  }) satisfies PositionMessage;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("rejeu d'une session (B6)", () => {
  it("chronologie relative au premier message, triée, sans receivedAt", () => {
    const tl = timelineFromMessages([m(2, 5_500), m(1, 5_000), m(3, 6_000)]);
    expect(tl.map((e) => e.atMs)).toEqual([0, 500, 1000]);
    expect(tl[0]!.message).not.toHaveProperty("receivedAt");
    expect(timelineFromMessages([])).toEqual([]);
  });

  it("rejoue avec les intervalles d'origine, accélérés, et signale la fin", () => {
    let clock = 0;
    vi.setSystemTime(0);
    const src = new ReplaySource(
      [m(1, 10_000), m(2, 11_000), m(3, 14_000, { status: "distress" })],
      {
        speed: 2,
        now: () => clock,
        label: "essai",
      },
    );
    const got: PositionMessage[] = [];
    const states: string[] = [];
    src.start(
      (msg) => got.push(msg),
      (s) => states.push(`${s.state}:${s.detail}`),
    );
    expect(got.map((g) => g.seq)).toEqual([1]);
    clock = 500;
    vi.advanceTimersByTime(500);
    expect(got.map((g) => g.seq)).toEqual([1, 2]);
    expect(got[1]!.receivedAt).toBe(500);
    vi.advanceTimersByTime(1_500);
    expect(got.map((g) => g.status)).toEqual(["normal", "normal", "distress"]);
    expect(states).toEqual(["open:Rejeu : essai", "closed:Fin du rejeu : essai"]);
  });

  it("stop() interrompt le rejeu", () => {
    const src = new ReplaySource([m(1, 0), m(2, 1_000)]);
    const got: PositionMessage[] = [];
    src.start((msg) => got.push(msg));
    src.stop();
    src.stop();
    vi.advanceTimersByTime(5_000);
    expect(got).toHaveLength(1);
  });
});
