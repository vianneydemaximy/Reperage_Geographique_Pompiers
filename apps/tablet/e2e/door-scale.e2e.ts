/**
 * A1 — échelle par porte (EF-P5) sur plans/plan-evacuation-incendie-2.jpg :
 * deux touchers sur les montants, largeur pré-remplie 0,90 m, méthode enregistrée.
 */
import { expect, test } from "@playwright/test";
import { capture, newPlanFromImage, tapPlan } from "./helpers";

test("l'échelle se fixe en deux touchers avec la méthode « porte »", async ({ page }) => {
  await newPlanFromImage(page, "Bureaux Saint-Loubès", "plan-evacuation-incendie-2.jpg");
  await page.getByRole("button", { name: /Continuer : repères/ }).click();
  await expect(page.getByTestId("scale-status")).toContainText("par défaut");

  await page.getByRole("button", { name: /Échelle par porte/ }).click();
  await tapPlan(page, 0.45, 0.5);
  await tapPlan(page, 0.48, 0.5);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveText("Échelle par porte");
  await expect(dialog.getByRole("textbox")).toHaveValue("0,90");
  await dialog.getByRole("button", { name: "Valider" }).click();

  const status = page.getByTestId("scale-status");
  await expect(status).toContainText("estimation (largeur des portes)");
  // ±10 % au moins (ENF-9), plus l'erreur de pointage (±2 px à chaque montant).
  await expect(status).toContainText(/±1\d %/);
  await capture(page, "a1-echelle-porte");
});
