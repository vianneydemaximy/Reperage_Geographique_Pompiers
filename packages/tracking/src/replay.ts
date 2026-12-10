/**
 * Rejeu d'une session enregistrée (PRD B6, RETEX) : les messages reçus sont rejoués avec leurs
 * intervalles d'origine (horodatage tablette `receivedAt`), éventuellement accélérés. Même
 * interface que les autres sources : la vue Suivi ne fait pas la différence.
 */
import type { PositionMessage, StationMessage } from "./message";
import { TimelinePlayer, type TimelineEntry } from "./simulator";
import type { MessageHandler, PositionSource, StatusHandler } from "./source";

/** Chronologie relative (ms depuis le premier message) d'une liste de messages reçus. */
export function timelineFromMessages(messages: readonly PositionMessage[]): TimelineEntry[] {
  if (messages.length === 0) return [];
  const sorted = [...messages].sort((a, b) => a.receivedAt - b.receivedAt);
  const t0 = sorted[0]!.receivedAt;
  return sorted.map(({ receivedAt, ...message }) => ({
    atMs: receivedAt - t0,
    message: message as StationMessage,
  }));
}

export interface ReplaySourceOptions {
  /** Multiplicateur de temps (2 = deux fois plus vite). Défaut 1. */
  speed?: number;
  /** Horloge de la tablette pour le nouveau `receivedAt` (ms). Défaut Date.now. */
  now?: () => number;
  /** Libellé affiché dans l'état de la source. */
  label?: string;
}

export class ReplaySource implements PositionSource {
  readonly kind = "replay";
  readonly timeline: readonly TimelineEntry[];
  private player: TimelinePlayer | null = null;
  private onStatus: StatusHandler | undefined;
  private readonly now: () => number;

  constructor(
    messages: readonly PositionMessage[],
    private readonly opts: ReplaySourceOptions = {},
  ) {
    this.timeline = timelineFromMessages(messages);
    this.now = opts.now ?? (() => Date.now());
  }

  start(onMessage: MessageHandler, onStatus?: StatusHandler): void {
    if (this.player) return;
    this.onStatus = onStatus;
    const label = this.opts.label ?? "session enregistrée";
    const player = new TimelinePlayer(
      this.timeline,
      (m) => onMessage({ ...m, receivedAt: this.now() }),
      () => {
        this.player = null;
        this.onStatus?.({ state: "closed", detail: `Fin du rejeu : ${label}` });
      },
      { speed: this.opts.speed ?? 1 },
    );
    this.player = player;
    onStatus?.({ state: "open", detail: `Rejeu : ${label}` });
    player.start();
  }

  stop(): void {
    if (!this.player) return;
    this.player.stop();
    this.player = null;
    this.onStatus?.({ state: "closed", detail: "Rejeu arrêté" });
  }
}
