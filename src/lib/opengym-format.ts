// Conversão entre os dados do Carga e o arquivo de backup (JSON) do openGym.
// Escrito a partir do formato público do arquivo; nenhum código do openGym é usado aqui.
import { openGymIdFor } from "@/lib/opengym-map";

export const TZ = "America/Sao_Paulo";
/** Tudo que nasceu no Carga leva este prefixo lá, para nunca voltar duplicado. */
export const PREFIX = "carga-";
export const cargaId = (id: string) => PREFIX + id;
export const fromCargaId = (id: unknown): string | null =>
  typeof id === "string" && id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null;

type Obj = Record<string, any>;

// ---------- Nomes dos arquivos da pasta ----------

export const INDEX_FILE = "opengym-backups.json";
/** O openGym só aceita nomes com data; esta, no futuro, fica sempre no topo da lista. */
export const CARGA_FILE = "opengym-backup-2099-01-01.json";
const FILE_RE = /^opengym-backup-\d{4}-\d{2}-\d{2}\.json$/;
export const isBackupFile = (name: string) => FILE_RE.test(name);

// ---------- Carga → openGym ----------

export type CargaExercise = { id: string; name: string; muscle_group: string };
export type CargaPlan = {
  id: string;
  label: string;
  name: string;
  notes: string | null;
  items: Array<{
    exercise: CargaExercise;
    target_sets: number;
    target_reps: string;
    target_weight_kg: number | null;
    target_rest_seconds: number;
    notes: string | null;
    group_key: string | null;
  }>;
};
export type CargaSession = {
  id: string;
  workout_id: string | null;
  title: string | null;
  notes: string | null;
  started_at: string;
  ended_at: string | null;
  /** Código do treino no openGym, quando ele veio de lá. */
  opengym_id: string | null;
  sets: Array<{ exercise: CargaExercise; reps: number | null; weight_kg: number | null; rpe: number | null; notes: string | null }>;
};

// Grupo do Carga → parte do corpo e músculos do openGym.
const BODY: Record<string, [string, string[]]> = {
  Peito: ["chest", ["chest"]],
  Costas: ["back", ["lats", "upper-back"]],
  Ombros: ["shoulders", ["front-delts", "side-delts"]],
  "Bíceps": ["upper arms", ["biceps"]],
  "Tríceps": ["upper arms", ["triceps"]],
  "Antebraço": ["lower arms", ["forearm"]],
  Pernas: ["upper legs", ["quadriceps", "hamstring"]],
  "Glúteos": ["upper legs", ["gluteal"]],
  Panturrilha: ["lower legs", ["calves"]],
  Panturrilhas: ["lower legs", ["calves"]],
  "Abdômen": ["waist", ["abs"]],
  Cardio: ["cardio", ["cardiovascular system"]],
  Esportes: ["cardio", ["cardiovascular system"]],
};
export const isCardioGroup = (g: string) => g === "Cardio" || g === "Esportes";

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (ms: number) => DAY.format(ms);

function targetOf(reps: string): Obj {
  const text = (reps ?? "").toLowerCase();
  const nums = (text.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0);
  if (/\d\s*(s|seg|segundos?)\b/.test(text)) return { mode: "time", sec: nums[nums.length - 1] };
  if (!nums.length) return { reps: 10 };
  const lo = nums[0];
  const hi = nums[1] ?? lo;
  return hi > lo ? { reps: hi, repsMin: lo, prog: "double" } : { reps: lo };
}

/**
 * Escolhe o código de cada exercício. Cada código da biblioteca serve a um só exercício do Carga
 * (o primeiro da lista); os demais vão como exercício próprio, para as cargas não se misturarem.
 */
export function assignIds(exercises: CargaExercise[]): Map<string, string> {
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const e of exercises) {
    if (ids.has(e.id)) continue;
    const lib = openGymIdFor(e.name);
    const id = lib && !taken.has(lib) ? lib : cargaId(e.id);
    taken.add(id);
    ids.set(e.id, id);
  }
  return ids;
}

/** Todos os exercícios, com os dos treinos atuais na frente. */
export function exercisesOf(plans: CargaPlan[], sessions: CargaSession[]): CargaExercise[] {
  return [...plans.flatMap((p) => p.items.map((i) => i.exercise)), ...sessions.flatMap((s) => s.sets.map((x) => x.exercise))];
}

