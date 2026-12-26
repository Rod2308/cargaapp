/** Passo a passo do cardio. Cada linha é uma etapa; o texto antes de ":" vira destaque. */
export function CardioInstructions({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <div className="mt-3 rounded-lg border border-border bg-background p-3">
      <p className="text-sm font-semibold">Como fazer</p>
      <ul className="mt-2 space-y-2">
        {lines.map((line, i) => {
          const m = line.match(/^([^:]{2,40}):\s+(.+)$/);
          return (
            <li key={i} className="text-sm leading-snug">
              {m ? (
                <>
                  <span className="font-semibold">{m[1]}:</span> {m[2]}
                </>
              ) : (
                line
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
