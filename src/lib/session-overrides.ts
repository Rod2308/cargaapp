/**
 * Ajustes que valem só para o treino em andamento (tirar ou trocar um exercício).
 * Ficam no aparelho, por sessão, e nunca alteram o plano salvo.
 */
export type SessionOverrides = {
  /** Itens do plano tirados desta sessão. */
  hidden: string[];
  /** itemId → exercício substituto nesta sessão. */
  swaps: Record<string, { id: string; name: string; [key: string]: unknown }>;
};

const key = (sessionId: string) => `carga.session.overrides.${sessionId}`;
const empty = (): SessionOverrides => ({ hidden: [], swaps: {} });

export function loadOverrides(sessionId: string): SessionOverrides {
  try {
    const raw = JSON.parse(localStorage.getItem(key(sessionId)) ?? "null");
    return raw ? { hidden: raw.hidden ?? [], swaps: raw.swaps ?? {} } : empty();
  } catch {
    return empty();
  }
}

export function saveOverrides(sessionId: string, value: SessionOverrides) {
  try {
    localStorage.setItem(key(sessionId), JSON.stringify(value));
  } catch {
    /* armazenamento indisponível: o ajuste vale até recarregar */
  }
}

export function applyOverrides<T extends { id: string; exercise_id: string }>(
  items: T[],
  { hidden, swaps }: SessionOverrides,
): T[] {
  return items
    .filter((it) => !hidden.includes(it.id))
    .map((it) => {
      const sub = swaps[it.id];
      // A carga alvo era do exercício original e não serve para o substituto.
      return sub ? { ...it, exercise_id: sub.id, exercises: sub, target_weight_kg: null } : it;
    });
}
