export type HistorySet = {
  exercise_id: string;
  session_id: string;
  completed_at: string;
  set_number?: number | null;
  weight_kg?: number | null;
  reps?: number | null;
};
export type LastReference<T> = { date: string; sets: T[] };

/**
 * Última sessão em que cada exercício foi feito, em qualquer treino.
 * Espera as séries da mais nova para a mais antiga.
 */
export function lastSessionByExercise<T extends HistorySet>(rows: T[]): Map<string, LastReference<T>> {
  const map = new Map<string, LastReference<T>>();
  for (const r of rows) {
    const cur = map.get(r.exercise_id);
    if (!cur) map.set(r.exercise_id, { date: r.completed_at, sets: [r] });
    else if (cur.sets[0].session_id === r.session_id) cur.sets.push(r);
  }
  for (const v of map.values()) {
    v.sets.sort(
      (a, b) =>
        (a.set_number ?? 0) - (b.set_number ?? 0) || String(a.completed_at).localeCompare(String(b.completed_at)),
    );
  }
  return map;
}
