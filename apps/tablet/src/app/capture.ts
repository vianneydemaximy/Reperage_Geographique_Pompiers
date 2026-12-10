/**
 * Capture du flux d'une source : chaque donnée reçue alimente le « Test de
 * récupération de données » et, pour la vraie passerelle, l'enregistrement.
 */
import { TRACKING_CONFIG } from "../config/tracking";
import { createDataCheck, feed, type CaptureEntry } from "../domain/dataCheck";
import type { SourceStatus } from "../services/gateway";
import { createRecorder } from "../services/recorder";
import { useTrackingStore } from "../store/trackingStore";

export type Capture = {
  data(chunk: string): void;
  status(s: SourceStatus): void;
  /** La source est retenue : le test s'affiche à partir de maintenant. */
  activate(): void;
  /** Remet le test à zéro ; l'enregistrement continue. */
  resetCheck(): void;
  close(): Promise<void>;
};

export function createCapture(record: boolean): Capture {
  const recorder = record ? createRecorder() : null;
  let check = createDataCheck(Date.now());
  let active = false;
  let lastStatus: SourceStatus | null = null;

  const publish = () => {
    if (active) useTrackingStore.getState().set({ check });
  };
  const push = (entry: CaptureEntry) => {
    recorder?.add(entry);
    check = feed(check, entry, TRACKING_CONFIG);
    publish();
  };

  return {
    data: (chunk) => push({ at: Date.now(), data: chunk }),
    status(s) {
      lastStatus = s;
      push({ at: Date.now(), status: s.kind, message: s.message });
    },
    activate() {
      active = true;
      publish();
    },
    resetCheck() {
      check = createDataCheck(Date.now());
      // Le port reste ouvert : on rappelle son état au nouveau test.
      if (lastStatus)
        check = feed(
          check,
          { at: Date.now(), status: lastStatus.kind, message: lastStatus.message },
          TRACKING_CONFIG,
        );
      publish();
    },
    close: async () => {
      active = false;
      await recorder?.close();
    },
  };
}
