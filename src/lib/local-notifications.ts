import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

const REST_CHANNEL_ID = "rest-timer";

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Solicita permissão para notificações locais nativas ou do navegador. */
export async function requestNotificationPermission(): Promise<
  "granted" | "denied" | "unsupported"
> {
  try {
    if (isNativePlatform()) {
      await ensureRestChannel();
      const res = await LocalNotifications.requestPermissions();
      return res.display === "granted" ? "granted" : "denied";
    }
  } catch (err) {
    console.warn("[notifications] native permission error", err);
  }
  // Fallback web: Notification API do navegador.
  if (typeof window !== "undefined" && "Notification" in window) {
    try {
      const res = await Notification.requestPermission();
      return res === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  return "unsupported";
}

export async function checkNotificationPermission(): Promise<
  "granted" | "denied" | "default" | "unsupported"
> {
  try {
    if (isNativePlatform()) {
      const res = await LocalNotifications.checkPermissions();
      if (res.display === "granted") return "granted";
      if (res.display === "denied") return "denied";
      return "default";
    }
  } catch {}
  if (typeof window !== "undefined" && "Notification" in window) {
    return Notification.permission;
  }
  return "unsupported";
}

const REST_NOTIF_ID = 777001;
let webTimeoutId: ReturnType<typeof setTimeout> | null = null;

/**
 * Agenda uma notificação local para o momento em que o descanso termina.
 * Nativo (Capacitor): funciona com app minimizado ou tela bloqueada.
 * Web: usa setTimeout + Notification/ServiceWorker.showNotification — funciona
 * enquanto a aba não é descartada pelo SO.
 */
export async function scheduleRestFinishedNotification(
  seconds: number,
  exerciseName?: string,
): Promise<void> {
  const ms = Math.max(1, seconds) * 1000;
  const when = new Date(Date.now() + ms);
  const body = exerciseName
    ? `Hora de iniciar a próxima série de ${exerciseName}.`
    : "Hora de iniciar a próxima série.";

  if (isNativePlatform()) {
    try {
      await ensureRestChannel();
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== "granted") return;
      await ensureExactAlarmPermissionIfAvailable();
      await cancelRestNotification();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: REST_NOTIF_ID,
            title: "Descanso acabou!",
            body: `${body} 💪`,
            schedule: { at: when, allowWhileIdle: true },
            smallIcon: "ic_stat_rest_timer",
            sound: "default",
            channelId: REST_CHANNEL_ID,
            autoCancel: true,
          },
        ],
      });
    } catch (err) {
      console.warn("[notifications] schedule error", err);
    }
    return;
  }

  // Fallback web
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  cancelWebRestNotification();

  pendingWebAlarm = { fireAt: when.getTime(), body };

  // 1) Alarme dentro do service worker: dispara na hora exata, funciona
  //    offline e sobrevive à aba sendo colocada em segundo plano.
  void postToServiceWorker({
    type: "rest-schedule",
    fireAt: when.getTime(),
    title: "Descanso acabou! 💪",
    body,
  });

  // 2) Mantém o service worker acordado enquanto o descanso corre: no celular
  //    ele é encerrado após poucos segundos parado, e o ping faz com que ele
  //    reavalie o alarme persistido em disco.
  startHeartbeat();
  bindForegroundRecovery();
  void requestBackgroundSync();

  // 3) Rede de segurança na própria página (caso não haja service worker).
  webTimeoutId = setTimeout(() => {
    webTimeoutId = null;
    // Página que estava congelada (tela bloqueada) acorda atrasada: o servidor
    // já avisou na hora certa, então não repetimos.
    if (Date.now() - when.getTime() > 3000) return;
    void showWebRestNotification(body);
  }, ms);
}

let pendingWebAlarm: { fireAt: number; body: string } | null = null;
let heartbeatId: ReturnType<typeof setInterval> | null = null;
let foregroundBound = false;

