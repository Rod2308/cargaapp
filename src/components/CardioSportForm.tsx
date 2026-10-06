import { useState, useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { toast } from "sonner";
import { Trophy, ArrowLeft, Gauge, Calendar, Clock, Timer, Search, ChevronRight, Activity } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/components/ui/select";
import { ActivitySelector } from "@/components/ActivitySelector";
import {
  findActivityByName,
  calculatePace,
  saveRecentActivity,
  ACTIVITY_CATEGORIES,
} from "@/lib/activities-catalog";

const MAX_RETRO_DAYS = 90;

export type IntensityLevel = "leve" | "moderada" | "intensa" | "";

const INTENSITY_RPE_MAP: Record<string, number> = {
  leve: 3,
  moderada: 6,
  intensa: 9,
};

type Props = {
  userId: string;
  defaultDate?: string;
  defaultTime?: string;
  initialActivity?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
  onBack?: () => void;
};

export function CardioSportForm({
  userId,
  defaultDate,
  defaultTime,
  initialActivity = "Esteira",
  onSuccess,
  onCancel,
  onBack,
}: Props) {
  const qc = useQueryClient();

  const todayStr = useMemo(() => format(new Date(), "yyyy-MM-dd"), []);
  const minStr = useMemo(() => format(subDays(new Date(), MAX_RETRO_DAYS), "yyyy-MM-dd"), []);

  const [activity, setActivity] = useState<string>(initialActivity);
  const [customName, setCustomName] = useState<string>("");
  const [isSelectingActivity, setIsSelectingActivity] = useState(false);
  const [durationMin, setDurationMin] = useState<string>("30");
  const [dateStr, setDateStr] = useState<string>(defaultDate || todayStr);
  const [timeStr, setTimeStr] = useState<string>(defaultTime || format(new Date(), "HH:mm"));
  const [distanceKm, setDistanceKm] = useState<string>("");
  const [intensity, setIntensity] = useState<IntensityLevel>("");
  const [notes, setNotes] = useState<string>("");

  const effectiveActivityName = activity === "Outro" ? customName.trim() || "Atividade personalizada" : activity;

  const activityMeta = useMemo(() => {
    return findActivityByName(effectiveActivityName);
  }, [effectiveActivityName]);

  const catMeta = useMemo(() => {
    if (!activityMeta?.category) return null;
    return ACTIVITY_CATEGORIES.find((c) => c.id === activityMeta.category);
  }, [activityMeta]);

  // Cálculo dinâmico do Pace em tempo real quando distância e duração forem preenchidos
  const calculatedPace = useMemo(() => {
    const dur = Number(durationMin);
    const dist = distanceKm ? parseFloat(distanceKm.replace(",", ".")) : 0;
    if (dist > 0 && dur > 0) {
      return calculatePace(dur, dist);
    }
    return null;
  }, [durationMin, distanceKm]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const finalName = activity === "Outro" ? customName.trim() : activity;
      if (!finalName) throw new Error("Informe o nome da modalidade");

      const dur = Number(durationMin);
      if (!dur || dur <= 0 || !Number.isFinite(dur)) {
        throw new Error("Informe uma duração válida em minutos");
      }

      if (!dateStr) throw new Error("Selecione a data");
      if (dateStr > todayStr) throw new Error("Não é possível registrar atividades em datas futuras");
      if (dateStr < minStr) throw new Error(`Só é possível registrar atividades dos últimos ${MAX_RETRO_DAYS} dias`);

      const safeTime = timeStr && /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : format(new Date(), "HH:mm");
      const startedAt = new Date(`${dateStr}T${safeTime}:00`);

      if (isNaN(startedAt.getTime())) {
        throw new Error("Data ou horário inválido");
      }

      if (startedAt.getTime() > Date.now()) {
        throw new Error("Não é possível registrar atividades em data/horário futuro");
      }

      const endedAt = new Date(startedAt.getTime() + dur * 60_000);

      const parsedDistance = distanceKm ? parseFloat(distanceKm.replace(",", ".")) : null;
      const distanceM = parsedDistance && Number.isFinite(parsedDistance) && parsedDistance > 0
        ? Math.round(parsedDistance * 1000)
        : null;

      const rpe = intensity ? INTENSITY_RPE_MAP[intensity] ?? null : null;

      // Monta observação estruturada com intensidade / pace se aplicável
      const intensityLabel = intensity === "leve" ? "Leve" : intensity === "moderada" ? "Moderada" : intensity === "intensa" ? "Intensa" : null;
      const extraDetails: string[] = [];
      if (intensityLabel) extraDetails.push(`Intensidade: ${intensityLabel}`);
      if (calculatedPace) extraDetails.push(`Pace: ${calculatedPace}`);

      const detailsStr = extraDetails.length > 0 ? `(${extraDetails.join(" · ")})` : "";
      const finalNotes = notes.trim()
        ? (detailsStr ? `${notes.trim()} ${detailsStr}` : notes.trim())
        : (detailsStr || null);

      // Salva no histórico de recentes locais
      saveRecentActivity(finalName);

      // Determina categoria para exercícios
      const isSportCategory = activityMeta?.category === "esportes_coletivos" ||
        activityMeta?.category === "esportes_raquete" ||
        activityMeta?.category === "lutas_artes_marciais" ||
        activityMeta?.category === "danca";
      const activityType = isSportCategory ? "sport" : "cardio";

      const { data: session, error: sErr } = await supabase
        .from("sessions")
        .insert({
          user_id: userId,
          workout_id: null,
          title: finalName,
          activity_type: activityType,
          started_at: startedAt.toISOString(),
          ended_at: endedAt.toISOString(),
          distance_m: distanceM,
          perceived_effort: rpe,
          notes: finalNotes,
          source: "manual",
        })
        .select()
        .single();

      if (sErr) throw sErr;

      // Vincula opcionalmente em exercises / session_sets para histórico retrocompatível
      try {
        const { data: existingEx } = await supabase
          .from("exercises")
          .select("id")
          .eq("name", finalName)
          .maybeSingle();

        let exerciseId = existingEx?.id;

        if (!exerciseId) {
          const { data: newEx } = await supabase
            .from("exercises")
            .insert({
              name: finalName,
              muscle_group: isSportCategory ? "Esportes" : "Cardio",
              is_default: false,
              created_by: userId,
            })
            .select("id")
            .single();
          exerciseId = newEx?.id;
        }

        if (exerciseId) {
          await supabase.from("session_sets").insert({
            session_id: session.id,
            exercise_id: exerciseId,
            set_number: 1,
            reps: dur,
            completed_at: endedAt.toISOString(),
            rpe: rpe,
            notes: finalNotes,
          });
        }
      } catch (err) {
        console.warn("[CardioSportForm] Falha não impeditiva ao registrar set extra:", err);
      }

      return { session, startedAt };
    },
    onSuccess: ({ startedAt }) => {
      toast.success(`Atividade registrada em ${format(startedAt, "dd/MM/yyyy 'às' HH:mm")}!`);
      qc.invalidateQueries({ queryKey: ["recovery"] });
      qc.invalidateQueries({ queryKey: ["recent-sessions"] });
      qc.invalidateQueries({ queryKey: ["month-sessions"] });
      qc.invalidateQueries({ queryKey: ["history-sessions"] });
      qc.invalidateQueries({ queryKey: ["last7-sessions"] });
      qc.invalidateQueries({ queryKey: ["sports"] });
      onSuccess?.();
    },
    onError: (e: any) => {
      toast.error(e.message || "Erro ao registrar atividade");
    },
  });

  // Tela 1: Busca e Seleção de Modalidade
  if (isSelectingActivity) {
    return (
      <div className="space-y-3 animate-in fade-in duration-200">
        <div className="flex items-center justify-between pb-1 border-b border-border/60">
          <button
            type="button"
            onClick={() => setIsSelectingActivity(false)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline active:scale-95 transition-all py-1 cursor-pointer"
          >
            <ArrowLeft className="size-3.5" />
            Voltar para o formulário
          </button>
          <span className="text-xs font-medium text-muted-foreground">Catálogo de Esportes</span>
        </div>

        <ActivitySelector
          selectedActivity={activity}
          onSelectActivity={(name) => {
            setActivity(name);
            setIsSelectingActivity(false);
          }}
          customActivityName={customName}
          onChangeCustomName={setCustomName}
          onDone={() => setIsSelectingActivity(false)}
        />
      </div>
    );
  }

  // Tela 2: Formulário Compacto Otimizado para Celular
  return (
    <div className="space-y-3.5 animate-in fade-in duration-200">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer py-0.5"
        >
          <ArrowLeft className="size-3.5" />
          Trocar tipo (Musculação / Cardio)
        </button>
      )}

      {/* Card da Modalidade Selecionada com Botão Trocar */}
      <div className="rounded-xl border border-border/80 bg-card p-3 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="grid size-10 place-items-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
              <span className="text-lg">{catMeta?.icon ?? "🏃"}</span>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Modalidade
              </p>
              <p className="font-display font-bold text-sm sm:text-base text-foreground truncate">
                {effectiveActivityName}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsSelectingActivity(true)}
            className="h-9 gap-1.5 text-xs font-semibold shrink-0 cursor-pointer"
          >
            <Search className="size-3.5 text-muted-foreground" />
            <span>Trocar</span>
          </Button>
        </div>
      </div>

      {/* Data e Horário lado a lado */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
        <div>
          <Label className="text-xs font-semibold flex items-center gap-1.5">
            <Calendar className="size-3.5 text-muted-foreground" />
            Data *
          </Label>
          <Input
            type="date"
            value={dateStr}
            min={minStr}
            max={todayStr}
            onChange={(e) => setDateStr(e.target.value)}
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
            onChange={(e) => setTimeStr(e.target.value)}
            className="mt-1 h-11 text-xs sm:text-sm"
          />
        </div>
      </div>

      {/* Atalhos rápidos de horário */}
      <div className="flex flex-wrap items-center gap-1.5">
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
            onClick={() => setTimeStr(t.val)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer ${
              timeStr === t.val
                ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                : "border border-border/70 bg-secondary/40 text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Duração e Distância */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
        <div>
          <Label className="text-xs font-semibold flex items-center gap-1.5">
            <Timer className="size-3.5 text-muted-foreground" />
            Duração (min) *
          </Label>
          <Input
            type="number"
            min={1}
            max={600}
            value={durationMin}
            onChange={(e) => setDurationMin(e.target.value)}
            className="mt-1 h-11 text-xs sm:text-sm"
            placeholder="30"
          />
        </div>
        <div>
          <Label className="text-xs font-semibold flex items-center justify-between">
            <span>Distância (km)</span>
            {calculatedPace && (
              <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                Pace: {calculatedPace}
              </span>
            )}
          </Label>
          <Input
            type="number"
            step="0.01"
            min={0}
            placeholder={activityMeta?.supportsDistance ? "Ex: 5.0" : "Opcional"}
            value={distanceKm}
            onChange={(e) => setDistanceKm(e.target.value)}
            className="mt-1 h-11 text-xs sm:text-sm"
          />
        </div>
      </div>

      {/* Intensidade */}
      <div>
        <Label className="text-xs font-semibold flex items-center gap-1.5">
          <Gauge className="size-3.5 text-muted-foreground" />
          Intensidade (opcional)
        </Label>
        <Select value={intensity} onValueChange={(v) => setIntensity(v as IntensityLevel)}>
          <SelectTrigger className="mt-1 h-11 text-xs sm:text-sm">
            <SelectValue placeholder="Selecione a intensidade percebida" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="leve" className="text-xs sm:text-sm">Leve (esforço tranquilo, respiração suave)</SelectItem>
            <SelectItem value="moderada" className="text-xs sm:text-sm">Moderada (ritmo constante, suor moderado)</SelectItem>
            <SelectItem value="intensa" className="text-xs sm:text-sm">Intensa (máximo esforço, respiração ofegante)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Observações */}
      <div>
        <Label className="text-xs font-semibold">Observações (opcional)</Label>
        <Textarea
          placeholder="Ex: Treino em jejum, subidas, jogo de duplas, sensação ótima..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          className="mt-1 resize-none text-xs leading-relaxed"
        />
      </div>

      {/* Ações */}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end pt-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={saveMutation.isPending}
            className="w-full sm:w-auto h-11"
          >
            Cancelar
          </Button>
        )}
        <Button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          className="w-full sm:w-auto h-11 gap-2 shadow-soft font-semibold cursor-pointer"
        >
          <Trophy className="size-4" />
          {saveMutation.isPending ? "Registrando..." : "Registrar atividade"}
        </Button>
      </div>
    </div>
  );
}
