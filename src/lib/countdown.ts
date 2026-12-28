/** Segundos que faltam até `deadline`. Usa o relógio, então continua certo após a tela bloquear. */
export function secondsLeft(deadline: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
