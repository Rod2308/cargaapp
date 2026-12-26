/**
 * Última sessão que conta para a rotação A, B, C. Treinos avulsos (cardio com
 * ícone no lugar da letra) não podem reiniciar a rotação da musculação.
 */
export function ultimaSessaoDaRotina<T extends { workouts?: { label: string | null } | null }>(sessoes: T[]): T | null {
  return sessoes.find((s) => /^[A-Z]$/i.test((s.workouts?.label ?? "").trim())) ?? sessoes[0] ?? null;
}
