/**
 * Garantie sur laquelle s'appuie le plan de démo du mode Suivi : chaque scénario finit dans la
 * pièce prévue, et aucun trajet ne traverse un mur (on ne change de pièce que par une porte).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEMO_LAYOUT,
  SCENARIOS,
  ScenarioSchema,
  demoRoomAt,
  demoToPlan,
  getScenario,
  simulate,
  type Scenario,
  type ScenarioDevice,
} from "../src";

const SCENARIO_DIR = join(import.meta.dirname, "..", "scenarios");
const DOOR_TOLERANCE_M = 0.6;

/** Pièce d'arrivée attendue, par scénario et par boîtier. */
const EXPECTED_FINAL_ROOM: Record<string, Record<string, string>> = {
  "couloir-porte-detresse": { "1": "Open space" },
  "quatre-pompiers": {
    "1": "Bureau direction",
    "2": "Bureau direction",
    "3": "Cuisine",
    "4": "Cuisine",
  },
  "perte-liaison": { "1": "Open space", "2": "Local serveur" },
  "homme-a-terre": { "1": "Cuisine" },
};

function insideUnion(px: number, py: number): boolean {
  return DEMO_LAYOUT.rooms.some(
    ({ rect: [x0, y0, x1, y1] }) => px >= x0 && px <= x1 && py >= y0 && py <= y1,
  );
}

function nearDoor(px: number, py: number): boolean {
  return DEMO_LAYOUT.doors.some(
    (d) => Math.hypot(px - d.center[0], py - d.center[1]) <= DOOR_TOLERANCE_M,
  );
}

/**
 * Parcourt chaque segment par pas de 1 cm : tout point doit être dans l'union des pièces ; un
 * point sur une cloison (dans aucune pièce au sens strict) ou un changement de pièce entre
 * deux pas doit être à moins de 0,6 m du centre d'une porte.
 */
function wallViolations(device: ScenarioDevice): string[] {
  const out: string[] = [];
  const pts = device.path.map((p) => demoToPlan(p[0], p[1]));
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.01));
    let prevRoom: string | null | undefined;
    let prev: [number, number] | undefined;
    for (let k = 0; k <= steps; k++) {
      const px = ax + ((bx - ax) * k) / steps;
      const py = ay + ((by - ay) * k) / steps;
      const where = `segment ${i - 1}→${i} au point plan (${px.toFixed(2)}, ${py.toFixed(2)})`;
      if (!insideUnion(px, py)) {
        out.push(`${where} : hors du bâtiment`);
        break;
      }
      const room = demoRoomAt(px, py);
      if (room === null && !nearDoor(px, py)) {
        out.push(`${where} : sur une cloison, loin de toute porte`);
        break;
      }
      if (
        prev &&
        room !== null &&
        prevRoom !== null &&
        prevRoom !== undefined &&
        room !== prevRoom
      ) {
        const mx = (px + prev[0]) / 2;
        const my = (py + prev[1]) / 2;
        if (!nearDoor(mx, my)) {
          out.push(`${where} : passe de ${prevRoom} à ${room} à travers un mur`);
          break;
        }
      }
      prevRoom = room;
      prev = [px, py];
    }
  }
  return out;
}

/** Instant (s) où le pompier atteint la fin de son trajet, pauses comprises. */
function arrivalS(device: ScenarioDevice): number {
  let length = 0;
  for (let i = 1; i < device.path.length; i++) {
    const a = device.path[i - 1]!;
    const b = device.path[i]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const paused = device.pauses.reduce((s, p) => s + p.durationS, 0);
  return device.startS + length / device.speedMps + paused;
}

function statusChangeS(device: ScenarioDevice, status: string): number {
  const e = device.events.find((ev) => ev.status === status);
  if (!e) throw new Error(`pas d'événement ${status}`);
  return e.atS;
}

describe("fichiers de scénarios", () => {
  const files = readdirSync(SCENARIO_DIR).filter((f) => f.endsWith(".json"));

  it("chaque fichier JSON est valide, porte son id comme nom et est exporté", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const raw: unknown = JSON.parse(readFileSync(join(SCENARIO_DIR, file), "utf8"));
      const parsed = ScenarioSchema.safeParse(raw);
      expect(parsed.success, `${file} : ${parsed.error?.message}`).toBe(true);
      expect(`${parsed.data!.id}.json`).toBe(file);
      expect(getScenario(parsed.data!.id)).toEqual(parsed.data);
    }
    expect(SCENARIOS).toHaveLength(files.length);
  });

  it("fournit les scénarios exigés par le PRD", () => {
    expect(SCENARIOS.map((s) => s.id).sort()).toEqual(
      ["couloir-porte-detresse", "homme-a-terre", "perte-liaison", "quatre-pompiers"].sort(),
    );
    expect(Object.keys(EXPECTED_FINAL_ROOM).sort()).toEqual(SCENARIOS.map((s) => s.id).sort());
  });

  it("chaque scénario a 1 à 4 pompiers (PRD : 1 à 4) et un nom français non vide", () => {
    for (const s of SCENARIOS) {
      expect(s.devices.length).toBeGreaterThanOrEqual(1);
      expect(s.devices.length).toBeLessThanOrEqual(4);
      expect(s.name.length).toBeGreaterThan(0);
      expect(s.description.length).toBeGreaterThan(20);
    }
  });
});

