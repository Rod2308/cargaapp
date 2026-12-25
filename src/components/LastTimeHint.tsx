import { History as HistoryIcon } from "lucide-react";
import type { HistorySet, LastReference } from "@/lib/last-loads";

function formatSet(s: HistorySet): string {
  const reps = s.reps != null ? `${s.reps}` : "?";
  return s.weight_kg != null ? `${Number(s.weight_kg).toLocaleString("pt-BR")} kg × ${reps}` : `${reps} reps`;
}

/** Mostra o que foi feito na última vez neste exercício, em qualquer treino. */
export function LastTimeHint({ reference }: { reference: LastReference<HistorySet> }) {
  const when = new Date(reference.date).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg bg-secondary/50 px-2.5 py-1.5 text-xs text-muted-foreground">
      <HistoryIcon className="size-3.5 shrink-0" />
      <span className="font-medium">Última vez ({when}):</span>
      {reference.sets.map((s, i) => (
        <span key={i} className="rounded bg-background/70 px-1.5 py-0.5">
          {i + 1}ª {formatSet(s)}
        </span>
      ))}
    </p>
  );
}
