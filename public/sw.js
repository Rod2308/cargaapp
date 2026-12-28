// Service Worker do Carga.
// Responsável por:
//  - receber Web Push (evento "push") e exibir a notificação nativa do SO,
//    mesmo com a aba fechada ou o celular bloqueado.
//  - manter um alarme de descanso PERSISTENTE (IndexedDB) que funciona
//    offline. No celular o service worker é encerrado depois de alguns
//    segundos de inatividade, então além do setTimeout guardamos o horário
//    em disco e reavaliamos em qualquer evento que acorde o worker
//    (message, push, fetch, sync, periodicsync, notificationclick).
//  - reagir ao clique da notificação abrindo/focando o app.

const REST_TAG = "rest-timer";
// Evita notificação duplicada quando o push do servidor chega logo depois
// (ou antes) do alarme local do próprio service worker.
const DEDUPE_WINDOW_MS = 90 * 1000;
// Alarme persistido também expira: se o worker só acordar muito depois,
// não faz sentido avisar de um descanso antigo.
const MAX_ALARM_LATENESS_MS = 10 * 60 * 1000;

const DB_NAME = "carga-sw";
const STORE = "state";
const ALARM_KEY = "rest-alarm";
// Guardado em disco porque no iOS o service worker é reiniciado a cada push:
// só a variável em memória não impediria um aviso duplicado.
const SHOWN_KEY = "rest-shown-at";

let restTimeoutId = null;
let lastRestShownAt = 0;

// ---------------------------------------------------------------- IndexedDB

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function idbDelete(key) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

// ------------------------------------------------------------------- ciclo

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      // O worker pode ter sido reiniciado com um descanso em andamento.
      await restoreAlarm();
    })(),
  );
});

// -------------------------------------------------------------- notificação

async function showRestNotification(title, body, fromPush = false) {
  const now = Date.now();
  const persisted = Number(await idbGet(SHOWN_KEY)) || 0;
  const existing = await self.registration.getNotifications({ tag: REST_TAG });
  // No push, "já exibido" é só o aviso deste mesmo descanso ainda na tela: um
  // aviso antigo ou um descanso cancelado há pouco não podem silenciar o novo.
  const alreadyShown = fromPush
    ? existing.some((n) => now - ((n.data && n.data.shownAt) || 0) < 30 * 1000)
    : now - Math.max(lastRestShownAt, persisted) < DEDUPE_WINDOW_MS || existing.length > 0;
  // Todo push PRECISA exibir algo: no iPhone, alguns pushes sem notificação
  // fazem o sistema cancelar a inscrição do app. Nesse caso só atualizamos o
  // aviso que já está na tela (mesma tag), sem tocar de novo.
  if (alreadyShown && !fromPush) return;
  lastRestShownAt = now;
  await idbSet(SHOWN_KEY, now);
  await self.registration.showNotification(title || "Descanso acabou! 💪", {
    body: body || "Hora de iniciar a próxima série.",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: REST_TAG,
    renotify: !alreadyShown,
    requireInteraction: true,
    silent: alreadyShown,
    ...(alreadyShown ? {} : { vibrate: [180, 90, 180, 90, 300] }),
    data: { url: "/app", type: "rest-finished", shownAt: now },
  });
}

function clearRestTimer() {
  if (restTimeoutId !== null) {
    clearTimeout(restTimeoutId);
    restTimeoutId = null;
  }
}

async function clearAlarm() {
  clearRestTimer();
  await idbDelete(ALARM_KEY);
}

/**
 * Reavalia o alarme guardado em disco. Chamado em TODO evento que acorda o
 * service worker — é isso que faz o aviso funcionar offline mesmo depois de
 * o worker ter sido encerrado pelo sistema.
 */
async function restoreAlarm() {
  const alarm = await idbGet(ALARM_KEY);
  if (!alarm || !alarm.fireAt) return;

  const delay = alarm.fireAt - Date.now();

  if (delay <= 0) {
    await idbDelete(ALARM_KEY);
    // Atrasado demais para ser útil: descarta em silêncio.
    if (-delay > MAX_ALARM_LATENESS_MS) return;
    await showRestNotification(alarm.title, alarm.body);
    return;
  }

  // Ainda no futuro: (re)arma o timer enquanto este worker estiver vivo.
  clearRestTimer();
  restTimeoutId = setTimeout(() => {
    restTimeoutId = null;
    void (async () => {
      await idbDelete(ALARM_KEY);
      await showRestNotification(alarm.title, alarm.body);
    })();
  }, delay);
}

// --------------------------------------------------------------- mensagens

self.addEventListener("message", (event) => {
  const msg = event.data || {};

  if (msg.type === "rest-schedule") {
    const fireAt = Number(msg.fireAt) || 0;
    const title = msg.title || "Descanso acabou! 💪";
    const body = msg.body || "Hora de iniciar a próxima série.";
    // Reinicia a janela de dedupe: este é um novo descanso.
    lastRestShownAt = 0;
    clearRestTimer();
    event.waitUntil(
      (async () => {
        await idbDelete(SHOWN_KEY);
        await idbSet(ALARM_KEY, { fireAt, title, body });
        await restoreAlarm();
      })(),
    );
    return;
  }

  if (msg.type === "rest-cancel") {
    lastRestShownAt = Date.now();
    void idbSet(SHOWN_KEY, Date.now());
    event.waitUntil(
      (async () => {
        await clearAlarm();
        const list = await self.registration.getNotifications({ tag: REST_TAG });
        list.forEach((n) => n.close());
      })(),
    );
    return;
  }

  // Heartbeat enviado pela página: mantém o worker vivo e reavalia o alarme.
  if (msg.type === "rest-ping") {
    event.waitUntil(restoreAlarm());
  }
});

// ----------------------------------------------------- eventos que acordam

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "Carga", body: event.data ? event.data.text() : "" };
  }

  const data = payload.data || {};

  // Fim de descanso: o servidor envia no instante em que vence, então exibimos
  // na hora. Sempre mostra algo (ver showRestNotification).
  if (data.type === "rest-finished" || payload.tag === REST_TAG) {
    event.waitUntil(
      (async () => {
        await clearAlarm();
        await showRestNotification(payload.title, payload.body, true);
      })(),
    );
    return;
  }

  const title = payload.title || "Carga";
  const url = data.url || payload.url || "/";
  const options = {
    body: payload.body || "",
    icon: payload.icon || "/icon-192.png",
    badge: payload.badge || "/icon-192.png",
    tag: payload.tag,
    data: { ...data, url },
    requireInteraction: payload.requireInteraction === true,
    silent: false,
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Qualquer push é uma oportunidade de conferir o alarme pendente.
      await restoreAlarm();
    })(),
  );
});

// Qualquer requisição da página acorda o worker: aproveitamos para conferir
// se o descanso já venceu. Não interceptamos nada (pass-through).
self.addEventListener("fetch", (event) => {
  if (restTimeoutId === null) {
    event.waitUntil(restoreAlarm());
  }
});

self.addEventListener("sync", (event) => {
  if (event.tag === "rest-alarm") event.waitUntil(restoreAlarm());
});

self.addEventListener("periodicsync", (event) => {
  if (event.tag === "rest-alarm") event.waitUntil(restoreAlarm());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = data.url || "/app";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        try {
          await client.focus();
          // Fim de descanso: volta ao treino que já está aberto, sem trocar de tela.
          if (data.type !== "rest-finished" && "navigate" in client) await client.navigate(target);
          return;
        } catch {}
      }
      await self.clients.openWindow(target);
    })(),
  );
});
