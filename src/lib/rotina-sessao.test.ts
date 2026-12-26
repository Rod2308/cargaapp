import { expect, it } from "vitest";
import { ultimaSessaoDaRotina } from "./rotina-sessao";
import { proximoNaRotina } from "./daily-suggestion";

it("cardio avulso não reinicia nem entra na rotação", () => {
  const w = (id: string, label: string) => ({ id, label, name: id });
  const ultima = ultimaSessaoDaRotina([
    { workout_id: "cardio", workouts: { label: "🏃" } },
    { workout_id: "g", workouts: { label: "G" } },
  ]);
  expect(ultima?.workout_id).toBe("g");
  expect(proximoNaRotina([w("f", "F"), w("g", "G"), w("h", "H"), w("cardio", "🏃")], ultima!.workout_id)?.id).toBe("h");
  expect(ultimaSessaoDaRotina([])).toBeNull();
});
