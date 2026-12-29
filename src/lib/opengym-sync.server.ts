// Lado do servidor da integração com o openGym: guarda os backups e traz os treinos para o Carga.
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { norm, openGymIdFor } from "@/lib/opengym-map";
import {
  CARGA_FILE, buildOpenGymState, fromCargaId, groupFor, isCardioGroup, nextLabel, overlap, readOpenGymBackup,
  type CargaPlan, type CargaSession, type InBackup, type InRoutine, type InWorkout,
} from "@/lib/opengym-format";

const db = supabaseAdmin as any; // tabelas novas ainda fora dos tipos gerados
const KEEP = 14;
const sha = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");

function ok<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

// O Supabase devolve no máximo 1000 linhas por consulta.
async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const page = ok(await query(from, from + 999)) ?? [];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export async function userFromBasicAuth(header: string | null): Promise<string | null> {
  const m = /^Basic\s+(.+)$/i.exec(header ?? "");
  if (!m) return null;
  const token = Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":").trim();
  if (!token) return null;
  const link = ok<any>(await db.from("opengym_links").select("user_id").eq("token_hash", sha(token)).maybeSingle());
  return link?.user_id ?? null;
}

// ---------- Pasta de backups ----------

export async function listFiles(userId: string) {
  const rows = ok<any[]>(await db.from("opengym_backups").select("name, size, workouts, saved_at").eq("user_id", userId).order("name", { ascending: false })) ?? [];
  return {
    v: 1,
    app: "openGym",
    backups: [
      { name: CARGA_FILE, at: Date.now(), size: 0 },
      ...rows.map((r) => ({ name: r.name, at: Date.parse(r.saved_at), size: r.size, workouts: r.workouts })),
    ],
  };
}

export async function readFile(userId: string, name: string): Promise<string | null> {
  if (name === CARGA_FILE) return JSON.stringify(await cargaState(userId));
  const row = ok<any>(await db.from("opengym_backups").select("content").eq("user_id", userId).eq("name", name).maybeSingle());
  return row?.content ?? null;
}

export async function deleteFile(userId: string, name: string) {
  ok(await db.from("opengym_backups").delete().eq("user_id", userId).eq("name", name));
}

export async function saveBackup(userId: string, name: string, text: string) {
  const doc = JSON.parse(text);
  ok(await db.from("opengym_backups").upsert({
    user_id: userId, name, content: text, size: text.length,
    workouts: Array.isArray(doc.workouts) ? doc.workouts.length : 0, saved_at: new Date().toISOString(),
  }));
  const names = (ok<any[]>(await db.from("opengym_backups").select("name").eq("user_id", userId).order("name", { ascending: false })) ?? []).map((r) => r.name);
  if (names.length > KEEP) ok(await db.from("opengym_backups").delete().eq("user_id", userId).in("name", names.slice(KEEP)));

  try {
    const summary = await importBackup(userId, readOpenGymBackup(doc));
    ok(await db.from("opengym_links").update({ last_sync_at: new Date().toISOString(), last_error: null, last_summary: summary }).eq("user_id", userId));
    return summary;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from("opengym_links").update({ last_error: message.slice(0, 300) }).eq("user_id", userId);
    throw e;
  }
}

// ---------- Carga → openGym ----------

async function cargaState(userId: string) {
  const plans = await loadPlans(userId);
  const sessionRows = await all<any>((a, b) =>
    db.from("sessions").select("id, workout_id, title, notes, started_at, ended_at, source_platform, source_id")
      .eq("user_id", userId).order("started_at").order("id").range(a, b));
  const setRows = await all<any>((a, b) =>
    db.from("session_sets").select("session_id, set_number, reps, weight_kg, rpe, notes, completed_at, exercises(id, name, muscle_group), sessions!inner(user_id)")
      .eq("sessions.user_id", userId).order("completed_at").order("set_number").order("id").range(a, b));
  const bySession = new Map<string, CargaSession["sets"]>();
  for (const s of setRows) {
    if (!s.exercises) continue;
    const arr = bySession.get(s.session_id) ?? [];
    arr.push({ exercise: s.exercises, reps: s.reps, weight_kg: s.weight_kg, rpe: s.rpe, notes: s.notes });
    bySession.set(s.session_id, arr);
  }
  const sessions: CargaSession[] = sessionRows
    .filter((s) => bySession.has(s.id))
    .map((s) => ({ ...s, opengym_id: s.source_platform === "opengym" ? s.source_id : null, sets: bySession.get(s.id)! }));
  const latest = ok<any>(await db.from("opengym_backups").select("content").eq("user_id", userId).order("name", { ascending: false }).limit(1).maybeSingle());
  return buildOpenGymState({ plans, sessions, base: latest ? JSON.parse(latest.content) : null, now: Date.now() });
}

