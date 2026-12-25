/** Há mídia do próprio exercício? O ícone genérico de esporte não conta. */
export function hasDemo(url?: string | null): url is string {
  return !!url && !url.endsWith("/sport-icon.svg");
}

/** Busca de vídeo de execução: funciona para qualquer exercício, inclusive os criados pelo usuário. */
export function videoSearchUrl(name: string): string {
  const query = `como fazer ${name.trim()} execução correta academia`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}
