import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import {
  DEFAULT_STATION_URL,
  WebSocketSource,
  type PositionMessage,
  type SourceStatus,
  type StationMessage,
  type WebSocketLike,
} from "../src";

const msg = (patch: Partial<StationMessage> = {}): StationMessage => ({
  deviceId: "1",
  seq: 0,
  x: 0,
  y: 1,
  heading: 0,
  floor: 0,
  status: "normal",
  battery: 99,
  ...patch,
});

/** Fausse WebSocket pilotée par le test (même comportement que celle du navigateur). */
class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  binaryType = "blob";
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onclose: WebSocketLike["onclose"] = null;
  onerror: WebSocketLike["onerror"] = null;
  closed = false;
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.({});
  }
  receive(data: unknown): void {
    this.onmessage?.({ data });
  }
  /** Coupure : le navigateur envoie « error » puis « close ». */
  fail(code = 1006): void {
    this.onerror?.({});
    this.onclose?.({ code });
  }
  static last(): FakeWebSocket {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
  }
}

function setup(
  opts: { reconnectMs?: number; idleTimeoutMs?: number; connectTimeoutMs?: number } = {},
) {
  const messages: PositionMessage[] = [];
  const statuses: SourceStatus[] = [];
  let clock = 1000;
  const src = new WebSocketSource("ws://station.test:8080", {
    WebSocketCtor: FakeWebSocket,
    now: () => clock,
    ...opts,
  });
  return {
    src,
    messages,
    statuses,
    setClock: (v: number) => (clock = v),
    start: () =>
      src.start(
        (m) => messages.push(m),
        (s) => statuses.push(s),
      ),
  };
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WebSocketSource (fausse socket)", () => {
  it("a le type « websocket » et propose l'URL par défaut de la station", () => {
    expect(new WebSocketSource(DEFAULT_STATION_URL).kind).toBe("websocket");
    expect(DEFAULT_STATION_URL).toBe("ws://192.168.4.1:8080");
  });

  it("se connecte, signale l'état et décode un message texte", () => {
    const t = setup();
    t.start();
    const ws = FakeWebSocket.last();
    expect(ws.url).toBe("ws://station.test:8080");
    expect(ws.binaryType).toBe("arraybuffer");
    expect(t.statuses.map((s) => s.state)).toEqual(["connecting"]);
    ws.open();
    expect(t.statuses[1]).toMatchObject({ state: "open", invalidMessages: 0 });
    t.setClock(5000);
    ws.receive(JSON.stringify(msg({ seq: 3, heading: -90 })));
    expect(t.messages).toEqual([{ ...msg({ seq: 3, heading: 270 }), receivedAt: 5000 }]);
  });

  it("décode un lot (tableau JSON) dans l'ordre", () => {
    const t = setup();
    t.start();
    FakeWebSocket.last().open();
    FakeWebSocket.last().receive(JSON.stringify([msg({ deviceId: "1" }), msg({ deviceId: "2" })]));
    expect(t.messages.map((m) => m.deviceId)).toEqual(["1", "2"]);
  });

  it("compte les messages invalides et les signale sans s'interrompre", () => {
    const t = setup();
    t.start();
    const ws = FakeWebSocket.last();
    ws.open();
    ws.receive("pas du json");
    ws.receive(JSON.stringify([msg(), msg({ battery: 300 })]));
    ws.receive(42);
    ws.receive(JSON.stringify(msg({ seq: 9 })));
    expect(t.messages.map((m) => m.seq)).toEqual([0, 9]);
    expect(t.src.invalidCount).toBe(3);
    const last = t.statuses[t.statuses.length - 1]!;
    expect(last).toMatchObject({ state: "open", invalidMessages: 3 });
    expect(last.detail).toMatch(/trame non reconnue/);
    expect(t.statuses.some((s) => /battery/.test(s.detail ?? ""))).toBe(true);
  });

  it("décode les trames binaires (ArrayBuffer, Uint8Array, Blob) en UTF-8, dans l'ordre", async () => {
    vi.useRealTimers();
    const t = setup();
    t.start();
    const ws = FakeWebSocket.last();
    ws.open();
    const bytes = (m: StationMessage) => new TextEncoder().encode(JSON.stringify(m));
    ws.receive(bytes(msg({ seq: 1, deviceId: "é1" })).buffer);
    ws.receive(bytes(msg({ seq: 2 })));
    ws.receive(new Blob([bytes(msg({ seq: 3 }))]));
    ws.receive(JSON.stringify(msg({ seq: 4 }))); // texte après un Blob : doit rester 4e
    await vi.waitFor(() => expect(t.messages).toHaveLength(4));
    expect(t.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(t.messages[0]!.deviceId).toBe("é1");
    t.src.stop();
  });

  it("se reconnecte après une coupure, avec un délai qui double jusqu'à 10 s", () => {
    const t = setup({ reconnectMs: 2000 });
    t.start();
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const count = FakeWebSocket.instances.length;
      FakeWebSocket.last().fail();
      let waited = 0;
      while (FakeWebSocket.instances.length === count) {
        vi.advanceTimersByTime(100);
        waited += 100;
        if (waited > 60_000) throw new Error("pas de reconnexion");
      }
      delays.push(waited);
    }
    expect(delays).toEqual([2000, 4000, 8000, 10000, 10000]);
    expect(t.statuses.filter((s) => s.state === "error")).toHaveLength(5);
    expect(t.statuses.filter((s) => s.state === "closed")[0]!.detail).toMatch(/code 1006/);
  });

  it("liaison muette (station redémarrée, socket à demi ouverte) : reconnexion après 15 s", () => {
    const t = setup({ reconnectMs: 1000 });
    t.start();
    const first = FakeWebSocket.last();
    first.open();
    vi.advanceTimersByTime(10_000);
    first.receive(JSON.stringify(msg({ seq: 1 })));
    // Le message réarme le chien de garde : rien avant 15 s de silence.
    vi.advanceTimersByTime(14_900);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(first.closed).toBe(true);
    expect(t.statuses.at(-1)).toMatchObject({ state: "error" });
    expect(t.statuses.at(-1)!.detail).toMatch(/Aucune donnée.*15 s/);
    vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    // Les événements tardifs de l'ancienne socket sont ignorés.
    first.receive(JSON.stringify(msg({ seq: 2 })));
    expect(t.messages).toHaveLength(1);
  });

  it("connexion qui ne s'établit pas : abandon après 5 s puis nouvel essai", () => {
    const t = setup({ reconnectMs: 2000 });
    t.start();
    vi.advanceTimersByTime(4_900);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(FakeWebSocket.instances[0]!.closed).toBe(true);
    expect(t.statuses.at(-1)!.detail).toMatch(/injoignable/);
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("chien de garde désactivable (0) et arrêté par stop()", () => {
    const t = setup({ idleTimeoutMs: 0, connectTimeoutMs: 0 });
    t.start();
    vi.advanceTimersByTime(60_000);
    FakeWebSocket.last().open();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const u = setup();
    u.start();
    u.src.stop();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("une connexion réussie remet le délai de reconnexion à sa valeur initiale", () => {
    const t = setup({ reconnectMs: 1000 });
    t.start();
    FakeWebSocket.last().fail();
    vi.advanceTimersByTime(1000);
    FakeWebSocket.last().fail();
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    FakeWebSocket.last().open();
    FakeWebSocket.last().fail();
    vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  it("stop() ferme la socket, annule la reconnexion et est idempotent", () => {
    const t = setup();
    t.start();
    const ws = FakeWebSocket.last();
    ws.open();
    ws.fail();
    expect(vi.getTimerCount()).toBe(1);
    t.src.stop();
    t.src.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.statuses.filter((s) => s.detail === "Arrêté")).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("ignore les événements d'une socket fermée par stop()", () => {
    const t = setup();
    t.start();
    const ws = FakeWebSocket.last();
    ws.open();
    t.src.stop();
    expect(ws.closed).toBe(true);
    ws.receive(JSON.stringify(msg()));
    expect(t.messages).toEqual([]);
  });

  it("start() deux fois n'ouvre qu'une connexion ; relance possible après stop()", () => {
    const t = setup();
    t.start();
    t.start();
    expect(FakeWebSocket.instances).toHaveLength(1);
    t.src.stop();
    t.start();
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.last().open();
    FakeWebSocket.last().receive(JSON.stringify(msg()));
    expect(t.messages).toHaveLength(1);
  });

  it("signale une erreur si le constructeur lève (URL invalide) et réessaie", () => {
    let calls = 0;
    class Throwing extends FakeWebSocket {
      constructor(url: string) {
        calls += 1;
        if (calls === 1) throw new SyntaxError("URL invalide");
        super(url);
      }
    }
    const statuses: SourceStatus[] = [];
    const src = new WebSocketSource("pas-une-url", { WebSocketCtor: Throwing });
    src.start(
      () => {},
      (s) => statuses.push(s),
    );
    expect(statuses[1]).toMatchObject({ state: "error" });
    expect(statuses[1]!.detail).toMatch(/URL invalide/);
    vi.advanceTimersByTime(2000);
    expect(calls).toBe(2);
    src.stop();
  });

  it("signale l'absence de WebSocket sans boucler", () => {
    const statuses: SourceStatus[] = [];
    const src = new WebSocketSource("ws://x", {
      WebSocketCtor: undefined as never,
    });
    // Simule un environnement sans WebSocket global.
    (src as unknown as { Ctor: undefined }).Ctor = undefined;
    src.start(
      () => {},
      (s) => statuses.push(s),
    );
    expect(statuses).toEqual([
      expect.objectContaining({ state: "error", detail: expect.stringMatching(/indisponible/) }),
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

const hasNativeWebSocket = typeof globalThis.WebSocket !== "undefined";

describe.skipIf(!hasNativeWebSocket)("WebSocketSource ↔ vrai serveur ws (intégration)", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("reçoit les trames d'un serveur réel et se reconnecte après son redémarrage", async () => {
    let server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((r) => server.once("listening", () => r()));
    const port = (server.address() as { port: number }).port;
    server.on("connection", (socket) => {
      socket.send(JSON.stringify(msg({ seq: 1 })));
      socket.send(JSON.stringify([msg({ seq: 2 }), { invalide: true }]));
    });

    const messages: PositionMessage[] = [];
    const statuses: SourceStatus[] = [];
    const src = new WebSocketSource(`ws://127.0.0.1:${port}`, { reconnectMs: 50 });
    src.start(
      (m) => messages.push(m),
      (s) => statuses.push(s),
    );
    try {
      await vi.waitFor(() => expect(messages.map((m) => m.seq)).toEqual([1, 2]), {
        timeout: 3000,
      });
      expect(src.invalidCount).toBe(1);
      expect(statuses.some((s) => s.state === "open")).toBe(true);

      // Redémarrage de la station sur le même port : la source se reconnecte seule.
      for (const c of server.clients) c.terminate();
      await new Promise<void>((r) => server.close(() => r()));
      await vi.waitFor(() => expect(statuses.some((s) => s.state === "closed")).toBe(true), {
        timeout: 3000,
      });
      server = new WebSocketServer({ port, host: "127.0.0.1" });
      server.on("connection", (socket) => socket.send(JSON.stringify(msg({ seq: 3 }))));
      await vi.waitFor(() => expect(messages.map((m) => m.seq)).toEqual([1, 2, 3]), {
        timeout: 5000,
      });
    } finally {
      src.stop();
      for (const c of server.clients) c.terminate();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
