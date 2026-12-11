/**
 * « Test de récupération de données » : vérifie, étape par étape, que ce qui
 * arrive sur le port série correspond à ce que les firmwares sont censés
 * envoyer (hardware/firmware). Fonctions pures : le même code analyse le direct,
 * la simulation et un enregistrement rejoué.
 *
 * Une étape est validée dès qu'une donnée correcte arrive. Une incohérence
 * reçue ENSUITE reste affichée en avertissement jusqu'à la remise à zéro.
 */
import { BEACON_STATES, splitLines } from "./telemetry";

export type CheckConfig = {
  /** Silence au-delà duquel une ceinture est en défaut (ms). */
  staleAfterMs: number;
  /** Longueur de pas du pied (`FOULEE` dans pied.ino), en mètres. */
  footStrideM: number;
};

export type LinkKind = "connecting" | "connected" | "waiting" | "error";

/** Un élément du flux, tel qu'il est enregistré puis rejoué. */
export type CaptureEntry =
  | { at: number; data: string }
  | { at: number; status: LinkKind; message: string };

export const STEP_IDS = [
  "link",
  "data",
  "lines",
  "json",
  "fields",
  "values",
  "cadence",
  "sequence",
  "foot",
  "movement",
  "alarm",
  "victim",
  "relay",
] as const;
export type StepId = (typeof STEP_IDS)[number];

type StepInfo = {
  label: string;
  /** Quoi faire quand l'étape n'est pas validée. */
  hint: string;
  /** Délai (ms) après l'étape précédente avant de passer en échec ; null = jamais. */
  timeoutMs: number | null;
  /** Étape à provoquer à la main, qui ne signale jamais d'échec. */
  optional?: boolean;
};

export const STEPS: Record<StepId, StepInfo> = {
  link: {
    label: "Port série ouvert",
    hint: "Fermez le moniteur série de l'IDE Arduino (il bloque le port), puis reconnectez.",
    timeoutMs: 5_000,
  },
  data: {
    label: "Des données arrivent",
    hint: "La passerelle n'écrit que quand elle reçoit un message : allumez une ceinture, vérifiez les antennes. Un appui sur RESET de la passerelle doit afficher « # Passerelle prete ».",
    timeoutMs: 10_000,
  },
  lines: {
    label: "Lignes de texte lisibles",
    hint: "Des caractères arrivent sans former de lignes lisibles : vérifiez le port choisi, le débit (115200) et l'option « USB CDC On Boot ».",
    timeoutMs: 5_000,
  },
  json: {
    label: "Trames JSON complètes",
    hint: "Aucune ligne ne commence par « { » : la carte branchée est-elle bien la passerelle (passerelle.ino) ? TEST_RELAIS = true masque les messages directs.",
    timeoutMs: 15_000,
  },
  fields: {
    label: "Champs attendus présents",
    hint: "La trame ne correspond pas au format de passerelle.ino : firmware différent de celui du dépôt ?",
    timeoutMs: 5_000,
  },
  values: {
    label: "Valeurs plausibles",
    hint: "Vérifiez que ceintures et passerelle ont la même structure MsgLoRa (même version du firmware).",
    timeoutMs: 5_000,
  },
  cadence: {
    label: "Rythme d'envoi régulier (≈ 2 s)",
    hint: "Trames trop espacées : portée, antennes, alimentation de la ceinture.",
    timeoutMs: 20_000,
  },
  sequence: {
    label: "Numéros de séquence cohérents",
    hint: "Beaucoup de pertes ou des sauts de numéro : signal faible ou ceinture qui redémarre.",
    timeoutMs: 20_000,
  },
  foot: {
    label: "Capteur du pied relié à sa ceinture",
    hint: "Allumez le pied ; ID_PIED doit être égal à ID_BALISE ; ESP-NOW sur le canal 1.",
    timeoutMs: 15_000,
  },
  movement: {
    label: "Pas et position cohérents",
    hint: "Faites au moins 5 pas avec le capteur au pied.",
    timeoutMs: null,
  },
  alarm: {
    label: "Alarme puis retour à la normale",
    hint: "À provoquer : appui long de 3 s (détresse), puis 1 clic (je vais bien).",
    timeoutMs: null,
    optional: true,
  },
  victim: {
    label: "Signalement de victime",
    hint: "À provoquer : double clic sur le bouton de la ceinture.",
    timeoutMs: null,
    optional: true,
  },
  relay: {
    label: "Message passé par un relais",
    hint: "À provoquer : éloignez une ceinture de la passerelle, l'autre entre les deux.",
    timeoutMs: null,
    optional: true,
  },
};

