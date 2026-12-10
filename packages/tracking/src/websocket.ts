/**
 * Source de positions WebSocket (PRD §B3, ADR 0009) : la station de réception crée un Wi-Fi
 * local sans Internet et pousse des trames texte JSON (un message ou un tableau de messages).
 * Seule option qui marche aussi sur iPad (Safari n'a ni Web Bluetooth ni Web Serial).
 */
import { parseStationPayload } from "./message";
import type { MessageHandler, PositionSource, SourceStatus, StatusHandler } from "./source";

/** URL proposée par défaut (adresse IP par défaut d'un ESP32 en point d'accès). À valider. */
export const DEFAULT_STATION_URL = "ws://192.168.4.1:8080";

/** Sous-ensemble de l'API WebSocket du navigateur dont on a besoin (facile à simuler). */
export interface WebSocketLike {
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export type WebSocketCtor = new (url: string) => WebSocketLike;

export interface WebSocketSourceOptions {
  /** Constructeur WebSocket. Défaut : globalThis.WebSocket (navigateur, Node ≥ 22). */
  WebSocketCtor?: WebSocketCtor;
  /** Délai avant la première reconnexion (ms), doublé à chaque échec. Défaut 2000. */
  reconnectMs?: number;
  /** Plafond du délai de reconnexion (ms). Défaut 10000. */
  maxReconnectMs?: number;
  /** Horloge de la tablette pour `receivedAt` (ms). Défaut Date.now. */
  now?: () => number;
  /**
   * Délai max (ms) pour établir la connexion avant de réessayer. Défaut 5000 ; 0 = aucun.
   */
  connectTimeoutMs?: number;
  /**
   * Silence max (ms) d'une liaison ouverte avant de la considérer morte et de se reconnecter :
   * une station redémarrée ou un Wi-Fi décroché laisse la socket « ouverte » côté tablette
   * (la tablette n'émet rien, aucune erreur ne remonte). Défaut 15000 ; 0 = aucun.
   */
  idleTimeoutMs?: number;
}

function decodeFrame(data: unknown): string | Promise<string> | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder("utf-8").decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder("utf-8").decode(data);
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.text();
  return null;
}

export class WebSocketSource implements PositionSource {
  readonly kind = "websocket";
  private readonly Ctor: WebSocketCtor | undefined;
  private readonly reconnectMs: number;
  private readonly maxReconnectMs: number;
  private readonly now: () => number;

  private started = false;
  /** Incrémenté à chaque connexion et à stop() : les événements d'anciennes sockets sont ignorés. */
  private generation = 0;
  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private readonly connectTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private attempt = 0;
  private invalidMessages = 0;
  private pending: Promise<void> | null = null;
  private onMessage: MessageHandler = () => {};
  private onStatus: StatusHandler | undefined;

  constructor(
    readonly url: string,
    opts: WebSocketSourceOptions = {},
  ) {
    this.Ctor =
      opts.WebSocketCtor ??
      ((globalThis as { WebSocket?: unknown }).WebSocket as WebSocketCtor | undefined);
    this.reconnectMs = opts.reconnectMs ?? 2000;
    this.maxReconnectMs = Math.max(opts.maxReconnectMs ?? 10000, this.reconnectMs);
    this.now = opts.now ?? (() => Date.now());
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 5000;
    this.idleTimeoutMs = opts.idleTimeoutMs ?? 15000;
  }

  /** Nombre de messages rejetés depuis le dernier start(). */
  get invalidCount(): number {
    return this.invalidMessages;
  }

  start(onMessage: MessageHandler, onStatus?: StatusHandler): void {
    if (this.started) return;
    this.started = true;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.invalidMessages = 0;
    this.attempt = 0;
    this.connect();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.generation += 1;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearWatchdog();
    this.pending = null;
    this.dropSocket();
    this.emit({ state: "closed", detail: "Arrêté" });
  }

  private emit(status: SourceStatus): void {
    this.onStatus?.({ ...status, invalidMessages: this.invalidMessages });
  }

