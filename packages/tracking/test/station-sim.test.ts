import { describe, expect, it, vi } from "vitest";
import { lanAddresses, startFakeStation } from "../scripts/station-sim";
import {
  WebSocketSource,
  getScenario,
  simulate,
  type PositionMessage,
  type StationMessage,
} from "../src";

const hasNativeWebSocket = typeof globalThis.WebSocket !== "undefined";

describe("lanAddresses", () => {
  it("liste des adresses IPv4 (éventuellement aucune hors réseau)", () => {
    for (const ip of lanAddresses()) expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
});

describe.skipIf(!hasNativeWebSocket)("fausse station (station-sim)", () => {
  it("diffuse le scénario, une trame JSON par message, décodée par WebSocketSource", async () => {
    const scenario = getScenario("couloir-porte-detresse")!;
    const opts = { noiseM: 0, rateHz: 2 } as const;
    const broadcast: StationMessage[] = [];
    const ended = vi.fn();
    // speed 20 : les 60 s du scénario passent en 3 s.
    const station = await startFakeStation({
      scenario,
      port: 0,
      host: "127.0.0.1",
      speed: 20,
      waitForClient: true,
      ...opts,
      onBroadcast: (m) => broadcast.push(m),
      onEnd: ended,
    });
    const received: PositionMessage[] = [];
    const src = new WebSocketSource(`ws://127.0.0.1:${station.port}`);
    try {
      src.start((m) => received.push(m));
      await vi.waitFor(() => expect(ended).toHaveBeenCalled(), { timeout: 8000 });
      await vi.waitFor(() => expect(received.length).toBe(broadcast.length), { timeout: 2000 });
      const expected = simulate(scenario, opts).map((e) => e.message);
      expect(broadcast).toEqual(expected);
      expect(received.map(({ receivedAt: _r, ...m }) => m)).toEqual(expected);
      expect(src.invalidCount).toBe(0);
    } finally {
      src.stop();
      await station.close();
    }
  }, 15_000);

  it("envoie une trame de vie `[]` quand aucun pompier n'émet (ADR 0009)", async () => {
    const station = await startFakeStation({
      scenario: getScenario("couloir-porte-detresse")!,
      port: 0,
      host: "127.0.0.1",
      waitForClient: true,
      keepaliveMs: 200,
      // Premier message seulement à t = 0, puis le joueur attend : on coupe juste après.
      speed: 0.01,
    });
    const frames: string[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${station.port}`);
    try {
      ws.onmessage = (e) => frames.push(String(e.data));
      await vi.waitFor(() => expect(frames).toContain("[]"), { timeout: 3000 });
    } finally {
      ws.close();
      await station.close();
    }
  }, 10_000);
});