type StepState = {
  validatedAt: number | null;
  /** Incohérences reçues après la validation. */
  anomalies: number;
  lastError: string | null;
};

type TeamState = {
  firstAt: number;
  lastAt: number;
  frames: number;
  missed: number;
  seq: number | null;
  steps: number | null;
  x: number;
  y: number;
  footOk: boolean;
  walked: number;
  alarmSeen: boolean;
};

export type DataCheck = {
  startedAt: number;
  link: LinkKind | null;
  linkMessage: string | null;
  /** Fin de flux pas encore terminée par un retour à la ligne. */
  buffer: string;
  chars: number;
  lines: number;
  frames: number;
  teams: Record<string, TeamState>;
  steps: Record<StepId, StepState>;
  /** Dernières lignes brutes, la plus récente en dernier. */
  lastLines: string[];
};

const MAX_LAST_LINES = 12;
const MIN_FRAMES = 5;
const MIN_WALK_STEPS = 5;
const MAX_LOSS = 0.3;

export function createDataCheck(startedAt: number): DataCheck {
  const steps = Object.fromEntries(
    STEP_IDS.map((id) => [id, { validatedAt: null, anomalies: 0, lastError: null }]),
  ) as Record<StepId, StepState>;
  return {
    startedAt,
    link: null,
    linkMessage: null,
    buffer: "",
    chars: 0,
    lines: 0,
    frames: 0,
    teams: {},
    steps,
    lastLines: [],
  };
}

// Les fonctions `pass` et `fail` modifient une copie faite par `feed`.
function pass(c: DataCheck, id: StepId, at: number) {
  const s = c.steps[id];
  if (s.validatedAt === null) c.steps[id] = { ...s, validatedAt: at, lastError: null };
}

function fail(c: DataCheck, id: StepId, message: string) {
  const s = c.steps[id];
  c.steps[id] = {
    ...s,
    anomalies: s.validatedAt === null ? 0 : s.anomalies + 1,
    lastError: message,
  };
}

/** Intègre un élément du flux et renvoie le nouvel état (l'ancien est intact). */
export function feed(prev: DataCheck, entry: CaptureEntry, cfg: CheckConfig): DataCheck {
  const c: DataCheck = { ...prev, steps: { ...prev.steps }, teams: { ...prev.teams } };
  if ("status" in entry) {
    c.link = entry.status;
    c.linkMessage = entry.message;
    if (entry.status === "connected") pass(c, "link", entry.at);
    else if (entry.status !== "connecting") fail(c, "link", entry.message);
    return c;
  }
  c.chars += entry.data.length;
  if (entry.data.length > 0) pass(c, "data", entry.at);
  const { lines, rest } = splitLines(c.buffer, entry.data);
  c.buffer = rest;
  for (const line of lines) feedLine(c, line, entry.at, cfg);
  return c;
}

/** Rejoue un enregistrement complet. */
export function replay(entries: CaptureEntry[], cfg: CheckConfig): DataCheck {
  const start = entries[0]?.at ?? 0;
  return entries.reduce((c, e) => feed(c, e, cfg), createDataCheck(start));
}

/** Caractères de contrôle ou de remplacement : mauvais débit ou données binaires. */
function isGarbled(line: string): boolean {
  let bad = 0;
  for (const ch of line) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code < 32 && code !== 9) || code === 0xfffd) bad++;
  }
  return bad > line.length * 0.1;
}

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);

function feedLine(c: DataCheck, line: string, at: number, cfg: CheckConfig) {
  c.lines++;
  c.lastLines = [...c.lastLines, line].slice(-MAX_LAST_LINES);
  const text = line.trim();
  if (isGarbled(text)) return fail(c, "lines", "Texte illisible reçu");
  pass(c, "lines", at);
  if (text.startsWith("#")) return;
  if (!text.startsWith("{")) {
    // Messages propres aux firmwares ceinture et pied : mauvaise carte branchée.
    if (/Etat=|^PAS \d|^Relais :|^(Ceinture B|Pied P)\d/.test(text))
      fail(c, "json", `Ligne d'une ceinture ou d'un pied : « ${short(text)} »`);
    return;
  }
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return fail(c, "json", `Trame tronquée ou mal formée : « ${short(text)} »`);
  }
  if (typeof o !== "object" || o === null) return fail(c, "json", "Trame qui n'est pas un objet");
  pass(c, "json", at);
  c.frames++;
  checkFrame(c, o as Record<string, unknown>, at, cfg);
}