async function loadPlans(userId: string): Promise<CargaPlan[]> {
  // Treinos que nasceram no openGym já estão lá; mandar de volta duplicaria.
  const link = ok<any>(await db.from("opengym_links").select("routines").eq("user_id", userId).maybeSingle());
  const theirs = new Set(Object.values(link?.routines ?? {}).map((r: any) => r.w));
  const rows = ok<any[]>(await db.from("workouts")
    .select("id, label, name, notes, workout_exercises(order_idx, target_sets, target_reps, target_weight_kg, target_rest_seconds, notes, group_key, exercises(id, name, muscle_group))")
    .eq("user_id", userId).is("archived_at", null).order("order_idx")) ?? [];
  return rows.filter((w) => !theirs.has(w.id)).map((w) => ({
    id: w.id, label: w.label, name: w.name, notes: w.notes,
    items: (w.workout_exercises ?? [])
      .filter((i: any) => i.exercises)
      .sort((a: any, b: any) => a.order_idx - b.order_idx)
      .map(({ exercises, ...i }: any) => ({ ...i, exercise: exercises })),
  }));
}

// ---------- openGym → Carga ----------

const CATALOGUE = "https://raw.githubusercontent.com/DuarteSantos8/openGym/main";

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Traduz o código de exercício do openGym para um exercício do Carga, criando se não existir. */
async function exerciseResolver(userId: string, customs: InBackup["customs"]) {
  const lib = await all<any>((a, b) =>
    db.from("exercises").select("id, name, muscle_group").or(`is_default.eq.true,created_by.eq.${userId}`).order("name").order("id").range(a, b));
  const byId = new Map(lib.map((e) => [e.id, e]));
  const byName = new Map<string, any>();
  for (const e of lib) if (!byName.has(norm(e.name))) byName.set(norm(e.name), e);

  // Entre exercícios equivalentes, vale o que a pessoa usa: treinos atuais, antigos e depois o histórico.
  const byCode = new Map<string, any>();
  const learn = (e: any) => {
    const code = e && openGymIdFor(e.name);
    if (code && !byCode.has(code)) byCode.set(code, e);
  };
  const planned = ok<any[]>(await db.from("workouts").select("archived_at, order_idx, workout_exercises(order_idx, exercise_id)").eq("user_id", userId).order("order_idx")) ?? [];
  for (const archived of [false, true]) {
    for (const w of planned) if (!!w.archived_at === archived) {
      for (const i of [...(w.workout_exercises ?? [])].sort((a: any, b: any) => a.order_idx - b.order_idx)) learn(byId.get(i.exercise_id));
    }
  }
  const used = await all<any>((a, b) =>
    db.from("session_sets").select("exercise_id, sessions!inner(user_id)").eq("sessions.user_id", userId).order("id").range(a, b));
  for (const s of used) learn(byId.get(s.exercise_id));
  lib.forEach(learn);

  const create = async (name: string, group: string) => {
    const found = byName.get(norm(name));
    if (found) return found;
    const row = ok<any>(await db.from("exercises").insert({ name, muscle_group: group, is_default: false, created_by: userId }).select("id, name, muscle_group").single());
    byName.set(norm(name), row);
    byId.set(row.id, row);
    return row;
  };

  let names: Promise<string> | null = null;
  const cache = new Map<string, string>();
  return async (code: string): Promise<string> => {
    const hit = cache.get(code);
    if (hit) return hit;
    let e = byId.get(fromCargaId(code) ?? "") ?? byCode.get(code);
    const custom = customs.get(code);
    if (!e && custom) e = await create(custom.name, groupFor(custom.bodyPart, custom.target));
    if (!e) {
      if (!/^\d{1,6}$/.test(code)) throw new Error(`Exercício desconhecido no backup: ${code.slice(0, 40)}`);
      // Exercício da biblioteca do openGym que o Carga não tem: busca o nome em português.
      let info = JSON.parse(await fetchText(`${CATALOGUE}/catalogue/exercises/${code}.json`));
      if (info.variantOf) info = JSON.parse(await fetchText(`${CATALOGUE}/catalogue/exercises/${encodeURIComponent(info.variantOf)}.json`));
      names ??= fetchText(`${CATALOGUE}/frontend/src/exercise-names/pt-BR.js`).catch(() => "");
      const pt = new RegExp(`"${info.id}":"([^"\\\\]+)"`).exec(await names)?.[1];
      const name = String(pt ?? info.name).slice(0, 80);
      e = byCode.get(String(info.id)) ?? (await create(name.charAt(0).toUpperCase() + name.slice(1), groupFor(info.bodyPart ?? "", info.target ?? "")));
    }
    cache.set(code, e.id);
    return e.id;
  };
}

