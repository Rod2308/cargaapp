import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Link } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { summarizeLoads, type LoggedSet } from "@/lib/workout-archive";

const kg = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("pt-BR")} kg`);

/** Cargas registradas em um treino antigo, inclusive de exercícios já removidos dele. */
export function OldWorkoutLoads({ workoutId }: { workoutId: string }) {
  const { data: loads = [], isLoading, isError } = useQuery({
    queryKey: ["workout-loads", workoutId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("session_sets")
        .select("exercise_id, session_id, weight_kg, reps, completed_at, exercises(name), sessions!inner(workout_id)")
        .eq("sessions.workout_id", workoutId)
        .order("completed_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return summarizeLoads((data ?? []) as unknown as LoggedSet[]);
    },
  });

  if (isLoading) return <p className="text-xs text-muted-foreground">Carregando cargas...</p>;
  if (isError) return <p className="text-xs text-destructive">Não foi possível carregar as cargas.</p>;
  if (loads.length === 0) {
    return <p className="text-xs text-muted-foreground">Nenhuma carga registrada neste treino.</p>;
  }
  return (
    <div>
      <ul className="divide-y divide-border">
        {loads.map((l) => (
          <li key={l.exerciseId} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium leading-snug">{l.name}</p>
              <p className="text-xs text-muted-foreground">
                Última vez em {format(new Date(l.lastDate), "dd/MM/yyyy")}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-semibold tabular-nums">
                {kg(l.last.weight)}
                {l.last.reps != null && ` × ${l.last.reps}`}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">Máx. {kg(l.best)}</p>
            </div>
          </li>
        ))}
      </ul>
      <Link to="/app/historico" className="mt-2 inline-block text-xs font-semibold underline underline-offset-4">
        Ver histórico completo
      </Link>
    </div>
  );
}