type Range = [min: number, max: number];

/** Champs numériques de passerelle.ino et leurs bornes plausibles. */
const VICTIM_FIELDS: Record<string, Range> = {
  x: [-500, 500],
  y: [-500, 500],
  etage: [-10, 50],
  sauts: [0, 3],
};
const POSITION_FIELDS: Record<string, Range> = {
  ...VICTIM_FIELDS,
  bat: [0, 100],
  rssi: [-140, 0],
  snr: [-32, 32],
  pas: [0, 65535],
  pied: [0, 1],
  seq: [0, 255],
};
const KNOWN_FIELDS = new Set([
  ...Object.keys(POSITION_FIELDS),
  "id",
  "type",
  "etat",
  // Champs facultatifs déjà acceptés par l'app (telemetry.ts).
  "z",
  "cap",
  "immobile",
  "mpu",
  "batPied",
  "rssiPied",
]);

function checkFrame(c: DataCheck, o: Record<string, unknown>, at: number, cfg: CheckConfig) {
  const victim = o.type === "VICTIME";
  const expected = victim ? VICTIM_FIELDS : POSITION_FIELDS;
  const missing = Object.keys(expected).filter((k) => typeof o[k] !== "number");
  if (o.z !== undefined && typeof o.z !== "number") missing.push("z");
  if (typeof o.id !== "string") missing.push("id");
  if (!victim && typeof o.etat !== "string") missing.push("etat");
  const unknown = Object.keys(o).filter((k) => !KNOWN_FIELDS.has(k));
  if (missing.length > 0) fail(c, "fields", `Champs absents ou mal typés : ${missing.join(", ")}`);
  else if (unknown.length > 0) fail(c, "fields", `Champs inconnus : ${unknown.join(", ")}`);
  else pass(c, "fields", at);

  const out = Object.entries(expected)
    .filter(([k, [min, max]]) => {
      const v = o[k];
      return typeof v === "number" && (v < min || v > max);
    })
    .map(([k]) => `${k}=${String(o[k])}`);
  if (typeof o.z === "number" && (o.z < -100 || o.z > 300)) out.push(`z=${String(o.z)}`);
  if (typeof o.id === "string" && !/^B\d+$/.test(o.id)) out.push(`id=${short(o.id)}`);
  if (!victim && typeof o.etat === "string" && !BEACON_STATES.some((s) => s === o.etat))
    out.push(`etat=${short(o.etat)}`);
  if (o.type !== undefined && !victim) out.push(`type=${short(String(o.type))}`);
  if (out.length > 0) fail(c, "values", `Valeurs hors limites : ${out.join(", ")}`);
  else if (missing.length === 0) pass(c, "values", at);

  if (typeof o.sauts === "number" && o.sauts >= 1) pass(c, "relay", at);
  if (victim) {
    if (missing.length === 0) pass(c, "victim", at);
    return;
  }
  checkTeam(c, o, at, cfg);
}

