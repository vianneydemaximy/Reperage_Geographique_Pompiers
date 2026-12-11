/**
 * A3 — point et direction d'entrée, puis export JSON d'un plan validé : le fichier doit
 * contenir tout le format d'échange avec l'intégration (cahier des charges §8.2).
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { capture, newPlanFromImage, tapPlan } from "./helpers";

test("entrée + direction orientables, export JSON complet après validation", async ({ page }) => {
  await newPlanFromImage(page, "Bureaux Saint-Loubès", "plan-evacuation-incendie-2.jpg");

  // Étape Vérification : une porte oubliée, ajoutée à la main.
  await page.getByRole("button", { name: /Ajouter un élément oublié/ }).click();
  await page.getByRole("button", { name: "Porte", exact: true }).click();
  await tapPlan(page, 0.3, 0.62);
  await tapPlan(page, 0.33, 0.62);

  // Une issue ajoutée à la main : sur ce plan, le panneau du dessin se confond avec le
  // couloir vert et n'est pas détecté (la liste d'ajout est restée ouverte).
  await page.getByRole("button", { name: "Issue de secours", exact: true }).click();
  await tapPlan(page, 0.44, 0.43);

  // Étape Repères : échelle par porte (2 touchers).
  await page.getByRole("button", { name: /Continuer : repères/ }).click();
  await page.getByRole("button", { name: /Échelle par porte/ }).click();
  await tapPlan(page, 0.45, 0.5);
  await tapPlan(page, 0.48, 0.5);
  await page.getByRole("dialog").getByRole("button", { name: "Valider" }).click();

  // Entrée des secours : flèche proposée vers l'intérieur, puis ajustée de 15°.
  await page.getByRole("button", { name: /Désigner l'entrée des secours/ }).click();
  await tapPlan(page, 0.5, 0.8);
  await expect(page.getByTestId("entrance-marker")).toBeVisible();
  const heading = page.getByTestId("entrance-heading");
  const before = Number((await heading.textContent())!.match(/(\d+)°/)![1]);
  await page.getByRole("button", { name: /15° à droite/ }).click();
  await expect(heading).toContainText(`${(before + 15) % 360}°`);
  await capture(page, "a3-direction-entree");

  // Validation (possible une fois le texte lu) puis export JSON (format natif = contrat d'échange).
  await expect(page.getByText("Lecture du texte en cours…")).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("button", { name: "Continuer", exact: true }).click();
  await page.getByRole("button", { name: /Valider le plan/ }).click();
  await expect(page.getByText(/Version 1 validée/)).toBeVisible();
  await page.getByRole("button", { name: /Plus/ }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Exporter JSON/ }).click();
  const file = await (await download).path();
  const b = JSON.parse(readFileSync(file, "utf8"));

  expect(b.metadata.status).toBe("validated");
  const level = b.levels[0];
  expect(level.label).toEqual(expect.any(String));
  expect(level.source.rectifiedWidth).toBeGreaterThan(100);
  expect(level.source.rectifiedHeight).toBeGreaterThan(100);
  expect(level.scale.method).toBe("doorWidth");
  expect(level.scale.metersPerPixel).toBeGreaterThan(0);
  expect(level.scale.uncertainty).toBeGreaterThanOrEqual(0.1);
  const kinds = level.elements.map((e: { kind: string }) => e.kind);
  expect(kinds).toContain("wall");
  expect(kinds).toContain("door");
  expect(kinds).toContain("emergencyExit");
  expect(b.referenceEntrance.levelId).toBe(level.id);
  expect(b.referenceEntrance.position).toHaveLength(2);
  expect(b.referenceEntrance.heading).toEqual(expect.any(Number));
});