function startHeartbeat(): void {
  stopHeartbeat();
  heartbeatId = setInterval(() => {
    if (!pendingWebAlarm) {
      stopHeartbeat();
      return;
    }
    if (pendingWebAlarm.fireAt <= Date.now() - 60_000) {
      // Já passou bastante: nada mais a manter vivo.
      pendingWebAlarm = null;
      stopHeartbeat();
      return;
    }
    void postToServiceWorker({ type: "rest-ping" });
  }, 8000);
}

function stopHeartbeat(): void {
  if (heartbeatId !== null) {
    clearInterval(heartbeatId);
    heartbeatId = null;
  }
}

/**
 * Em celulares a aba costuma ser congelada em segundo plano, o que atrasa o
 * setTimeout da página. Ao voltar ao primeiro plano conferimos se o descanso
 * já venceu e encerramos o alarme local.
 */
function bindForegroundRecovery(): void {
  if (foregroundBound || typeof document === "undefined") return;
  foregroundBound = true;
  const check = () => {
    if (document.visibilityState !== "visible") return;
    void postToServiceWorker({ type: "rest-ping" });
    const alarm = pendingWebAlarm;
    if (!alarm) return;
    const late = Date.now() - alarm.fireAt;
    if (late >= 0) {
      // A pessoa já está com o app aberto e o cronômetro mostra o fim.
      pendingWebAlarm = null;
      stopHeartbeat();
    }
  };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
}

async function requestBackgroundSync(): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const reg = (await navigator.serviceWorker.getRegistration("/")) as
      | (ServiceWorkerRegistration & { sync?: { register: (t: string) => Promise<void> } })
      | undefined;
    await reg?.sync?.register("rest-alarm");
  } catch {
    // Background Sync não é suportado em todos os navegadores (iOS).
  }
}


async function postToServiceWorker(message: Record<string, unknown>): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const reg =
      (await navigator.serviceWorker.getRegistration("/")) ??
      (await navigator.serviceWorker.getRegistration());
    const target = reg?.active ?? navigator.serviceWorker.controller;
    if (!target) return;
    target.postMessage(message);
  } catch (err) {
    console.warn("[notifications] sw message error", err);
  }
}

async function showWebRestNotification(body: string): Promise<void> {
  const title = "Descanso acabou! 💪";
  const options: NotificationOptions = {
    body,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: "rest-timer",
    requireInteraction: true,
    silent: false,
  };
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        // Se o próprio SW já mostrou o aviso, não duplica.
        const shown = await reg.getNotifications({ tag: "rest-timer" });
        if (shown.length > 0) return;
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch (err) {
    console.warn("[notifications] web show error", err);
  }
}

function cancelWebRestNotification(): void {
  if (webTimeoutId !== null) {
    clearTimeout(webTimeoutId);
    webTimeoutId = null;
  }
  pendingWebAlarm = null;
  stopHeartbeat();
  void postToServiceWorker({ type: "rest-cancel" });

  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg) return;
      void reg.getNotifications({ tag: "rest-timer" }).then((list) => {
        list.forEach((n) => n.close());
      });
    });
  }
}

async function ensureExactAlarmPermissionIfAvailable(): Promise<void> {
  try {
    const native = LocalNotifications as typeof LocalNotifications & {
      checkExactNotificationSetting?: () => Promise<{ exact_alarm?: string }>;
    };
    await native.checkExactNotificationSetting?.();
  } catch {
    // Android pode negar alarmes exatos; neste caso o plugin ainda agenda a
    // notificação local, apenas sem garantir precisão absoluta no modo Doze.
  }
}

export async function cancelRestNotification(): Promise<void> {
  if (isNativePlatform()) {
    try {
      await LocalNotifications.cancel({
        notifications: [{ id: REST_NOTIF_ID }],
      });
    } catch {}
    return;
  }
  cancelWebRestNotification();
}

let channelEnsured = false;
export async function ensureRestChannel(): Promise<void> {
  if (!isNativePlatform() || channelEnsured) return;
  try {
    await LocalNotifications.createChannel({
      id: REST_CHANNEL_ID,
      name: "Descanso entre séries",
      description: "Avisa quando o tempo de descanso acaba",
      importance: 5,
      visibility: 1,
      vibration: true,
    });
    channelEnsured = true;
  } catch {}
}
