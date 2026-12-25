import { useEffect, useMemo, useState, type ReactNode } from "react";
import { splitWorkouts } from "@/lib/workout-archive";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { format, subDays } from "date-fns";
import { toast } from "sonner";
import { Calendar as CalendarIcon, Dumbbell, Activity, ArrowLeft, Clock, Timer, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/components/ui/select";
import { CardioSportForm } from "@/components/CardioSportForm";

const MAX_RETRO_DAYS = 90;

type ActivityMode = "musculacao" | "cardio" | null;

type Props = {
  userId: string;
  /** Custom trigger. If omitted, renders a default underline button. */
  trigger?: ReactNode;
  triggerLabel?: string;
  initialMode?: ActivityMode;
};

export function RetroWorkoutDialog({
  userId,
  trigger,
  triggerLabel = "Marcar treino esquecido",
  initialMode = null,
}: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ActivityMode>(initialMode);

  const todayStr = useMemo(() => format(new Date(), "yyyy-MM-dd"), []);
  const yesterdayStr = useMemo(() => format(subDays(new Date(), 1), "yyyy-MM-dd"), []);
  const minStr = useMemo(() => format(subDays(new Date(), MAX_RETRO_DAYS), "yyyy-MM-dd"), []);

  const [workoutId, setWorkoutId] = useState<string>("");
  const [dateStr, setDateStr] = useState<string>(yesterdayStr);
  const [timeStr, setTimeStr] = useState<string>(() => format(new Date(), "HH:mm"));
  const [durationMin, setDurationMin] = useState<string>("60");
  const [confirmDup, setConfirmDup] = useState(false);

  const { data: allWorkouts = [] } = useQuery({
    queryKey: ["workouts", userId],
    queryFn: async () => {
      const { data } = await supabase
        .from("workouts")
        .select("*")
        .eq("user_id", userId)
        .order("order_idx");
      return data ?? [];
    },
  });

  // Atuais primeiro; antigos seguem disponíveis para registros passados.
  const workouts = useMemo(() => {
    const { current, old } = splitWorkouts(allWorkouts);
    return [...current, ...old];
  }, [allWorkouts]);

  // Reset when opening
  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setDateStr(yesterdayStr);
      setTimeStr(format(new Date(), "HH:mm"));
      setDurationMin("60");
      setWorkoutId((prev) => prev || workouts[0]?.id || "");
      setConfirmDup(false);
    }
  }, [open, workouts, yesterdayStr, initialMode]);

  const create = useMutation({
    mutationFn: async ({ keepOpen }: { keepOpen: boolean }) => {
      if (!workoutId) throw new Error("Escolha um treino");
      if (!dateStr) throw new Error("Escolha uma data");
      if (dateStr > todayStr) throw new Error("Não é possível marcar treinos em datas futuras");
      if (dateStr < minStr) throw new Error(`Só é possível registrar treinos dos últimos ${MAX_RETRO_DAYS} dias`);

      const safeTime = timeStr && /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : format(new Date(), "HH:mm");
      const startedAt = new Date(`${dateStr}T${safeTime}:00`);

      if (isNaN(startedAt.getTime())) {
        throw new Error("Horário ou data inválidos");
      }

      if (startedAt.getTime() > Date.now()) {
        throw new Error("Não é possível registrar treinos em data/horário futuro");
      }

      const durNum = Math.max(1, Number(durationMin) || 60);
      const endedAt = new Date(startedAt.getTime() + durNum * 60_000);

      // Duplicate check só quando o usuário NÃO escolheu "adicionar outro".
      if (!confirmDup && !keepOpen) {
        const dayStart = new Date(`${dateStr}T00:00:00`).toISOString();
        const dayEnd = new Date(`${dateStr}T23:59:59.999`).toISOString();
        const { data: existing } = await supabase
          .from("sessions")
          .select("id")
          .eq("user_id", userId)
          .gte("started_at", dayStart)
          .lte("started_at", dayEnd)
          .limit(1);
        if (existing && existing.length > 0) {
          throw new Error("__DUPLICATE__");
        }
      }

      const { data, error } = await supabase
        .from("sessions")
        .insert({
          user_id: userId,
          workout_id: workoutId,
          started_at: startedAt.toISOString(),
          ended_at: endedAt.toISOString(),
        })
        .select()
        .single();
      if (error) throw error;
      return { session: data, keepOpen, startedAt };
    },
    onSuccess: ({ session, keepOpen, startedAt }) => {
      toast.success(`Treino registrado em ${format(startedAt, "dd/MM/yyyy 'às' HH:mm")}`);
      qc.invalidateQueries({ queryKey: ["recovery"] });
      qc.invalidateQueries({ queryKey: ["recent-sessions"] });
      qc.invalidateQueries({ queryKey: ["month-sessions"] });
      qc.invalidateQueries({ queryKey: ["history-sessions"] });
      qc.invalidateQueries({ queryKey: ["last7-sessions"] });
      setConfirmDup(false);
      if (keepOpen) {
        setWorkoutId("");
        return;
      }
      setOpen(false);
      setWorkoutId("");
      navigate({ to: "/app/sessao/$id/editar", params: { id: session.id } });
    },
    onError: (e: any) => {
      if (e?.message === "__DUPLICATE__") {
        setConfirmDup(true);
        toast.warning("Já existe um treino nesta data. Toque em Confirmar novamente para adicionar outro.");
        return;
      }
      toast.error(e.message);
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            className="text-xs font-semibold text-foreground underline underline-offset-4 disabled:opacity-40 cursor-pointer"
          >
            {triggerLabel}
          </button>
        )}
      </DialogTrigger>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-6 rounded-2xl border-border/80 shadow-2xl">
        {mode === null && (
          <div className="space-y-4">
            <DialogHeader className="text-left">
              <DialogTitle className="text-lg font-bold tracking-tight">Marcar treino esquecido</DialogTitle>
            </DialogHeader>
            <p className="text-xs text-muted-foreground leading-relaxed">
              O que você realizou? Escolha o tipo de atividade para registrar retrospectivamente:
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
              <button
                type="button"
                onClick={() => setMode("musculacao")}
                className="group flex flex-col items-start gap-2.5 p-4 text-left rounded-xl border border-border/70 bg-card hover:border-primary/60 hover:bg-primary/5 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
              >
                <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                  <Dumbbell className="size-5" />
                </div>
                <div>
                  <p className="font-display font-bold text-sm text-foreground">Musculação</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-snug">Treino da academia (A, B, C, etc.)</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode("cardio")}
                className="group flex flex-col items-start gap-2.5 p-4 text-left rounded-xl border border-border/70 bg-card hover:border-emerald-500/60 hover:bg-emerald-500/5 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
              >
                <div className="grid size-11 place-items-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 group-hover:bg-emerald-500 group-hover:text-white transition-colors">
                  <Activity className="size-5" />
                </div>
                <div>
                  <p className="font-display font-bold text-sm text-foreground">Cardio / Esporte</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-snug">Corrida, bike, esteira, futebol, etc.</p>
                </div>
              </button>
            </div>

            <DialogFooter className="pt-2 sm:pt-4">
              <Button variant="outline" onClick={() => setOpen(false)} className="w-full sm:w-auto h-10">
                Cancelar
              </Button>
            </DialogFooter>
          </div>
        )}

        {mode === "musculacao" && (
          <div className="space-y-4">
            <DialogHeader className="text-left">
              <div className="flex items-center justify-between gap-2">
                <DialogTitle className="text-base sm:text-lg font-bold tracking-tight">Marcar Musculação</DialogTitle>
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground active:scale-95 transition-all py-1 px-2 rounded-md hover:bg-secondary"
                >
                  <ArrowLeft className="size-3.5" />
                  Trocar tipo
                </button>
              </div>
            </DialogHeader>

            <p className="text-xs text-muted-foreground leading-relaxed">
              Registre a data e o horário em que você realizou o treino. Em seguida você poderá preencher as cargas e repetições na tela de edição.
            </p>

            <div className="space-y-3.5">
              <div>
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <Dumbbell className="size-3.5 text-muted-foreground" />
                  Treino *
                </Label>
                <Select
                  value={workoutId}
                  onValueChange={(v) => {
                    setWorkoutId(v);
                    setConfirmDup(false);
                  }}
                >
                  <SelectTrigger className="mt-1 h-11 text-xs sm:text-sm">
                    <SelectValue placeholder="Escolha um treino" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {workouts.map((w: any) => (
                      <SelectItem key={w.id} value={w.id} className="text-xs sm:text-sm">
                        {w.label} · {w.name}{w.archived_at ? " (antigo)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Data e Horário lado a lado */}
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <CalendarIcon className="size-3.5 text-muted-foreground" />
                    Data do treino *
                  </Label>
                  <Input
                    type="date"
                    value={dateStr}
                    min={minStr}
                    max={todayStr}
                    onChange={(e) => {
                      setDateStr(e.target.value);
                      setConfirmDup(false);
                    }}
                    className="mt-1 h-11 text-xs sm:text-sm"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <Clock className="size-3.5 text-muted-foreground" />
                    Hora de início *
                  </Label>
                  <Input
                    type="time"
                    value={timeStr}
                    onChange={(e) => {
                      setTimeStr(e.target.value);
                      setConfirmDup(false);
                    }}
                    className="mt-1 h-11 text-xs sm:text-sm"
                  />
                </div>
              </div>

              {/* Atalhos rápidos de horário */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] font-medium text-muted-foreground mr-0.5">Horários:</span>
                {[
                  { label: "07:00", val: "07:00" },
                  { label: "12:00", val: "12:00" },
                  { label: "17:30", val: "17:30" },
                  { label: "19:30", val: "19:30" },
                  ...(dateStr === todayStr ? [{ label: "Agora", val: format(new Date(), "HH:mm") }] : []),
                ].map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => {
                      setTimeStr(t.val);
                      setConfirmDup(false);
                    }}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
                      timeStr === t.val
                        ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                        : "border border-border/70 bg-secondary/40 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Duração estimada */}
              <div>
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <Timer className="size-3.5 text-muted-foreground" />
                  Duração estimada (minutos)
                </Label>
                <Input
                  type="number"
                  min={5}
                  max={360}
                  value={durationMin}
                  onChange={(e) => setDurationMin(e.target.value)}
                  className="mt-1 h-11 text-xs sm:text-sm"
                  placeholder="60"
                />
              </div>

              {confirmDup && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300 dark:text-amber-200 leading-relaxed">
                  Já existe um treino registrado nesta data. Toque em <strong>Confirmar mesmo assim</strong> para adicionar outro.
                </div>
              )}
            </div>

            <DialogFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end pt-2">
              <Button
                variant="outline"
                onClick={() => setOpen(false)}
                className="w-full sm:w-auto h-11"
              >
                Cancelar
              </Button>
              <Button
                variant="secondary"
                onClick={() => create.mutate({ keepOpen: true })}
                disabled={create.isPending || !workoutId || confirmDup}
                title="Registra e mantém o diálogo aberto para adicionar outro treino"
                className="w-full sm:w-auto h-11 text-xs"
              >
                Salvar e adicionar outro
              </Button>
              <Button
                onClick={() => create.mutate({ keepOpen: false })}
                disabled={create.isPending || !workoutId}
                className="w-full sm:w-auto h-11 gap-2 font-semibold shadow-soft"
              >
                <CheckCircle2 className="size-4" />
                {confirmDup ? "Confirmar mesmo assim" : "Marcar como concluído"}
              </Button>
            </DialogFooter>
          </div>
        )}

        {mode === "cardio" && (
          <div className="space-y-4">
            <DialogHeader className="text-left">
              <div className="flex items-center justify-between gap-2">
                <DialogTitle className="text-base sm:text-lg font-bold tracking-tight">Registrar Cardio / Esporte</DialogTitle>
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground active:scale-95 transition-all py-1 px-2 rounded-md hover:bg-secondary"
                >
                  <ArrowLeft className="size-3.5" />
                  Trocar tipo
                </button>
              </div>
            </DialogHeader>
            <div>
              <CardioSportForm
                userId={userId}
                defaultDate={dateStr || yesterdayStr}
                defaultTime={timeStr}
                onBack={() => setMode(null)}
                onSuccess={() => setOpen(false)}
                onCancel={() => setOpen(false)}
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
