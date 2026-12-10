/**
 * Lecture d'un enregistrement réel de la passerelle (docs/essais-materiel.md) :
 * 30 s sur le port série, une ceinture B1 sans capteur de pied.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDataCheck, feed, report, type CheckConfig } from "../src/domain/dataCheck";
import { parseTelemetryLine, splitLines } from "../src/domain/telemetry";

const capture = readFileSync(new URL("./fixtures/gateway-2026-12-10.log", import.meta.url), "utf8");
const messages = splitLines("", capture)
  .lines.map(parseTelemetryLine)
  .filter((m) => m !== null)
  .filter((m) => m.type === "position");

describe("enregistrement réel de la passerelle", () => {
  it("lit les trames et ignore les messages de démarrage et la ligne coupée", () => {
    expect(messages).toHaveLength(16);
    expect(messages.every((m) => m.id === "B1" && m.state === "NORMAL")).toBe(true);
    expect(messages.every((m) => m.footOk === false && m.steps === 0)).toBe(true);
  });

  it("signale le pied absent, sans erreur de format", () => {
    const cfg: CheckConfig = { staleAfterMs: 8_000, footStrideM: 1.3 };
    // Reçu en un seul bloc : l'enregistrement n'est pas horodaté, la cadence n'est pas testée.
    const check = feed(createDataCheck(0), { at: 0, data: capture }, cfg);
    const status = Object.fromEntries(report(check, 0, cfg).map((s) => [s.id, s.status]));

    expect(status).toMatchObject({ lines: "ok", json: "ok", fields: "ok", values: "ok" });
    expect(status.foot).toBe("fail");
  });
});