  private dropSocket(): void {
    const ws = this.socket;
    this.socket = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close();
    } catch {
      // Socket déjà fermée ou jamais ouverte : rien à faire.
    }
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  /** (Ré)arme le chien de garde : à échéance, la socket est abandonnée et on se reconnecte. */
  private armWatchdog(gen: number, ms: number, detail: string): void {
    this.clearWatchdog();
    if (ms <= 0) return;
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (gen !== this.generation || !this.started) return;
      this.dropSocket();
      this.emit({ state: "error", detail });
      this.scheduleReconnect();
    }, ms);
  }

  private connect(): void {
    if (!this.started) return;
    if (!this.Ctor) {
      this.emit({ state: "error", detail: "WebSocket indisponible dans cet environnement" });
      return;
    }
    const gen = ++this.generation;
    this.emit({ state: "connecting", detail: this.url });
    let ws: WebSocketLike;
    try {
      ws = new this.Ctor(this.url);
    } catch (e) {
      this.emit({
        state: "error",
        detail: `Connexion impossible à ${this.url} : ${e instanceof Error ? e.message : String(e)}`,
      });
      this.scheduleReconnect();
      return;
    }
    this.socket = ws;
    this.armWatchdog(
      gen,
      this.connectTimeoutMs,
      `Station injoignable (${this.url}) : délai de connexion dépassé`,
    );
    try {
      ws.binaryType = "arraybuffer";
    } catch {
      // Certaines implémentations n'exposent pas binaryType : Blob et Buffer restent gérés.
    }
    ws.onopen = () => {
      if (gen !== this.generation) return;
      this.attempt = 0;
      this.armWatchdog(gen, this.idleTimeoutMs, this.idleDetail());
      this.emit({ state: "open", detail: this.url });
    };
    ws.onmessage = (ev) => {
      if (gen !== this.generation) return;
      this.armWatchdog(gen, this.idleTimeoutMs, this.idleDetail());
      this.handleFrame(ev.data, gen);
    };
    ws.onerror = () => {
      if (gen !== this.generation) return;
      this.emit({ state: "error", detail: `Erreur de liaison avec ${this.url}` });
    };
    ws.onclose = (ev) => {
      if (gen !== this.generation) return;
      this.clearWatchdog();
      this.socket = null;
      const code = ev?.code !== undefined ? ` (code ${ev.code})` : "";
      this.emit({ state: "closed", detail: `Liaison fermée${code}` });
      this.scheduleReconnect();
    };
  }

  private idleDetail(): string {
    return `Aucune donnée de la station depuis ${Math.round(this.idleTimeoutMs / 1000)} s : reconnexion`;
  }

  private scheduleReconnect(): void {
    if (!this.started || this.reconnectTimer !== null) return;
    const delay = Math.min(this.reconnectMs * 2 ** this.attempt, this.maxReconnectMs);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private handleFrame(data: unknown, gen: number): void {
    const decoded = decodeFrame(data);
    if (decoded === null) {
      this.reject(["trame non reconnue (ni texte ni binaire)"]);
      return;
    }
    if (typeof decoded === "string" && this.pending === null) {
      this.handleText(decoded);
      return;
    }
    // Trame binaire asynchrone (Blob) : on chaîne pour conserver l'ordre d'arrivée.
    const chain: Promise<void> = (this.pending ?? Promise.resolve())
      .then(() => decoded)
      .then(
        (text) => {
          if (gen === this.generation) this.handleText(text);
        },
        () => {
          if (gen === this.generation) this.reject(["trame binaire illisible"]);
        },
      )
      .finally(() => {
        if (this.pending === chain) this.pending = null;
      });
    this.pending = chain;
  }

  private handleText(text: string): void {
    const { messages, errors } = parseStationPayload(text, this.now());
    if (errors.length > 0) this.reject(errors);
    for (const m of messages) this.onMessage(m);
  }

  private reject(errors: string[]): void {
    this.invalidMessages += errors.length;
    this.emit({ state: "open", detail: errors[errors.length - 1] });
  }
}
