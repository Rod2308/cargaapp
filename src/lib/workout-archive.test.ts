import { describe, expect, it } from "vitest";
import { splitWorkouts, summarizeLoads, type LoggedSet } from "./workout-archive";

describe("splitWorkouts", () => {
  it("trata archived_at nulo ou ausente como atual", () => {
    const { current, old } = splitWorkouts([
      { id: "a", archived_at: null },
      { id: "b" },
      { id: "c", archived_at: "2026-12-01T00:00:00Z" },
    ]);
    expect(current.map((w) => w.id)).toEqual(["a", "b"]);
    expect(old.map((w) => w.id)).toEqual(["c"]);
  });

  it("ordena antigos pelo arquivamento e mantém a ordem dentro do mesmo grupo", () => {
    const { old } = splitWorkouts([
      { id: "a", archived_at: "2026-01-01T00:00:00Z" },
      { id: "b", archived_at: "2026-12-01T00:00:00Z" },
      { id: "c", archived_at: "2026-12-01T00:00:00Z" },
    ]);
    expect(old.map((w) => w.id)).toEqual(["b", "c", "a"]);
  });
});

describe("summarizeLoads", () => {
  const set = (session_id: string, completed_at: string, weight_kg: number | null, reps: number): LoggedSet => ({
    exercise_id: "e1", session_id, completed_at, weight_kg, reps, exercises: { name: "Supino" },
  });

  it("usa a série mais pesada da última sessão e o recorde de todas", () => {
    const [load] = summarizeLoads([
      set("s2", "2026-12-02T10:10:00Z", 14, 10),
      set("s2", "2026-12-02T10:05:00Z", 16, 8),
      set("s1", "2026-11-01T10:00:00Z", 20, 5),
    ]);
    expect(load.last).toEqual({ weight: 16, reps: 8 });
    expect(load.best).toBe(20);
    expect(load.lastDate).toBe("2026-12-02T10:10:00Z");
  });

  it("aceita exercício sem carga", () => {
    expect(summarizeLoads([set("s1", "2026-11-01T10:00:00Z", null, 15)])[0].best).toBeNull();
  });
});