function setOut(set: CargaSession["sets"][number], cardio: boolean): Obj {
  if (cardio) {
    const km = Number(/dist[âa]ncia:\s*([\d.,]+)/i.exec(set.notes ?? "")?.[1]?.replace(",", ".")) || 0;
    const min = set.reps ?? 0;
    return { min, ...(km > 0 && min > 0 ? { km, speed: Math.round((km / min) * 6000) / 100 } : {}), done: true };
  }
  return { w: Number(set.weight_kg) || 0, r: set.reps ?? 0, done: true, ...(set.rpe != null ? { rpe: Number(set.rpe) } : {}) };
}

/**
 * O arquivo que o openGym restaura: o último backup dele (se houver) com os treinos atuais e o
 * histórico do Carga por cima. Nada do que já estava no backup é perdido.
 */
export function buildOpenGymState(input: {
  plans: CargaPlan[];
  sessions: CargaSession[];
  base: Obj | null;
  now: number;
}): Obj {
  const { plans, sessions, now } = input;
  const state: Obj = input.base ? structuredClone(input.base) : { unit: "kg", lang: "pt-BR" };
  const lb = state.unit === "lb";
  const weight = (kg: number) => (lb ? Math.round((kg / 0.45359237) * 10) / 10 : kg);

  const all = exercisesOf(plans, sessions);
  const ids = assignIds(all);

  const customs = new Map<string, Obj>((state.customEx ?? []).map((c: Obj) => [c.id, c]));
  for (const e of all) {
    const id = ids.get(e.id)!;
    if (!fromCargaId(id) || customs.has(id)) continue;
    const [bp, primaries] = BODY[e.muscle_group] ?? ["full body", []];
    customs.set(id, { id, n: e.name, bp, custom: true, mv: 2, primaries, ...(primaries[0] ? { tg: primaries[0] } : {}), _ts: now });
  }
  state.customEx = [...customs.values()];

  // Última carga usada em cada exercício, para o plano já abrir com ela.
  const lastLoad = new Map<string, number>();
  const newest = [...sessions].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  for (const s of newest) {
    const top = new Map<string, number>();
    for (const x of s.sets) if (x.weight_kg) top.set(x.exercise.id, Math.max(top.get(x.exercise.id) ?? 0, Number(x.weight_kg)));
    for (const [id, w] of top) if (!lastLoad.has(id)) lastLoad.set(id, w);
  }

  const mine: Obj[] = plans.map((p) => ({
    id: cargaId(p.id),
    name: `${p.label} · ${p.name}`,
    ...(p.notes ? { note: p.notes.slice(0, 500) } : {}),
    ex: p.items.map((i) => {
      const cardio = isCardioGroup(i.exercise.muscle_group);
      const load = i.target_weight_kg ?? lastLoad.get(i.exercise.id) ?? 0;
      return {
        id: ids.get(i.exercise.id),
        sets: i.target_sets,
        ...(cardio ? { mode: "cardio", min: Number(/\d+/.exec(i.target_reps)?.[0]) || 20 } : targetOf(i.target_reps)),
        ...(load && !cardio ? { weight: weight(Number(load)) } : {}),
        // Cardio é um bloco só: sem cronômetro de descanso depois dele.
        ...(cardio ? { restOff: true } : i.target_rest_seconds > 0 ? { restSec: i.target_rest_seconds } : {}),
        ...(i.group_key ? { sg: `${PREFIX}${p.id}-${i.group_key}` } : {}),
        ...(i.notes ? { note: i.notes.slice(0, 1500) } : {}),
      };
    }),
    _ts: now,
  }));
  const current = new Set(mine.map((r) => r.id));
  state.routines = [...mine, ...(state.routines ?? []).filter((r: Obj) => !fromCargaId(r?.id))];

  const workouts: Obj[] = state.workouts ?? [];
  const have = new Set(workouts.map((w) => w.id));
  const best: Obj = { ...(state.exWeights ?? {}) };
  for (const s of sessions) {
    const id = s.opengym_id ?? cargaId(s.id);
    if (have.has(id) || !s.sets.length) continue;
    const start = Date.parse(s.started_at);
    const d = dayOf(start);
    const entries = new Map<string, Obj>();
    let vol = 0;
    for (const x of s.sets) {
      const exId = ids.get(x.exercise.id)!;
      const set = setOut(x, isCardioGroup(x.exercise.muscle_group));
      if (set.w) set.w = weight(set.w);
      const e = entries.get(exId) ?? { id: exId, topW: null, sets: [] };
      e.sets.push(set);
      if (set.w > (e.topW ?? 0)) e.topW = set.w;
      if (set.w > (best[exId]?.w ?? 0)) best[exId] = { w: set.w, d };
      vol += (set.w ?? 0) * (set.r ?? 0);
      entries.set(exId, e);
    }
    const plan = plans.find((p) => p.id === s.workout_id);
    const end = s.ended_at ? Date.parse(s.ended_at) : start;
    workouts.push({
      id,
      d,
      start,
      end: Math.max(end, start),
      ...(plan && current.has(cargaId(plan.id)) ? { routineId: cargaId(plan.id) } : {}),
      name: plan ? `${plan.label} · ${plan.name}` : s.title || "Treino do Carga",
      ...(s.notes ? { note: s.notes } : {}),
      entries: [...entries.values()],
      vol: Math.round(vol * 10) / 10,
      prs: [],
    });
  }
  state.workouts = workouts.sort((a, b) => (a.d === b.d ? (a.start ?? 0) - (b.start ?? 0) : a.d < b.d ? -1 : 1));
  state.exWeights = best;
  state.active = null;
  state._ts = now;
  return state;
}

