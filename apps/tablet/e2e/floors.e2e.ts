/** Deux étages sur un même plan, puis un binôme déplacé d'un étage à l'autre pendant le suivi. */
import { expect, test } from "@playwright/test";
import { capture, newPlanFromImage, plan, tapPlan } from "./helpers";

test("ajouter un étage et y faire monter un binôme", async ({ page }) => {
  await newPlanFromImage(page, "Bureaux Saint-Loubès", "plan-evacuation-incendie-2.jpg");
  const floors = page.getByRole("navigation", { name: "Étages" });

  await floors.getByRole("button", { name: "Étage", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "R+1" }).click();
  await page
    .locator('input[type="file"]:not([capture])')
    .setInputFiles(plan("plan_de_secours_1.jpg"));
  await expect(floors.getByRole("button", { name: "R+1" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("img", { name: /Plan du niveau/ })).toBeVisible({ timeout: 60_000 });

  await floors.getByRole("button", { name: "RDC" }).click();
  await page.getByRole("button", { name: "Suivi" }).click();
  await tapPlan(page, 0.5, 0.7);
  await page.getByRole("button", { name: /fausses données/ }).click();

  const choice = page.getByRole("group", { name: "Étage du binôme B1" });
  await choice.getByRole("button", { name: "R+1" }).click();
  await expect(choice.getByRole("button", { name: "R+1" })).toHaveAttribute("aria-pressed", "true");
  await expect(floors.getByRole("button", { name: /R\+1/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(floors.getByRole("button", { name: /R\+1/ })).toContainText("1");
  await expect(page.getByText("Étage changé par le chef : R+1")).toBeVisible();
  await capture(page, "etages-suivi");
});
