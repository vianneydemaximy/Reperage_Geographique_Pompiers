/**
 * Chemin « station » de bout en bout : la fausse station (`pnpm station:sim`, serveur `ws`)
 * pousse des messages JSON ; la tablette (WebSocketSource dans Chromium) les affiche.
 * Capture : docs/demo/suivi-station.png.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ROOT, capture } from "./helpers";

const PORT = 18_765;
let station: ChildProcess | null = null;

test.beforeAll(async () => {
  // tsx lancé directement par node : pas de shell, même commande sur tous les systèmes.
  const tsx = join(ROOT, "packages", "tracking", "node_modules", "tsx", "dist", "cli.mjs");
  const args = [tsx, "scripts/station-sim.ts", "--port", String(PORT), "--host", "127.0.0.1"];
  args.push("--scenario", "quatre-pompiers", "--rate", "2", "--wait", "--loop");
  station = spawn(process.execPath, args, {
    cwd: join(ROOT, "packages", "tracking"),
    stdio: "pipe",
  });
  let stderr = "";
  station.stderr!.on("data", (d: Buffer) => (stderr += d.toString()));
  // Attendre que le serveur écoute (il affiche ses adresses).
  await new Promise<void>((resolve, reject) => {
    const fail = (why: string) => {
      clearTimeout(t);
      reject(new Error(`station:sim ${why}\n${stderr}`));
    };
    const t = setTimeout(() => fail("n'a pas démarré en 20 s"), 20_000);
    station!.on("error", (e) => fail(`impossible à lancer : ${e.message}`));
    station!.on("exit", (code) => fail(`terminé (code ${code})`));
    station!.stdout!.on("data", (d: Buffer) => {
      if (d.toString().includes(String(PORT))) {
        clearTimeout(t);
        resolve();
      }
    });
  });
});

test.afterAll(() => {
  station?.kill();
});

test("station simulée : 4 pompiers reçus en WebSocket", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Plan de démonstration/ }).click();
  await page.getByRole("button", { name: "Station", exact: true }).click();
  await page.locator("#station-url").fill(`ws://127.0.0.1:${PORT}`);
  await page.getByRole("button", { name: /Démarrer la réception/ }).click();
  await expect(page.getByTestId("source-status")).toContainText("Connecté", { timeout: 10_000 });
  await expect(page.locator('[data-testid^="device-row-"]')).toHaveCount(4, { timeout: 15_000 });
  await expect(page.getByTestId("station-link-warning")).toHaveCount(0);
  // ENF-3 : fréquence mesurée et affichée entre 1 et 2 Hz pour chacun des 4 pompiers.
  for (const id of ["1", "2", "3", "4"])
    await expect(page.getByTestId(`device-row-${id}`)).toContainText(/(1,\d|2,[0-2]) Hz/, {
      timeout: 10_000,
    });
  await page.waitForTimeout(2_000);
  await capture(page, "suivi-station");
});
