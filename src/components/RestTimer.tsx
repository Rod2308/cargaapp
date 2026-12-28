import { callServer } from "@/lib/server-bridge";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  Play,
  Pause,
  RotateCcw,
  Plus,
  SkipForward,
  Settings2,
  BellRing,
  Volume2,
  Vibrate,
  Bell,
} from "lucide-react";
import {
  scheduleRestFinishedNotification,
  cancelRestNotification,
  requestNotificationPermission,
  ensureRestChannel,
} from "@/lib/local-notifications";
import { scheduleRestPush, cancelRestPush } from "@/lib/rest-push.functions";
import { ensureWebPushSubscribed } from "@/lib/web-push-client";
import { needsIOSInstallForPush } from "@/lib/pwa-env";
import { secondsLeft } from "@/lib/countdown";
import { Link } from "@tanstack/react-router";

// Agendamento do push no servidor. Se o app estiver offline (ou a chamada
// falhar), guardamos o alvo e reenviamos assim que a conexão voltar — antes
// disso o alarme local no service worker já cobre o aviso.
let pendingPush: { fireAt: number; exerciseName?: string } | null = null;
let onlineListenerBound = false;

async function sendSchedule(fireAt: number, exerciseName?: string): Promise<void> {
  const seconds = Math.round((fireAt - Date.now()) / 1000);
  if (seconds < 5) return; // servidor exige >= 5s; abaixo disso o alarme local basta
  // Com a tela bloqueada o push do servidor é o caminho mais confiável, então
  // revalidamos a assinatura antes de agendar (ela pode ter sido invalidada).
  await ensureWebPushSubscribed().catch(() => {});
  await callServer("rest.schedule", scheduleRestPush, { seconds, exerciseName });
}

function bindOnlineRetry() {
  if (onlineListenerBound || typeof window === "undefined") return;
  onlineListenerBound = true;
  window.addEventListener("online", () => {
    const p = pendingPush;
    if (!p) return;
    if (p.fireAt <= Date.now()) {
      pendingPush = null;
      return;
    }
    void sendSchedule(p.fireAt, p.exerciseName)
      .then(() => {
        pendingPush = null;
      })
      .catch(() => {});
  });
}

function scheduleServerPush(seconds: number, exerciseName?: string) {
  if (seconds <= 0) return;
  bindOnlineRetry();
  const fireAt = Date.now() + seconds * 1000;
  pendingPush = { fireAt, exerciseName };
  void sendSchedule(fireAt, exerciseName)
    .then(() => {
      pendingPush = null;
    })
    .catch(() => {
      // offline ou servidor indisponível: retry no evento "online"
    });
}
function cancelServerPush() {
  pendingPush = null;
  void callServer("rest.cancel", cancelRestPush).catch(() => {});
}

type Prefs = {
  sound: boolean;
  vibration: boolean;
  notification: boolean;
};

const PREFS_KEY = "restTimer.prefs.v1";

function loadPrefs(): Prefs {
  if (typeof window === "undefined") {
    return { sound: true, vibration: true, notification: false };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw) return { sound: true, vibration: true, notification: false, ...JSON.parse(raw) };
  } catch {}
  return { sound: true, vibration: true, notification: false };
}

function savePrefs(p: Prefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {}
}

function beep() {
  try {
    const AC = (window as typeof window & { webkitAudioContext?: typeof AudioContext }).AudioContext
      || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    // 3 beeps agudos para ser inconfundível
    const play = (t: number, freq: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = freq;
      o.type = "sine";
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.22);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.25);
    };
    play(0, 880);
    play(0.28, 880);
    play(0.56, 1175);
    setTimeout(() => { void ctx.close(); }, 1200);
  } catch {}
}

function vibrate() {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate([180, 90, 180, 90, 300]);
    }
  } catch {}
}

