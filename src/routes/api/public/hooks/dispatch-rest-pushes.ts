import { createFileRoute } from "@tanstack/react-router";

// Avisa o fim do descanso. O pg_cron confere a cada 5 segundos, dentro do banco,
// e só chama esta rota quando há algum descanso vencendo.
export const Route = createFileRoute("/api/public/hooks/dispatch-rest-pushes")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { isAuthorizedCronRequest, cronUnauthorized } = await import("@/lib/cron-auth.server");
        if (!isAuthorizedCronRequest(request)) return cronUnauthorized();

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { configureWebPush, sendToUser } = await import("@/lib/push-send.server");
        if (!configureWebPush()) return Response.json({ error: "VAPID keys missing" }, { status: 500 });

        const now = Date.now();
        // Reserva os avisos antes de enviar: marcar e devolver numa só operação
        // impede que duas passadas seguidas mandem o mesmo aviso.
        const { data: due, error } = await supabaseAdmin
          .from("rest_push_schedules")
          .update({ sent_at: new Date(now).toISOString() })
          .is("sent_at", null)
          .lte("fire_at", new Date(now + 3000).toISOString())
          .gte("fire_at", new Date(now - 5 * 60 * 1000).toISOString())
          .select("id, user_id, title, body, fire_at");
        if (error) return Response.json({ error: error.message }, { status: 500 });

        // Um único aviso por pessoa, mesmo que o descanso tenha sido agendado em dobro.
        const byUser = new Map((due ?? []).map((row) => [row.user_id, row]));
        let sent = 0;
        await Promise.all(
          [...byUser.values()].map(async (row) => {
            const payload = JSON.stringify({
              title: row.title,
              body: row.body,
              tag: "rest-timer",
              data: { type: "rest-finished", scheduleId: row.id, fireAt: Date.parse(row.fire_at), url: "/app" },
            });
            // Sem `topic`: a Apple só aceita base64 válido e recusava "resttimer"
            // (BadWebPushTopic). A `tag` já substitui o aviso anterior na tela.
            const result = await sendToUser(row.user_id, payload, { TTL: 300, urgency: "high" });
            sent += result.sent;
            // Falha passageira: devolve à fila para a próxima passada.
            if (result.sent === 0 && result.retryable > 0) {
              await supabaseAdmin.from("rest_push_schedules").update({ sent_at: null }).eq("id", row.id);
            }
          }),
        );

        await supabaseAdmin
          .from("rest_push_schedules")
          .delete()
          .lt("fire_at", new Date(now - 24 * 60 * 60 * 1000).toISOString());

        return Response.json({ processed: due?.length ?? 0, sent });
      },
    },
  },
});