export type ImportSummary = { workouts: number; updated: number; sets: number; routines: number };

export async function importBackup(userId: string, backup: InBackup): Promise<ImportSummary> {
  const link = ok<any>(await db.from("opengym_links").select("imported, routines").eq("user_id", userId).single());
  const imported: Record<string, string> = { ...link.imported };
  const routines: Record<string, { w: string; h: string }> = { ...link.routines };
  const summary: ImportSummary = { workouts: 0, updated: 0, sets: 0, routines: 0 };

  const newRoutines = backup.routines.filter((r) => routines[r.id]?.h !== sha(r));
  const newWorkouts = backup.workouts.filter((w) => imported[w.id] !== sha(w));
  if (!newRoutines.length && !newWorkouts.length) return summary;
  const resolve = await exerciseResolver(userId, backup.customs);

  // O progresso é gravado mesmo se algo falhar no meio: a próxima vez continua dali.
  try {
    for (const r of newRoutines) {
      const id = await saveRoutine(userId, r, routines[r.id]?.w ?? null, resolve);
      routines[r.id] = { w: id, h: sha(r) };
      summary.routines++;
    }
    for (const w of newWorkouts) {
      const known = w.id in imported;
      const sets = await saveWorkout(userId, w, known, routines, resolve);
      if (sets == null && !w.entries.length) continue; // sem séries: pode ser completado lá depois
      imported[w.id] = sha(w);
      if (sets == null) continue;
      summary.sets += sets;
      if (known) summary.updated++;
      else summary.workouts++;
    }
  } finally {
    await db.from("opengym_links").update({ imported, routines }).eq("user_id", userId);
  }
  return summary;
}

type Resolve = (code: string) => Promise<string>;

async function saveRoutine(userId: string, r: InRoutine, workoutId: string | null, resolve: Resolve): Promise<string> {
  let existing: any[] = [];
  if (workoutId) {
    const w = ok<any>(await db.from("workouts").select("id, workout_exercises(id, exercise_id)").eq("id", workoutId).eq("user_id", userId).maybeSingle());
    if (!w) return workoutId; // apagado no Carga: não volta
    existing = w.workout_exercises ?? [];
    ok(await db.from("workouts").update({ name: r.name, notes: r.note }).eq("id", workoutId));
  } else {
    const mine = ok<any[]>(await db.from("workouts").select("label").eq("user_id", userId)) ?? [];
    workoutId = ok<any>(await db.from("workouts").insert({
      user_id: userId, label: nextLabel(mine.map((w) => w.label)), name: r.name, notes: r.note, order_idx: mine.length,
    }).select("id").single()).id as string;
  }
  const keep = new Set<string>();
  for (const [idx, i] of r.items.entries()) {
    const exercise_id = await resolve(i.exId);
    const row = {
      workout_id: workoutId, exercise_id, order_idx: idx, target_sets: i.sets, target_reps: i.reps,
      target_weight_kg: i.weight_kg, target_rest_seconds: i.rest ?? 90, notes: i.note, group_key: i.group,
    };
    // Reaproveita a linha do mesmo exercício para não soltar as séries já feitas.
    const same = existing.find((e) => e.exercise_id === exercise_id && !keep.has(e.id));
    if (same) {
      keep.add(same.id);
      ok(await db.from("workout_exercises").update(row).eq("id", same.id));
    } else ok(await db.from("workout_exercises").insert(row));
  }
  const gone = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
  if (gone.length) ok(await db.from("workout_exercises").delete().in("id", gone));
  return workoutId;
}

