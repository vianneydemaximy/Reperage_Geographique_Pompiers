/**
 * Adresse → fiche bâtiment → enregistrement sans plan → consultation hors ligne
 * (ADR 0028). Les services publics sont simulés : le test ne dépend pas d'internet.
 */
import { expect, test } from "@playwright/test";

const LON = 4.835757;
const LAT = 45.767808;
const ring = [
  [LON - 0.0001, LAT - 0.0001],
  [LON + 0.0001, LAT - 0.0001],
  [LON + 0.0001, LAT + 0.0001],
  [LON - 0.0001, LAT + 0.0001],
];
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("une adresse s'enregistre sans plan et reste consultable hors ligne", async ({
  page,
  context,
}) => {
  await page.route("https://data.geopf.fr/**", (route) => {
    const url = route.request().url();
    if (url.includes("/geocodage/"))
      return route.fulfill({
        json: {
          features: [
            {
              properties: { id: "69381_1810_00001", label: "1 Place de la Comédie 69001 Lyon" },
              geometry: { coordinates: [LON, LAT] },
            },
          ],
        },
      });
    if (url.includes("/wfs/"))
      return route.fulfill({
        json: {
          features: [
            {
              properties: { cleabs: "B1", hauteur: 25.6, usage_1: "Commercial et services" },
              geometry: { type: "Polygon", coordinates: [ring] },
            },
          ],
        },
      });
    return route.fulfill({ body: PIXEL, contentType: "image/png" });
  });
  await page.route("https://api.bdnb.io/**", (route) =>
    route.fulfill({ json: [{ nb_niveau: 6, annee_construction: 1860 }] }),
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  await page.getByRole("button", { name: /Oui, rechercher/ }).click();
  await page.getByLabel("Adresse de l'intervention").fill("1 place de la comédie lyon");
  await page.getByRole("button", { name: "1 Place de la Comédie 69001 Lyon" }).click();

  await expect(page.getByText("Année de construction")).toBeVisible();
  await page.getByRole("button", { name: "Corriger : Niveaux" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Valider" }).click();
  await expect(page.getByText("Saisie manuelle")).toBeVisible();
  await page.getByLabel(/Notes/).fill("Accès par la cour");
  await page.getByRole("button", { name: "Enregistrer sans plan" }).click();

  await expect(page.getByText("sans plan, brouillon")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Suivre/ })).toHaveCount(0);

  await context.unroute("https://data.geopf.fr/**");
  await page.unrouteAll();
  await context.setOffline(true);
  await page.getByRole("button", { name: "Ouvrir", exact: true }).click();
  await page.getByRole("button", { name: "Lieu" }).click();
  await expect(page.getByLabel(/Notes/)).toHaveValue("Accès par la cour");
  await expect(page.locator(".site-map img.leaflet-image-layer")).toBeVisible();
  await page.getByRole("button", { name: "Retour" }).click();
  await expect(page.getByRole("heading", { name: /Photographiez/ })).toBeVisible();
});
