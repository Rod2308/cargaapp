import { createFileRoute } from "@tanstack/react-router";

// Envia a fila `push_outbox` (mensagens, grupos e lembretes). Chamado pelo pg_cron
// apenas quando há itens pendentes.
export const Route = createFileRoute("/api/public/hooks/dispatch-push-outbox")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { isAuthorizedCronRequest, cronUnauthorized } = await import("@/lib/cron-auth.server");
        if (!isAuthorizedCronRequest(request)) return cronUnauthorized();

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { configureWebPush, sendToUser } = await import("@/lib/push-send.server");
        if (!configureWebPush()) return Response.json({ error: "VAPID keys missing" }, { status: 500 });

        const now = Date.now();
        const { data: due, error } = await supabaseAdmin
          .from("push_outbox")
          .update({ sent_at: new Date(now).toISOString() })
          .is("sent_at", null)
          .lte("fire_at", new Date(now).toISOString())
          .select("id, user_id, title, body, url, tag");
        if (error) return Response.json({ error: error.message }, { status: 500 });

        let sent = 0;
        for (const row of due ?? []) {
          const payload = JSON.stringify({
            title: row.title,
            body: row.body,
            tag: row.tag ?? `outbox:${row.id}`,
            data: { url: row.url ?? "/app", outboxId: row.id },
          });
          const result = await sendToUser(row.user_id, payload, { TTL: 60 * 60 * 24, urgency: "high" });
          sent += result.sent;
          if (result.sent === 0 && result.retryable > 0) {
            await supabaseAdmin.from("push_outbox").update({ sent_at: null }).eq("id", row.id);
          }
        }

        await supabaseAdmin
          .from("push_outbox")
          .delete()
          .lt("fire_at", new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString());

        return Response.json({ processed: due?.length ?? 0, sent });
      },
    },
  },
});
