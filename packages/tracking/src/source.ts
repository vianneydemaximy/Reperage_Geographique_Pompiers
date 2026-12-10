/**
 * Abstraction du transport station → tablette (PRD §B3, ADR 0009). L'application ne connaît
 * que cette interface : simulateur, WebSocket (Wi-Fi local de la station), plus tard Web Serial
 * si une tablette Chrome/Android est retenue.
 */
import type { PositionMessage } from "./message";

export type SourceState = "idle" | "connecting" | "open" | "closed" | "error";

export interface SourceStatus {
  state: SourceState;
  /** Précision lisible (français) : raison d'une erreur, fin de scénario… */
  detail?: string;
  /** Nombre cumulé de messages rejetés par la validation depuis start(). */
  invalidMessages?: number;
}

export type MessageHandler = (message: PositionMessage) => void;
export type StatusHandler = (status: SourceStatus) => void;

export interface PositionSource {
  /** Type de source, pour l'affichage et les journaux : "simulated", "websocket"… */
  readonly kind: string;
  /**
   * Démarre la réception. Un second appel sans stop() préalable est ignoré (pas de double
   * émission).
   */
  start(onMessage: MessageHandler, onStatus?: StatusHandler): void;
  /** Arrête la réception et libère les ressources. Idempotent. */
  stop(): void;
}
