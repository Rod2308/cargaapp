import webpush, { type RequestOptions } from "web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export function configureWebPush(): boolean {
  const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  if (!VAPID_SUBJECT || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return true;
}

/** Inscrição que nunca mais vai funcionar: expirada, ou criada com outra chave VAPID. */
export function isDeadSubscription(statusCode: number | undefined, body: string): boolean {
  if (statusCode === 404 || statusCode === 410) return true;
  return (
    /VapidPkHashMismatch/i.test(body) ||
    (statusCode === 403 && /do not correspond to the credentials/i.test(body))
  );
}

/** Envia para todos os aparelhos do usuário, em paralelo, e remove os que não valem mais. */
export async function sendToUser(userId: string, payload: string, options: RequestOptions) {
  const { data: subs, error } = await supabaseAdmin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);

  let sent = 0;
  let retryable = 0;
  await Promise.all(
    (subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { timeout: 8000, ...options },
        );
        sent++;
      } catch (err: unknown) {
        const { statusCode, body, message } = err as { statusCode?: number; body?: string; message?: string };
        if (isDeadSubscription(statusCode, body ?? "")) {
          await supabaseAdmin.from("push_subscriptions").delete().eq("id", s.id);
        } else {
          retryable++;
          console.error("[push] envio falhou", { statusCode, message: body || message });
        }
      }
    }),
  );
  return { sent, retryable };
}
