import { beforeEach, describe, expect, it } from "vitest";
import { applyOverrides, loadOverrides, saveOverrides } from "./session-overrides";
import { lastSessionByExercise } from "./last-loads";

const items = [
  { id: "i1", exercise_id: "leg", target_weight_kg: 60, exercises: { name: "Leg press" } },
  { id: "i2", exercise_id: "stiff", target_weight_kg: 30, exercises: { name: "Stiff" } },
];

describe("session-overrides", () => {
  beforeEach(() => localStorage.clear());

  it("tira e troca só na sessão, sem alterar o plano recebido", () => {
    const before = structuredClone(items);
    const out = applyOverrides(items, { hidden: ["i2"], swaps: { i1: { id: "smith", name: "Smith" } } });
    expect(out).toEqual([
      { id: "i1", exercise_id: "smith", target_weight_kg: null, exercises: { id: "smith", name: "Smith" } },
    ]);
    expect(items).toEqual(before);
  });

  it("guarda por sessão e tolera conteúdo inválido", () => {
    saveOverrides("s1", { hidden: ["i1"], swaps: {} });
    expect(loadOverrides("s1").hidden).toEqual(["i1"]);
    expect(loadOverrides("s2").hidden).toEqual([]);
    localStorage.setItem("carga.session.overrides.s1", "{quebrado");
    expect(loadOverrides("s1")).toEqual({ hidden: [], swaps: {} });
  });
});

describe("lastSessionByExercise", () => {
  it("usa só a sessão mais recente e ordena as séries", () => {
    const row = (session_id: string, completed_at: string, set_number: number) => ({ exercise_id: "leg", session_id, completed_at, set_number });
    const ref = lastSessionByExercise([row("b", "2026-09-01T10:05", 2), row("b", "2026-09-01T10:00", 1), row("a", "2026-07-01T10:00", 1)]).get("leg")!;
    expect(ref.sets.map((s) => [s.session_id, s.set_number])).toEqual([["b", 1], ["b", 2]]);
  });
});