// ---------- openGym → Carga ----------

export type InSet = { reps: number | null; weight_kg: number | null; rpe: number | null; notes: string | null };
export type InWorkout = {
  id: string;
  name: string | null;
  note: string | null;
  routineId: string | null;
  started_at: string;
  ended_at: string;
  avg_hr: number | null;
  max_hr: number | null;
  /** Vazio quando o treino foi só cronometrado (o relógio não marca a série de cardio). */
  entries: Array<{ exId: string; sets: InSet[] }>;
};
export type InRoutine = {
  id: string;
  name: string;
  note: string | null;
  items: Array<{ exId: string; sets: number; reps: string; weight_kg: number | null; rest: number | null; note: string | null; group: string | null }>;
};
export type InBackup = { customs: Map<string, { name: string; bodyPart: string; target: string }>; workouts: InWorkout[]; routines: InRoutine[] };

const num = (v: unknown): number | null => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const br = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

function setIn(raw: Obj, kg: (w: unknown) => number | null): InSet | null {
  if (raw.warmup === true || /^warm/i.test(String(raw.phase ?? ""))) return null; // aquecimento não conta como série
  const notes: string[] = [];
  let s = raw;
  if (raw.sides && typeof raw.sides === "object") {
    const sides = [raw.sides.L, raw.sides.R].filter((x: Obj) => x?.done === true) as Obj[];
    if (!sides.length) return null;
    // Um lado de cada vez: vale o lado mais fraco, e os dois ficam anotados.
    s = sides.reduce((a, b) => ((Number(b.r) || 0) < (Number(a.r) || 0) ? b : a));
    if (sides.length === 2 && (sides[0].r !== sides[1].r || sides[0].w !== sides[1].w)) {
      const show = (x: Obj) => `${br(kg(x.w) ?? 0)} kg × ${x.r ?? 0}`;
      notes.push(`Esquerdo: ${show(sides[0])}`, `Direito: ${show(sides[1])}`);
    }
  } else if (raw.done !== true) return null;

  let reps = num(s.r);
  if (!reps && (num(s.min) || num(s.speed))) {
    const min = num(s.min);
    const km = num(s.km) ?? (num(s.speed) && min ? (Number(s.speed) * min) / 60 : null);
    if (km) notes.push(`Distância: ${br(km)} km`);
    if (num(s.speed)) notes.push(`Velocidade: ${br(Number(s.speed))} km/h`);
    if (num(s.incline)) notes.push(`Inclinação: ${br(Number(s.incline))}%`);
    if (num(s.level)) notes.push(`Nível: ${br(Number(s.level))}`);
    reps = min ? Math.max(1, Math.round(min)) : null;
  } else if (!reps && num(s.sec)) {
    reps = Math.round(Number(s.sec));
    notes.push(`${reps} segundos`);
  } else if (!reps && num(s.m)) notes.push(`${br(Number(s.m))} metros`);
  if (!reps && !notes.length) return null;

  for (const d of list(s.drops)) notes.push(`Drop: ${br(kg(d.w) ?? 0)} kg × ${d.r ?? 0}`);
  if (raw.failure === true) notes.push("Até a falha");
  const rpe = num(s.rpe) ?? (Number.isFinite(s.rir) && s.rir !== null ? 10 - Number(s.rir) : null);
  return {
    reps: reps ? Math.round(reps) : null,
    weight_kg: kg(s.w),
    rpe: rpe != null && rpe >= 1 && rpe <= 10 ? rpe : null,
    notes: notes.join(" · ").slice(0, 500) || null,
  };
}