export function RestTimer({
  seconds,
  exerciseName,
  initialTotal,
  initialPaused = false,
  onFinish,
  onStateChange,
}: {
  seconds: number;
  exerciseName?: string;
  initialTotal?: number;
  initialPaused?: boolean;
  onFinish: () => void;
  onStateChange?: (state: {
    remaining: number;
    total: number;
    paused: boolean;
    done: boolean;
    exerciseName?: string;
  }) => void;
}) {
  const [remaining, setRemaining] = useState(seconds);
  const [total, setTotal] = useState(initialTotal && initialTotal >= seconds ? initialTotal : seconds);
  const [paused, setPaused] = useState(initialPaused);
  const [done, setDone] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const [iosNeedsInstall, setIosNeedsInstall] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const firedRef = useRef(false);
  /** Horário real em que o descanso acaba; a contagem deriva dele. */
  const deadlineRef = useRef(0);
  const pausedOnceRef = useRef(false);

  const finishAndCancel = () => {
    void cancelRestNotification();
    cancelServerPush();
    onFinish();
  };

  const scheduleNativeAlert = (nextSeconds: number) => {
    if (nextSeconds <= 0) return;
    scheduleServerPush(nextSeconds, exerciseName);
    if (!prefs.notification) return;
    void ensureRestChannel().then(() =>
      scheduleRestFinishedNotification(nextSeconds, exerciseName),
    );
  };

  useEffect(() => {
    setIosNeedsInstall(needsIOSInstallForPush());
  }, []);

  // Onboarding: na primeira vez que o timer aparece, pergunta se pode notificar.
  useEffect(() => {
    const KEY = "restTimer.notifPermAsked.v1";
    try {
      if (window.localStorage.getItem(KEY)) return;
    } catch {}
    (async () => {
      await ensureRestChannel();
      const result = await requestNotificationPermission();
      try { window.localStorage.setItem(KEY, "1"); } catch {}
      if (result === "granted") {
        setPrefs((p) => {
          const next = { ...p, notification: true };
          savePrefs(next);
          return next;
        });
      }
    })();
  }, []);


  useEffect(() => {
    const nextTotal = initialTotal && initialTotal >= seconds ? initialTotal : seconds;
    setRemaining(seconds);
    setTotal(nextTotal);
    setPaused(initialPaused);
    setDone(false);
    firedRef.current = false;
    pausedOnceRef.current = initialPaused;
    // Agenda notificação local nativa para tocar mesmo com app minimizado / tela bloqueada.
    deadlineRef.current = Date.now() + seconds * 1000;
    if (!initialPaused) scheduleNativeAlert(seconds);
    return () => {
      void cancelRestNotification();
      cancelServerPush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, initialTotal, initialPaused]);

  useEffect(() => {
    savePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    onStateChange?.({ remaining, total, paused, done, exerciseName });
  }, [remaining, total, paused, done, exerciseName, onStateChange]);

  useEffect(() => {
    if (!prefs.notification || done || paused || remaining <= 0) return;
    void ensureRestChannel().then(() =>
      scheduleRestFinishedNotification(remaining, exerciseName),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.notification]);

  useEffect(() => {
    if (done || paused) return;
    // Com a tela bloqueada o iPhone congela a página: contar "menos um por
    // segundo" atrasava o relógio. Aqui sempre comparamos com o horário real.
    const tick = () => {
      const left = secondsLeft(deadlineRef.current);
      setRemaining(left);
      if (left > 0) return;
      if (intervalRef.current) clearInterval(intervalRef.current);
      const lateMs = Date.now() - deadlineRef.current;
      if (!firedRef.current && lateMs < 10_000) {
        if (prefs.sound) beep();
        if (prefs.vibration) vibrate();
      }
      firedRef.current = true;
      setDone(true);
    };
    intervalRef.current = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [paused, done, seconds, initialTotal, prefs.sound, prefs.vibration]);

  // Auto-fechar após 20s no estado "concluído"
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => finishAndCancel(), 20000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const pct = useMemo(
    () => (total > 0 ? Math.min(100, Math.max(0, ((total - remaining) / total) * 100)) : 100),
    [remaining, total],
  );


  // Se o usuário pausar, cancela a notificação agendada; ao retomar, reagenda.
  useEffect(() => {
    if (done) return;
    if (paused) {
      pausedOnceRef.current = true;
      void cancelRestNotification();
      cancelServerPush();
    } else if (remaining > 0 && pausedOnceRef.current) {
      // Só ao retomar: o início do descanso já agenda o próprio aviso.
      pausedOnceRef.current = false;
      deadlineRef.current = Date.now() + remaining * 1000;
      scheduleNativeAlert(remaining);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`sticky top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-30 mt-4 overflow-hidden rounded-xl border p-4 shadow-lift backdrop-blur-md transition-all ${
        done
          ? "border-success/60 bg-success/15 dark:bg-success/20 animate-pulse"
          : "border-border bg-card/95"
      }`}
    >
      <div className="flex items-center gap-4">
        <div
          className={`grid size-14 place-items-center rounded-full text-2xl font-bold tabular-nums ${
            done ? "bg-success text-success-foreground" : "bg-accent text-accent-foreground"
          }`}
        >
          {done ? <BellRing className="size-6" /> : remaining}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {done ? "Descanso concluído" : "Descanso"}
          </p>
          <p className="truncate text-sm font-semibold">
            {done
              ? "Hora da próxima série!"
              : paused
                ? "Pausado"
                : exerciseName
                  ? `Próximo: ${exerciseName}`
                  : "Contando..."}
          </p>
        </div>

        {!done && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const nextRemaining = Math.min(total + 60, remaining + 30);
                setRemaining(nextRemaining);
                deadlineRef.current = Date.now() + nextRemaining * 1000;
                setTotal((t) => Math.max(t + 30, nextRemaining));
                if (!paused) scheduleNativeAlert(nextRemaining);
              }}
              aria-label="Prorrogar 30 segundos"
              title="+30s"
            >
              <Plus className="size-4" />
              30s
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? "Retomar" : "Pausar"}
            >
              {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
            </Button>
          </>
        )}

        {done ? (
          <Button size="sm" onClick={finishAndCancel} aria-label="Fechar aviso">
            <SkipForward className="size-4" /> Ok
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={finishAndCancel}
            aria-label="Pular descanso"
            title="Pular"
          >
            <RotateCcw className="size-4" />
          </Button>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" className="size-8" aria-label="Configurações de alerta">
              <Settings2 className="size-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Alerta ao fim do descanso
            </p>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="inline-flex items-center gap-2">
                <Volume2 className="size-4 text-muted-foreground" /> Som
              </span>
              <Switch
                checked={prefs.sound}
                onCheckedChange={(v) => setPrefs((p) => ({ ...p, sound: v }))}
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="inline-flex items-center gap-2">
                <Vibrate className="size-4 text-muted-foreground" /> Vibração
              </span>
              <Switch
                checked={prefs.vibration}
                onCheckedChange={(v) => setPrefs((p) => ({ ...p, vibration: v }))}
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="inline-flex items-center gap-2">
                <Bell className="size-4 text-muted-foreground" /> Notificação
              </span>
              <Switch
                checked={prefs.notification}
                onCheckedChange={async (v) => {
                  if (!v) {
                    setPrefs((p) => ({ ...p, notification: false }));
                    void cancelRestNotification();
                    return;
                  }
                  await ensureRestChannel();
                  const result = await requestNotificationPermission();
                  const granted = result === "granted";
                  setPrefs((p) => ({ ...p, notification: granted }));
                  if (!granted) return;
                  // reagenda para o timer atual
                  if (!done && remaining > 0) {
                    void scheduleRestFinishedNotification(remaining, exerciseName);
                  }
                }}
              />
              
            </label>
            <p className="text-[11px] leading-snug text-muted-foreground">
              A notificação aparece quando o app está em segundo plano ou a tela está bloqueada.
            </p>
            {iosNeedsInstall && (
              <p className="text-[11px] leading-snug text-muted-foreground">
                No iPhone o aviso com a tela bloqueada só funciona depois de adicionar o Carga
                à Tela de Início.{" "}
                <Link to="/app/instalar" className="underline">
                  Ver como instalar
                </Link>
              </p>
            )}
          </PopoverContent>
        </Popover>
      </div>

      {/* barra de progresso */}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full transition-[width] duration-500 ease-linear ${
            done ? "bg-success" : "bg-accent"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
