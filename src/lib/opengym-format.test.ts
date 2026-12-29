import { describe, expect, it } from "vitest";
import {
  assignIds, buildOpenGymState, cargaId, groupFor, isBackupFile, CARGA_FILE, nextLabel, overlap, readOpenGymBackup,
  type CargaPlan, type CargaSession,
} from "./opengym-format";
import { openGymIdFor } from "./opengym-map";

const leg = { id: "e-leg", name: "Leg press 45", muscle_group: "Pernas" };
const lat = { id: "e-lat", name: "Elevação lateral", muscle_group: "Ombros" };
const lat2 = { id: "e-lat2", name: "Elevação lateral em pé + sentado", muscle_group: "Ombros" };
const walk = { id: "e-walk", name: "Esteira", muscle_group: "Esportes" };
const item = { target_sets: 3, target_rest_seconds: 90, target_weight_kg: null, notes: null, group_key: null };
const plans: CargaPlan[] = [
  { id: "p1", label: "H", name: "Pernas", notes: null, items: [{ ...item, exercise: leg, target_reps: "10-12" }, { ...item, exercise: lat, target_reps: "15" }] },
  { id: "p2", label: "🏃", name: "Cardio", notes: null, items: [{ ...item, exercise: walk, target_sets: 1, target_reps: "35 min" }] },
];
const sessions: CargaSession[] = [
  {
    id: "s1", workout_id: "p1", title: null, notes: null, started_at: "2026-12-26T14:52:00Z", ended_at: "2026-12-26T15:30:00Z", opengym_id: null,
    sets: [
      { exercise: leg, reps: 10, weight_kg: 120, rpe: 8, notes: null },
      { exercise: leg, reps: 8, weight_kg: 140, rpe: null, notes: null },
      { exercise: lat2, reps: 12, weight_kg: 12, rpe: null, notes: null },
    ],
  },
];
const build = (base: any = null) => buildOpenGymState({ plans, sessions, base, now: 1000 });

describe("Carga → openGym", () => {
  it("usa o código da biblioteca e não junta dois exercícios no mesmo código", () => {
    const ids = assignIds([leg, lat, lat2]);
    expect(ids.get("e-leg")).toBe("0739");
    expect(ids.get("e-lat")).toBe("0334");
    expect(ids.get("e-lat2")).toBe(cargaId("e-lat2"));
  });
  it("leva fichas com faixa de repetições, descanso, última carga e cardio", () => {
    const s = build();
    expect(s.routines[0]).toMatchObject({ id: "carga-p1", name: "H · Pernas" });
    expect(s.routines[0].ex[0]).toMatchObject({ id: "0739", sets: 3, reps: 12, repsMin: 10, weight: 140, restSec: 90 });
    expect(s.routines[1].ex[0]).toMatchObject({ mode: "cardio", min: 35, restOff: true });
  });
  it("leva o histórico com volume e recorde", () => {
    const s = build();
    expect(s.workouts).toHaveLength(1);
    expect(s.workouts[0]).toMatchObject({ id: "carga-s1", d: "2026-12-26", routineId: "carga-p1", vol: 120 * 10 + 140 * 8 + 144 });
    expect(s.exWeights["0739"]).toEqual({ w: 140, d: "2026-12-26" });
    expect(s.customEx[0]).toMatchObject({ id: "carga-e-lat2", n: lat2.name });
  });
  it("preserva o que já estava no backup e não duplica ao repetir", () => {
    const base: any = { ...build(), theme: "light", routines: [{ id: "meu", name: "Meu", ex: [] }, { id: "carga-velho", name: "x", ex: [] }] };
    base.workouts = [...base.workouts, { id: "w9", d: "2026-12-27", start: 5, entries: [] }];
    const s = build(base);
    expect(s.theme).toBe("light");
    expect(s.workouts.map((w: any) => w.id)).toEqual(["carga-s1", "w9"]);
    expect(s.routines.map((r: any) => r.id)).toEqual(["carga-p1", "carga-p2", "meu"]);
  });
  it("converte para libras quando o openGym está em lb", () => {
    expect(build({ unit: "lb" }).workouts[0].entries[0].sets[0].w).toBe(264.6);
  });
});