/** Devolve quantas séries gravou, ou null quando o treino não precisava entrar. */
async function saveWorkout(
  userId: string, w: InWorkout, known: boolean, routines: Record<string, { w: string }>, resolve: Resolve,
): Promise<number | null> {
  const mine = ok<any>(await db.from("sessions").select("id, strava_activity_id").eq("user_id", userId).eq("source_platform", "opengym").eq("source_id", w.id).maybeSingle());
  if (known && !mine) return null; // apagado no Carga: não volta

  let workout_id = w.routineId ? (fromCargaId(w.routineId) ?? routines[w.routineId]?.w ?? null) : null;
  let items: any[] = [];
  if (workout_id) {
    const plan = /^[0-9a-f-]{36}$/i.test(workout_id)
      ? ok<any>(await db.from("workouts").select("id, workout_exercises(id, exercise_id, exercises(muscle_group))").eq("id", workout_id).eq("user_id", userId).maybeSingle())
      : null;
    workout_id = plan?.id ?? null;
    items = plan?.workout_exercises ?? [];
  }

  const start = Date.parse(w.started_at);
  const rows: any[] = [];
  for (const e of w.entries) {
    const exercise_id = await resolve(e.exId);
    const item = items.find((i) => i.exercise_id === exercise_id)?.id ?? null;
    let n = rows.filter((r) => r.exercise_id === exercise_id).length;
    for (const s of e.sets) rows.push({ ...s, exercise_id, workout_exercise_id: item, set_number: ++n });
  }
  const cardioPlan = items.length === 1 && isCardioGroup(items[0].exercises?.muscle_group ?? "");
  if (!rows.length) {
    // O relógio só cronometra o cardio: sem série marcada, vale o tempo total do treino.
    if (!cardioPlan) return null;
    rows.push({
      reps: Math.round((Date.parse(w.ended_at) - start) / 60_000), weight_kg: null, rpe: null,
      notes: "Tempo total marcado pelo relógio", exercise_id: items[0].exercise_id, workout_exercise_id: items[0].id, set_number: 1,
    });
  }
  const step = Math.max(1000, (Date.parse(w.ended_at) - start) / (rows.length + 1));
  rows.forEach((r, i) => (r.completed_at = new Date(start + step * (i + 1)).toISOString()));

  const origin = { workout_id, source_platform: "opengym", source_id: w.id };
  let sessionId: string;
  let created = false;
  if (mine) {
    sessionId = mine.id;
    // Se o Strava também tem esse treino, os horários dele (com batimentos) ficam.
    ok(await db.from("sessions").update({ ...origin, ...(mine.strava_activity_id ? {} : { started_at: w.started_at, ended_at: w.ended_at, notes: w.note, avg_hr: w.avg_hr, max_hr: w.max_hr }) }).eq("id", sessionId));
  } else {
    const near = ok<any[]>(await db.from("sessions")
      .select("id, started_at, ended_at, activity_type, source, strava_activity_id, session_sets(id)")
      .eq("user_id", userId).is("source_platform", null)
      .gte("started_at", new Date(start - 6 * 3600_000).toISOString()).lte("started_at", w.ended_at)) ?? [];
    const twins = near.filter((s) => overlap(s, w) >= 0.5);
    if (twins.some((s) => s.session_sets.length)) return null; // já registrado à mão no Carga
    const strava = twins.find((s) => s.strava_activity_id && ["musculacao", "outros", ...(cardioPlan ? ["caminhada", "corrida", "ciclismo"] : [])].includes(s.activity_type));
    if (strava) {
      sessionId = strava.id;
      ok(await db.from("sessions").update(origin).eq("id", sessionId));
    } else {
      const r = await db.from("sessions").insert({
        ...origin, user_id: userId, started_at: w.started_at, ended_at: w.ended_at,
        avg_hr: w.avg_hr, max_hr: w.max_hr,
        title: workout_id ? null : w.name, notes: w.note, source: "opengym", import_source: "opengym",
      }).select("id").single();
      if (r.error?.code === "23505") return null; // outro envio chegou primeiro
      sessionId = ok<any>(r).id;
      created = true;
    }
  }

  const old = mine ? (ok<any[]>(await db.from("session_sets").select("id").eq("session_id", sessionId)) ?? []).map((s) => s.id) : [];
  const ins = await db.from("session_sets").insert(rows.map((r) => ({ ...r, session_id: sessionId })));
  if (ins.error) {
    if (created) await db.from("sessions").delete().eq("id", sessionId);
    throw new Error(ins.error.message);
  }
  if (old.length) ok(await db.from("session_sets").delete().in("id", old));
  return rows.length;
}
