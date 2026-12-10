/**
 * Journal du suivi (PRD B6, Could) : une session simulée est enregistrée, se rejoue sur le plan
 * et s'exporte en JSON RETEX. Capture : docs/demo/suivi-journal-retex.png.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { capture } from "./helpers";

test("session simulée enregistrée, exportée en RETEX puis rejouée", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Plan de démonstration/ }).click();
  const select = page.locator("#scenario");
  await select.selectOption("couloir-porte-detresse");
  await page.getByRole("button", { name: "2 Hz", exact: true }).click();
  await page.getByRole("button", { name: "Vitesse × 4" }).click();
  await page.getByRole("button", { name: /Démarrer la simulation/ }).click();
  const banner = page.getByTestId("alert-1");
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await banner.getByRole("button", { name: "Acquitter" }).click();
  // Fin du scénario (60 s à × 4) : la session est close dans le journal.
  await expect(page.getByRole("button", { name: /Démarrer la simulation/ })).toBeVisible({
    timeout: 20_000,
  });
  const session = page.getByTestId("journal-session").first();
  await expect(session).toContainText(/Simulateur · \d+ s · \d+ msg/);

  // Export RETEX : fichier JSON avec l'alerte, sa pièce et le délai d'acquittement.
  const download = page.waitForEvent("download");
  await session.getByRole("button", { name: /Exporter/ }).click();
  const file = await (await download).path();
  const retex = JSON.parse(readFileSync(file!, "utf8"));
  expect(retex.format).toBe("reperage-retex");
  expect(retex.alerts).toHaveLength(1);
  expect(retex.alerts[0]).toMatchObject({ deviceId: "1", kind: "distress", room: "Open space" });
  expect(retex.alerts[0].acknowledgedAfterS).toBeGreaterThan(0);
  expect(retex.messages.length).toBeGreaterThan(50);
  console.log(
    `RETEX : ${retex.messages.length} messages, alerte acquittée après ${retex.alerts[0].acknowledgedAfterS} s`,
  );

  // Rejeu (× 4) : la pastille repart de l'entrée et la détresse se redéclenche.
  await session.getByRole("button", { name: /Rejouer/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Effacer et démarrer/ })
    .click();
  await expect(page.getByTestId("source-status")).toContainText("Rejeu");
  await expect(page.getByTestId("device-1")).toBeVisible();
  await expect(page.getByTestId("alert-1")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("alert-1").getByRole("button", { name: "Acquitter" }).click();
  await capture(page, "suivi-journal-retex");
});