describe("openGym → Carga", () => {
  const start = Date.parse("2026-12-29T15:00:00Z");
  const doc = (sets: any[], extra = {}) => ({ unit: "kg", workouts: [{ id: "w1", d: "2026-12-29", start, end: start + 3600_000, routineId: "carga-p1", name: "H", entries: [{ id: "0739", sets }], ...extra }] });
  const sets = (s: any[], extra = {}) => readOpenGymBackup({ ...doc(s), ...extra }).workouts[0]?.entries[0].sets;

  it("ignora o que nasceu no Carga", () => {
    const r = readOpenGymBackup(build());
    expect(r.workouts).toEqual([]);
    expect(r.routines).toEqual([]);
  });
  it("traz só séries concluídas, sem aquecimento", () => {
    expect(sets([{ w: 60, r: 12, done: true, phase: "warmup" }, { w: 140, r: 10, done: true, rir: 2 }, { w: 140, r: 9, done: false }]))
      .toEqual([{ reps: 10, weight_kg: 140, rpe: 8, notes: null }]);
  });
  it("lê unilateral, drop e cardio", () => {
    expect(sets([{ sides: { L: { w: 10, r: 8, done: true }, R: { w: 10, r: 10, done: true } } }])![0]).toMatchObject({ reps: 8, weight_kg: 10 });
    expect(sets([{ w: 50, r: 10, done: true, type: "dropset", drops: [{ w: 30, r: 8 }] }])![0].notes).toBe("Drop: 30 kg × 8");
    expect(sets([{ min: 20, speed: 6, incline: 8, done: true }])![0]).toEqual({ reps: 20, weight_kg: null, rpe: null, notes: "Distância: 2 km · Velocidade: 6 km/h · Inclinação: 8%" });
  });
  it("mantém o cardio só cronometrado pelo relógio, com batimentos", () => {
    const w = { ...doc([]).workouts[0], entries: [], hr: { avg: 129.4, max: 139 } };
    expect(readOpenGymBackup({ workouts: [w] }).workouts[0]).toMatchObject({ entries: [], avg_hr: 129, max_hr: 139, routineId: "carga-p1" });
    expect(readOpenGymBackup({ workouts: [{ ...w, end: start + 60_000 }] }).workouts).toEqual([]);
    expect(readOpenGymBackup({ workouts: [{ ...w, routineId: undefined }] }).workouts).toEqual([]);
  });
  it("converte libras e descarta treino vazio ou quebrado", () => {
    expect(sets([{ w: 100, r: 5, done: true }], { unit: "lb" })![0].weight_kg).toBe(45.36);
    expect(readOpenGymBackup({ workouts: [null, {}, { id: "x", entries: null }, ...doc([{ w: 1, r: 1, done: false }], { routineId: null }).workouts] as any }).workouts).toEqual([]);
  });
});

it("apoio: nomes, rótulo, sobreposição e grupos", () => {
  expect(isBackupFile(CARGA_FILE)).toBe(true);
  expect(isBackupFile("../x.json")).toBe(false);
  expect(openGymIdFor("LEG PRESS 45")).toBe("0739");
  expect(nextLabel(["A", "b", "🏃"])).toBe("C");
  expect(groupFor("upper arms", "triceps")).toBe("Tríceps");
  const s = { started_at: "2026-12-26T14:00:00Z", ended_at: "2026-12-26T15:00:00Z" };
  expect(overlap(s, { started_at: "2026-12-26T14:10:00Z", ended_at: "2026-12-26T14:55:00Z" })).toBe(1);
  expect(overlap(s, { started_at: "2026-12-26T15:10:00Z", ended_at: "2026-12-26T15:50:00Z" })).toBe(0);
});