describe("plan de démo", () => {
  it("repère pompier → plan : avancer remonte le plan, la droite du pompier est +x", () => {
    expect(demoToPlan(0, 0)).toEqual([12, 16]);
    expect(demoToPlan(0, 10)).toEqual([12, 6]);
    expect(demoToPlan(2, 0)).toEqual([14, 16]);
  });

  it("les pièces pavent le bâtiment 24 × 14 m sans recouvrement", () => {
    const area = DEMO_LAYOUT.rooms.reduce(
      (s, { rect: [x0, y0, x1, y1] }) => s + (x1 - x0) * (y1 - y0),
      0,
    );
    const [ox0, oy0, ox1, oy1] = DEMO_LAYOUT.outline;
    expect(area).toBeCloseTo((ox1 - ox0) * (oy1 - oy0), 9);
    for (let px = 0.25; px < 24; px += 0.5) {
      for (let py = 2.25; py < 16; py += 0.5) {
        const n = DEMO_LAYOUT.rooms.filter(
          ({ rect: [x0, y0, x1, y1] }) => px > x0 && px < x1 && py > y0 && py < y1,
        ).length;
        expect(n).toBe(1);
      }
    }
  });

  it("chaque porte est sur la frontière de deux pièces (ou du bâtiment pour l'entrée)", () => {
    for (const d of DEMO_LAYOUT.doors) {
      const [cx, cy] = d.center;
      const eps = 0.05;
      const sides =
        d.wall === "vertical"
          ? [demoRoomAt(cx - eps, cy), demoRoomAt(cx + eps, cy)]
          : [demoRoomAt(cx, cy - eps), demoRoomAt(cx, cy + eps)];
      if (d.name === "Entrée") {
        expect(sides).toEqual(["Couloir", null]);
        expect(d.center).toEqual(DEMO_LAYOUT.entrance);
      } else {
        expect(sides).toContain("Couloir");
        expect(sides).toContain(d.name);
      }
    }
  });
});

describe("détecteur de traversée de mur (contrôle du test lui-même)", () => {
  const device = (path: Array<[number, number]>): ScenarioDevice =>
    ScenarioSchema.parse({
      id: "x",
      name: "x",
      description: "",
      durationS: 10,
      devices: [{ deviceId: "1", path }],
    }).devices[0]!;

  it("signale un passage du couloir au bureau à travers la cloison", () => {
    // Plan (12, 6) → (9, 6) : traverse x = 10,5 à y = 6, à 1 m de la porte (10,5 ; 5).
    expect(
      wallViolations(
        device([
          [0, 0],
          [0, 10],
          [-3, 10],
        ]),
      ).join(),
    ).toMatch(/cloison, loin de toute porte|à travers un mur/);
    // Saut d'une pièce à l'autre entre deux pas (pas d'échantillon pile sur la cloison).
    expect(
      wallViolations(
        device([
          [0, 0],
          [0, 10.003],
          [-3.004, 10.003],
        ]),
      ),
    ).toEqual([expect.stringMatching(/de Couloir à Bureau direction à travers un mur/)]);
  });

  it("signale une sortie du bâtiment et une marche le long d'une cloison", () => {
    expect(
      wallViolations(
        device([
          [0, 0],
          [0, -1],
        ]),
      ).join(),
    ).toMatch(/hors du bâtiment/);
    expect(
      wallViolations(
        device([
          [0, 0],
          [0, 3],
          [-1.5, 3],
          [-1.5, 6],
        ]),
      ).join(),
    ).toMatch(/cloison/);
  });

  it("accepte un passage par une porte décalé de moins de 0,6 m", () => {
    expect(
      wallViolations(
        device([
          [0, 0],
          [0, 11.4],
          [-3, 11.4],
        ]),
      ),
    ).toEqual([]);
  });
});