/** Lê um backup do openGym. Só devolve o que nasceu lá; o que veio do Carga é ignorado. */
export function readOpenGymBackup(doc: Obj): InBackup {
  const lb = doc.unit === "lb";
  const kg = (w: unknown) => {
    const n = num(w);
    return n == null ? null : Math.round((lb ? n * 0.45359237 : n) * 100) / 100;
  };
  const customs: InBackup["customs"] = new Map();
  for (const c of list(doc.customEx)) {
    const name = str(c.n, 80);
    if (c.id != null && name) customs.set(String(c.id), { name, bodyPart: String(c.bp ?? ""), target: String(c.tg ?? c.primaries?.[0] ?? "") });
  }

  const workouts: InWorkout[] = [];
  for (const w of list(doc.workouts)) {
    if (w.id == null || fromCargaId(w.id)) continue;
    const start = num(w.start) ?? Date.parse(`${w.d}T12:00:00-03:00`);
    if (!Number.isFinite(start)) continue;
    const entries = list(w.entries)
      .filter((e) => e.id != null)
      .map((e) => ({ exId: String(e.id), sets: list(e.sets).map((s) => setIn(s, kg)).filter((s): s is InSet => !!s) }))
      .filter((e) => e.sets.length);
    const end = Math.max(num(w.end) ?? start, start);
    const minutes = (end - start) / 60_000;
    if (!entries.length && !(w.routineId != null && minutes >= 5 && minutes <= 360)) continue;
    workouts.push({
      id: String(w.id).slice(0, 200),
      name: str(w.name, 80),
      note: str(w.note, 1000),
      routineId: w.routineId != null ? String(w.routineId) : null,
      started_at: new Date(start).toISOString(),
      ended_at: new Date(end).toISOString(),
      avg_hr: num(w.hr?.avg) ? Math.round(Number(w.hr.avg)) : null,
      max_hr: num(w.hr?.max) ? Math.round(Number(w.hr.max)) : null,
      entries,
    });
  }

  const routines: InRoutine[] = [];
  for (const r of list(doc.routines)) {
    if (r.id == null || fromCargaId(r.id)) continue;
    const items = list(r.ex)
      .filter((e) => e.id != null)
      .map((e) => ({
        exId: String(e.id),
        sets: Math.min(20, Math.max(1, Math.round(num(e.sets) ?? 3))),
        reps:
          e.mode === "cardio" || num(e.min) ? `${Math.round(num(e.min) ?? 20)} min`
          : e.mode === "time" ? `${Math.round(num(e.sec) ?? 30)}s`
          : e.mode === "distance" ? `${Math.round(num(e.m) ?? 20)} m`
          : num(e.repsMin) && Number(e.repsMin) < Number(e.reps) ? `${e.repsMin}-${e.reps}`
          : String(Math.round(num(e.reps) ?? 10)),
        weight_kg: kg(e.weight),
        rest: num(e.restSec) ? Math.round(Number(e.restSec)) : null,
        note: str(e.note, 1500),
        group: e.sg != null ? String(e.sg).slice(0, 60) : null,
      }));
    if (items.length) routines.push({ id: String(r.id), name: str(r.name, 80) ?? "Treino do openGym", note: str(r.note, 1000), items });
  }
  return { customs, workouts, routines };
}

/** Parte do corpo e músculo do openGym → grupo muscular do Carga. */
export function groupFor(bodyPart: string, target: string): string {
  const t = target.toLowerCase();
  if (/bicep/.test(t)) return "Bíceps";
  if (/tricep/.test(t)) return "Tríceps";
  if (/glut/.test(t)) return "Glúteos";
  switch (bodyPart.toLowerCase()) {
    case "chest": return "Peito";
    case "back": case "neck": return "Costas";
    case "shoulders": return "Ombros";
    case "upper arms": return "Bíceps";
    case "lower arms": return "Antebraço";
    case "lower legs": return "Panturrilha";
    case "waist": return "Abdômen";
    case "cardio": return "Cardio";
    default: return "Pernas";
  }
}

/** Proporção do treino mais curto que coincide com o outro (0 a 1). */
export function overlap(a: { started_at: string; ended_at: string | null }, b: { started_at: string; ended_at: string | null }): number {
  const [as, bs] = [Date.parse(a.started_at), Date.parse(b.started_at)];
  const [ae, be] = [a.ended_at ? Date.parse(a.ended_at) : as, b.ended_at ? Date.parse(b.ended_at) : bs];
  const shorter = Math.min(ae - as, be - bs);
  if (shorter <= 0) return Math.abs(as - bs) < 90_000 ? 1 : 0;
  return Math.max(0, Math.min(ae, be) - Math.max(as, bs)) / shorter;
}

/** Próxima letra livre para o rótulo de um treino novo. */
export function nextLabel(used: string[]): string {
  const taken = new Set(used.map((l) => l.toUpperCase()));
  for (let i = 0; i < 26; i++) if (!taken.has(String.fromCharCode(65 + i))) return String.fromCharCode(65 + i);
  return "OG";
}
