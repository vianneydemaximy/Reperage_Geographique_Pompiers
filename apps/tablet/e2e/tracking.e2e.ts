/**
 * Mode Suivi avec le simulateur (PRD lot B, critère de fin) sur le plan de démonstration :
 * 4 pastilles à 1–2 Hz, bonne pièce sur « couloir + porte », détresse affichée en < 1 s avec
 * sa position, perte de liaison signalée. Captures dans docs/demo/suivi-*.png.
 */
import { expect, test, type Page } from "@playwright/test";
import { capture, tapPlan } from "./helpers";

async function openDemo(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /Plan de démonstration/ }).click();
  await expect(page.locator(".mode-badge")).toHaveText(/Suivi/i);
}

async function startScenario(page: Page, name: RegExp, hz: 1 | 2, speed: 1 | 2 | 4) {
  const select = page.locator("#scenario");
  const value = await select
    .locator("option")
    .filter({ hasText: name })
    .first()
    .getAttribute("value");
  await select.selectOption(value!);
  await page.getByRole("button", { name: `${hz} Hz`, exact: true }).click();
  await page.getByRole("button", { name: `Vitesse × ${speed}` }).click();
  await page.getByRole("button", { name: /Démarrer la simulation/ }).click();
}

const badgePos = (page: Page, id: string) =>
  page.getByTestId(`device-${id}`).getAttribute("transform");

test("quatre pompiers : 4 pastilles qui bougent à 2 Hz", async ({ page }) => {
  await openDemo(page);
  await startScenario(page, /Quatre pompiers/, 2, 1);
  // Les pompiers 3 et 4 démarrent à 4 s et 5,5 s.
  await expect(page.locator('[data-testid^="device-row-"]')).toHaveCount(4, { timeout: 12_000 });
  const ids = ["1", "2", "3", "4"];
  const before = await Promise.all(ids.map((id) => badgePos(page, id)));
  await page.waitForTimeout(1_500);
  const after = await Promise.all(ids.map((id) => badgePos(page, id)));
  ids.forEach((id, i) => expect(after[i], `pompier ${id}`).not.toBe(before[i]));
  await page.waitForTimeout(3_000);
  // Fréquence mesurée par la tablette, affichée dans la liste (≈ 2 Hz, 5 % de pertes simulées).
  await expect(page.getByTestId("device-row-1")).toContainText(/[12],\d Hz/);
  await capture(page, "suivi-4-pompiers");
});

test("scénario calculé sur le plan : les binômes partent de l'entrée et avancent", async ({
  page,
}) => {
  await openDemo(page);
  // Scénario par défaut : parcours calculés sur les murs et portes du plan affiché.
  await expect(page.locator("#scenario")).toHaveValue("plan-fouille");
  await startScenario(page, /Fouille de pièces/, 2, 4);
  await expect(page.getByTestId("device-row-1")).toBeVisible({ timeout: 5_000 });
  const before = await badgePos(page, "1");
  await page.waitForTimeout(2_000);
  expect(await badgePos(page, "1")).not.toBe(before);
  await page.waitForTimeout(4_000);
  await capture(page, "suivi-parcours-calcules");
});

test("recalage sur les murs : actif par défaut, trace brute affichable pour comparer", async ({
  page,
}) => {
  await openDemo(page);
  await expect(page.getByTestId("map-matching")).toBeChecked();
  await startScenario(page, /Fouille de pièces/, 2, 4);
  await expect(page.getByTestId("device-row-1")).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId("raw-trail-1")).toHaveCount(0);
  await page.getByTestId("show-raw-trail").check();
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId("raw-trail-1")).toHaveCount(1);
  // Recalage coupé : plus de trace brute séparée (la trace affichée est la brute).
  await page.getByTestId("map-matching").uncheck();
  await expect(page.getByTestId("raw-trail-1")).toHaveCount(0);
});

test("couloir + porte + détresse : bonne pièce, bandeau en < 1 s, acquittement", async ({
  page,
}) => {
  await openDemo(page);
  // Horodatage d'apparition du bandeau, mesuré dans la page (sans l'aller-retour Playwright).
  await page.evaluate(() => {
    const w = window as unknown as { alertShownAt?: number };
    new MutationObserver(() => {
      if (!w.alertShownAt && document.querySelector('[data-testid="alert-1"]'))
        w.alertShownAt = Date.now();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await startScenario(page, /Couloir, porte, détresse/, 2, 2);
  await expect(page.getByTestId("device-room-1")).toHaveText("Couloir", { timeout: 10_000 });
  await expect(page.getByTestId("device-room-1")).toHaveText("Open space", { timeout: 20_000 });
  const banner = page.getByTestId("alert-1");
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(banner).toContainText("DÉTRESSE");
  await expect(banner).toContainText("Open space");
  const since = Number(await banner.getAttribute("data-since"));
  const shownAt = await page.evaluate(
    () => (window as unknown as { alertShownAt: number }).alertShownAt,
  );
  const latencyMs = shownAt - since;
  console.log(`Latence réception → bandeau : ${latencyMs} ms`);
  expect(latencyMs).toBeLessThan(1_000);
  await expect(page.getByTestId("device-1")).toHaveClass(/blink/);
  await capture(page, "suivi-detresse");
  await banner.getByRole("button", { name: "Acquitter" }).click();
  await expect(banner).toHaveCount(0);
});

test("perte de liaison : pastille grisée et « liaison perdue »", async ({ page }) => {
  await openDemo(page);
  await startScenario(page, /[Pp]erte de liaison/, 1, 4);
  // Silence du pompier 2 à 25 s de scénario (6,25 s à × 4), perte déclarée 5 s plus tard.
  await expect(page.getByTestId("device-2")).toHaveAttribute("data-lost", "true", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("device-row-2")).toContainText("liaison perdue");
  await expect(page.getByTestId("device-1")).toHaveAttribute("data-lost", "false");
  await capture(page, "suivi-perte-liaison");
});

test("parcours tracé au doigt : le simulateur le rejoue", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: /Tracer des parcours/ }).click();
  for (const [fx, fy] of [
    [0.5, 0.55],
    [0.5, 0.35],
    [0.3, 0.35],
  ] as const)
    await tapPlan(page, fx, fy);
  await expect(page.getByTestId("drawn-paths").locator("circle")).toHaveCount(3);
  await page.getByRole("button", { name: /Terminer le tracé/ }).click();
  await page.getByRole("button", { name: "Vitesse × 4" }).click();
  await page.getByRole("button", { name: /Démarrer la simulation/ }).click();
  await expect(page.getByTestId("device-row-1")).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(3_000);
  await capture(page, "suivi-parcours-trace");
});

test("station injoignable : avertissement, la réception reste active", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Station", exact: true }).click();
  // Port fermé : la connexion échoue, la source se reconnecte d'elle-même.
  await page.locator("#station-url").fill("ws://127.0.0.1:9");
  await page.getByRole("button", { name: /Démarrer la réception/ }).click();
  await expect(page.getByTestId("station-link-warning")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /Arrêter/ })).toBeVisible();
  await capture(page, "suivi-station-injoignable");
  // Arrêter demande confirmation (ENF-4).
  await page.getByRole("button", { name: /Arrêter/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Arrêter la réception ?");
  await page.getByRole("dialog").getByRole("button", { name: "Arrêter" }).click();
  await expect(page.getByRole("button", { name: /Démarrer la réception/ })).toBeVisible();
});
