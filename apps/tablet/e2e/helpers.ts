import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..", "..", "..");
export const plan = (file: string) => join(ROOT, "plans", file);

/** Capture d'écran pour la documentation (docs/demo/<name>.png). */
export async function capture(page: Page, name: string): Promise<void> {
  const dir = join(ROOT, "docs", "demo");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

/**
 * Crée un plan vide, importe une image de plans/, valide le cadrage proposé (étape 2) et
 * attend le premier plan affiché (étape 3, Vérification).
 */
export async function newPlanFromImage(page: Page, name: string, file: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /Nouveau plan/ }).click();
  await page.getByRole("dialog").getByRole("textbox").fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "Valider" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Importer un fichier/ }).click();
  await (await chooser).setFiles(plan(file));
  await page.getByRole("button", { name: /Oui, analyser le plan/ }).click({ timeout: 60_000 });
  await expect(page.getByText(/Premier plan affiché en/)).toBeVisible({ timeout: 60_000 });
}

/** Touche (clic) un point de l'écran exprimé en fraction de la zone du plan. */
export async function tapPlan(page: Page, fx: number, fy: number): Promise<void> {
  const box = (await page.getByRole("img", { name: /Plan du niveau/ }).boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}