describe.each(SCENARIOS.map((s) => [s.id, s] as [string, Scenario]))("scénario %s", (id, s) => {
  it("chaque pompier finit dans la pièce prévue (bruit nul)", () => {
    const t = simulate(s, { noiseM: 0, packetLoss: 0 });
    for (const device of s.devices) {
      const mine = t.filter((e) => e.message.deviceId === device.deviceId);
      expect(mine.length, `${id}/${device.deviceId} n'émet rien`).toBeGreaterThan(0);
      const last = mine[mine.length - 1]!.message;
      const [px, py] = demoToPlan(last.x, last.y);
      expect(demoRoomAt(px, py), `${id}/${device.deviceId} en (${px}, ${py})`).toBe(
        EXPECTED_FINAL_ROOM[id]![device.deviceId],
      );
      expect(last.floor).toBe(0);
    }
  });

  it("aucun trajet ne traverse un mur : changement de pièce seulement par une porte", () => {
    for (const device of s.devices) {
      expect(wallViolations(device), `${id}/${device.deviceId}`).toEqual([]);
    }
  });

  it("le dernier point de chaque trajet est atteint avant la fin du scénario", () => {
    for (const device of s.devices) {
      expect(arrivalS(device)).toBeLessThan(s.durationS);
    }
  });

  it("les vitesses restent dans la plage d'un pompier sous ARI (0,5–1 m/s)", () => {
    for (const device of s.devices) {
      expect(device.speedMps).toBeGreaterThanOrEqual(0.5);
      expect(device.speedMps).toBeLessThanOrEqual(1);
    }
  });
});

describe("contenu attendu des scénarios", () => {
  it("couloir-porte-detresse : détresse environ 5 s après l'arrêt dans l'open space", () => {
    const s = getScenario("couloir-porte-detresse")!;
    const d = s.devices[0]!;
    const delay = statusChangeS(d, "distress") - arrivalS(d);
    expect(delay).toBeGreaterThanOrEqual(4);
    expect(delay).toBeLessThanOrEqual(6);
    // La pastille passe bien par la porte de l'open space.
    const t = simulate(s, { noiseM: 0 });
    const rooms = new Set(
      t.map((e) => demoRoomAt(...demoToPlan(e.message.x, e.message.y))).filter(Boolean),
    );
    expect([...rooms]).toEqual(["Couloir", "Open space"]);
    expect(t[t.length - 1]!.message.status).toBe("distress");
  });

  it("quatre-pompiers : deux binômes, l'équipier suit à ~1,5 s, ~5 % de pertes conseillées", () => {
    const s = getScenario("quatre-pompiers")!;
    expect(s.devices.map((d) => d.deviceId)).toEqual(["1", "2", "3", "4"]);
    expect(s.devices[1]!.startS - s.devices[0]!.startS).toBeCloseTo(1.5, 9);
    expect(s.devices[3]!.startS - s.devices[2]!.startS).toBeCloseTo(1.5, 9);
    expect(s.defaults?.packetLoss).toBeCloseTo(0.05, 9);
    // Binôme B passe par la salle de réunion avant la cuisine.
    const t = simulate(s, { noiseM: 0, packetLoss: 0 });
    for (const id of ["3", "4"]) {
      const rooms = t
        .filter((e) => e.message.deviceId === id)
        .map((e) => demoRoomAt(...demoToPlan(e.message.x, e.message.y)));
      expect(rooms).toContain("Salle de réunion");
      expect(rooms.lastIndexOf("Salle de réunion")).toBeLessThan(rooms.indexOf("Cuisine"));
    }
    // L'équipier reste proche de son chef dans le couloir (décalage latéral ~0,5 m).
    const pos = (id: string, atMs: number) =>
      t.find((e) => e.message.deviceId === id && e.atMs === atMs)!.message;
    const a = pos("1", 6000);
    const b = pos("2", 7500);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.8);
  });

  it("perte-liaison : le 2 se tait définitivement à 25 s dans le local serveur, le 1 continue", () => {
    const s = getScenario("perte-liaison")!;
    const t = simulate(s, { noiseM: 0 });
    const two = t.filter((e) => e.message.deviceId === "2");
    const one = t.filter((e) => e.message.deviceId === "1");
    expect(two[two.length - 1]!.atMs).toBeLessThan(25000);
    expect(one[one.length - 1]!.atMs).toBe(60000);
    const last2 = two[two.length - 1]!.message;
    expect(demoRoomAt(...demoToPlan(last2.x, last2.y))).toBe("Local serveur");
  });

  it("homme-a-terre : pré-alarme 20 s puis immobile 30 s après l'arrêt (EF-D3, EF-D4)", () => {
    const d = getScenario("homme-a-terre")!.devices[0]!;
    const stop = arrivalS(d);
    expect(statusChangeS(d, "prealarm") - stop).toBeCloseTo(20, 0);
    expect(statusChangeS(d, "immobile") - stop).toBeCloseTo(30, 0);
  });
});
