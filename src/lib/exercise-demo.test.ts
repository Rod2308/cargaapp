import { describe, expect, it } from "vitest";
import { hasDemo, videoSearchUrl } from "./exercise-demo";

describe("exercise-demo", () => {
  it("ignora ausência de mídia e o ícone genérico", () => {
    expect(hasDemo(null)).toBe(false);
    expect(hasDemo("/sport-icon.svg")).toBe(false);
    expect(hasDemo("https://x/a.gif")).toBe(true);
  });
  it("codifica o nome na busca de vídeo", () => {
    const url = new URL(videoSearchUrl("Crucifixo + voador & cia"));
    expect(url.searchParams.get("search_query")).toContain("Crucifixo + voador & cia");
  });
});