function checkTeam(c: DataCheck, o: Record<string, unknown>, at: number, cfg: CheckConfig) {
  const { id, x, y, pas, seq, pied, etat } = o;
  if (typeof id !== "string" || typeof x !== "number" || typeof y !== "number") return;
  const prev = c.teams[id];
  const t: TeamState = prev
    ? { ...prev, lastAt: at, frames: prev.frames + 1 }
    : {
        firstAt: at,
        lastAt: at,
        frames: 1,
        missed: 0,
        seq: null,
        steps: null,
        x,
        y,
        footOk: false,
        walked: 0,
        alarmSeen: false,
      };
  c.teams[id] = t;

  // Rythme.
  if (prev && at - prev.lastAt > cfg.staleAfterMs)
    fail(c, "cadence", `${id} : ${Math.round((at - prev.lastAt) / 1000)} s sans trame`);
  else if (t.frames >= MIN_FRAMES && (at - t.firstAt) / (t.frames - 1) <= 3_500)
    pass(c, "cadence", at);

  // Séquence (compteur sur 8 bits).
  if (typeof seq === "number") {
    const gap = t.seq === null ? 1 : (seq - t.seq + 256) % 256;
    if (gap >= 251) {
      // Copie répétée d'une alarme arrivée après la trame suivante : normal.
    } else {
      if (gap === 0) fail(c, "sequence", `${id} : doublon non filtré (seq ${seq})`);
      else if (gap > 64)
        fail(c, "sequence", `${id} : saut de ${t.seq} à ${seq} (ceinture redémarrée ?)`);
      else t.missed += gap - 1;
      t.seq = seq;
    }
    const loss = t.missed / (t.frames + t.missed);
    if (t.frames >= 10 && loss > MAX_LOSS)
      fail(c, "sequence", `${id} : ${Math.round(loss * 100)} % de trames perdues`);
    else if (t.frames >= MIN_FRAMES && loss <= MAX_LOSS) pass(c, "sequence", at);
  }

  // Pied.
  const footOk = pied === 1;
  if (footOk) pass(c, "foot", at);
  else fail(c, "foot", `${id} : la ceinture ne reçoit pas son pied (pied=0)`);

  // Déplacement : comparé seulement si le pied était relié à la trame précédente.
  if (typeof pas === "number") {
    if (prev && prev.footOk && prev.steps !== null) {
      const done = pas - prev.steps;
      const moved = Math.hypot(x - prev.x, y - prev.y);
      if (done < 0)
        fail(
          c,
          "movement",
          `${id} : compteur de pas revenu de ${prev.steps} à ${pas} (pied redémarré ?)`,
        );
      // 0,4 m : arrondi au décimètre des positions envoyées.
      else if (moved > done * cfg.footStrideM + 0.4)
        fail(c, "movement", `${id} : saut de ${moved.toFixed(1)} m pour ${done} pas`);
      else t.walked += done;
      if (t.walked >= MIN_WALK_STEPS) pass(c, "movement", at);
    }
    t.steps = pas;
  }
  t.x = x;
  t.y = y;
  t.footOk = footOk;

  // Alarme (facultatif).
  if (etat === "ALARME" || etat === "DETRESSE") t.alarmSeen = true;
  else if (etat === "NORMAL" && t.alarmSeen) pass(c, "alarm", at);
}

export type StepStatus = "pending" | "ok" | "warn" | "fail";

export type StepReport = {
  id: StepId;
  label: string;
  optional: boolean;
  status: StepStatus;
  /** Explication affichée sous l'étape, null si rien à dire. */
  detail: string | null;
};

/** État affichable de chaque étape à l'instant `now`. */
export function report(c: DataCheck, now: number, cfg: CheckConfig): StepReport[] {
  const silent = Object.entries(c.teams)
    .filter(([, t]) => now - t.lastAt > cfg.staleAfterMs)
    .map(([id, t]) => `${id} : plus de trame depuis ${Math.round((now - t.lastAt) / 1000)} s`);
  const down = c.link === "waiting" || c.link === "error";
  /** Validation de la dernière étape obligatoire précédente. */
  let since: number | null = c.startedAt;

  return STEP_IDS.map((id) => {
    const info = STEPS[id];
    const s = c.steps[id];
    const base = { id, label: info.label, optional: Boolean(info.optional) };
    const previous = since;
    if (!info.optional && info.timeoutMs !== null) since = s.validatedAt;

    if (id === "link" && down) return { ...base, status: "fail", detail: c.linkMessage };
    if (id === "cadence" && silent.length > 0)
      return {
        ...base,
        status: s.validatedAt === null ? "fail" : "warn",
        detail: silent.join(" · "),
      };
    if (s.validatedAt !== null) {
      if (s.anomalies === 0) return { ...base, status: "ok", detail: null };
      return { ...base, status: "warn", detail: `${s.anomalies}× — dernier : ${s.lastError}` };
    }
    if (s.lastError !== null && !info.optional)
      return { ...base, status: "fail", detail: `${s.lastError}. ${info.hint}` };
    const late = info.timeoutMs !== null && previous !== null && now - previous > info.timeoutMs;
    return {
      ...base,
      status: late ? "fail" : "pending",
      detail: late || info.timeoutMs === null ? info.hint : null,
    };
  });
}
