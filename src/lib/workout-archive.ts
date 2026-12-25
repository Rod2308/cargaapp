/**
 * Separação entre treinos atuais e antigos (arquivados).
 * `archived_at` ausente (cache antigo) ou nulo = treino atual.
 */
export type Archivable = { archived_at?: string | null };

export function isArchived(w: Archivable): boolean {
  return !!w.archived_at;
}

export function splitWorkouts<T extends Archivable>(workouts: T[]): { current: T[]; old: T[] } {
  return {
    current: workouts.filter((w) => !isArchived(w)),
    // Arquivados mais recentemente primeiro; o sort estável mantém A, B, C.
    old: workouts
      .filter(isArchived)
      .sort((a, b) => Date.parse(b.archived_at!) - Date.parse(a.archived_at!)),
  };
}

export type LoggedSet = {
  exercise_id: string;
  weight_kg: number | null;
  reps: number | null;
  completed_at: string;
  session_id: string;
  exercises: { name: string } | null;
};

export type ExerciseLoad = {
  exerciseId: string;
  name: string;
  lastDate: string;
  /** Série mais pesada da última sessão em que o exercício foi feito. */
  last: { weight: number | null; reps: number | null };
  /** Maior carga já registrada nesse treino. */
  best: number | null;
};

/** Resume as cargas usadas por exercício. Espera as séries da mais nova para a mais antiga. */
export function summarizeLoads(sets: LoggedSet[]): ExerciseLoad[] {
  const byExercise = new Map<string, ExerciseLoad & { sessionId: string }>();
  for (const s of sets) {
    const weight = s.weight_kg == null ? null : Number(s.weight_kg);
    const cur = byExercise.get(s.exercise_id);
    if (!cur) {
      byExercise.set(s.exercise_id, {
        exerciseId: s.exercise_id,
        name: s.exercises?.name ?? "Exercício",
        lastDate: s.completed_at,
        last: { weight, reps: s.reps },
        best: weight,
        sessionId: s.session_id,
      });
      continue;
    }
    if (weight != null && (cur.best == null || weight > cur.best)) cur.best = weight;
    if (s.session_id === cur.sessionId && (weight ?? -1) > (cur.last.weight ?? -1)) {
      cur.last = { weight, reps: s.reps };
    }
  }
  return [...byExercise.values()].map(({ sessionId: _sessionId, ...load }) => load);
}
