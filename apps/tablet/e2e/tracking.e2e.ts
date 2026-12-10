/**
 * Intégration : plan numérisé en cinq étapes, puis notre suivi (fausses trames de
 * la passerelle) avec bascule entre les trois méthodes de recalage.
 */
import { expect, test } from "@playwright/test";
import { capture, newPlanFromImage, tapPlan } from "./helpers";

test("simulation sur le plan et bascule du recalage", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await newPlanFromImage(page, "Intégration", "plan-evacuation-incendie-2.jpg");
  await page.getByRole("button", { name: /Continuer : repères/ }).click();
  await page.getByRole("button", { name: /Échelle par porte/ }).click();
  await tapPlan(page, 0.45, 0.5);
  await tapPlan(page, 0.48, 0.5);
  await page.getByRole("dialog").getByRole("button", { name: "Valider" }).click();
  await page.getByRole("button", { name: /Désigner l'entrée des secours/ }).click();
  await tapPlan(page, 0.5, 0.8);

  await page.getByRole("button", { name: "Suivi", exact: true }).click();
  await expect(page.getByText(/réglée à la numérisation du plan/)).toBeVisible();
  await page.getByRole("button", { name: /Tester avec de fausses données/ }).click();
  await expect(page.getByText(/trames reçues/)).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(15_000);

  for (const mode of [/Particules/, /Aucun/, /Murs/]) {
    const button = page.getByRole("button", { name: mode });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(2500);
    await capture(page, `suivi-recalage-${mode.source.toLowerCase()}`);
  }
  expect(errors).toEqual([]);
});
