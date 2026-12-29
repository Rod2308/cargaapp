import { createFileRoute } from "@tanstack/react-router";

// Pasta WebDAV para o backup do openGym (Ajustes → Integrações → Backup WebDAV).
// Ele só usa GET, PUT e DELETE. Cada backup recebido traz os treinos feitos para o Carga.
const MAX = 4_000_000;

async function handle(request: Request, path: string | undefined): Promise<Response> {
  const { INDEX_FILE, CARGA_FILE, isBackupFile } = await import("@/lib/opengym-format");
  const sync = await import("@/lib/opengym-sync.server");
  const text = (status: number, body: string | null = null) =>
    new Response(body, { status, headers: { "Cache-Control": "no-store" } });

  const userId = await sync.userFromBasicAuth(request.headers.get("authorization"));
  if (!userId) return text(401, "Senha inválida");
  const name = decodeURIComponent(path ?? "").replace(/\/+$/, "");
  const json = (body: string) =>
    new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

  try {
    if (name === INDEX_FILE) {
      if (request.method === "GET") return json(JSON.stringify(await sync.listFiles(userId)));
      return text(204); // a lista é montada aqui; a que ele manda não é necessária
    }
    if (!isBackupFile(name)) return text(404);
    if (request.method === "GET") {
      const file = await sync.readFile(userId, name);
      return file == null ? text(404) : json(file);
    }
    if (name === CARGA_FILE) return text(204);
    if (request.method === "DELETE") {
      await sync.deleteFile(userId, name);
      return text(204);
    }
    const body = await request.text();
    if (body.length > MAX) return text(413);
    let doc: unknown;
    try {
      doc = JSON.parse(body);
    } catch {
      return text(400, "JSON inválido");
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return text(400, "Não é um backup do openGym");
    await sync.saveBackup(userId, name, body);
    return text(201);
  } catch (e) {
    console.error("[opengym]", request.method, name, e);
    return text(500, "Falha ao sincronizar");
  }
}

export const Route = createFileRoute("/api/public/opengym/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => handle(request, params._splat),
      PUT: ({ request, params }) => handle(request, params._splat),
      DELETE: ({ request, params }) => handle(request, params._splat),
    },
  },
});
