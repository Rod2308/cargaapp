import { PageSkeleton } from "@/components/LoadingState";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Route as AuthedRoute } from "./route";
import { ExerciseDemo } from "@/components/ExerciseDemo";
import { Textarea } from "@/components/ui/textarea";
import { LastTimeHint } from "@/components/LastTimeHint";
import { lastSessionByExercise } from "@/lib/last-loads";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import { ArrowLeft, Play, Plus, Trash2, GripVertical, TrendingUp, TrendingDown, Minus, Sparkles, Check, HeartPulse, Dumbbell, Activity as ActivityIcon } from "lucide-react";
import { useState, useMemo, useEffect, useRef } from "react";
import { toast } from "sonner";
import { toastUndo, stripGenerated } from "@/lib/undo";
import { ActivitySelector } from "@/components/ActivitySelector";
import { findActivityByName } from "@/lib/activities-catalog";

import { z } from "zod";
import { suggestAdjustment, hasChange, type Suggestion, type CardioLoad } from "@/lib/progression";

export const Route = createFileRoute("/_authenticated/app/treinos/$id")({
  validateSearch: z.object({ add: z.number().optional() }),
  component: WorkoutEditor,
});

function WorkoutEditor() {
  const { id } = Route.useParams();
  const routeSearch = Route.useSearch();
  const { user } = AuthedRoute.useRouteContext();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<"musculacao" | "cardio">("musculacao");
  const [muscleFilter, setMuscleFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const pendingAddsRef = useRef(0);

  // Estado para adicionar Cardio / Esporte ao treino
  const [selectedCardio, setSelectedCardio] = useState<string>("Esteira");
  const [customCardioName, setCustomCardioName] = useState<string>("");
  const [cardioDuration, setCardioDuration] = useState<string>("20");
  const [cardioDistance, setCardioDistance] = useState<string>("");
  const [cardioIntensity, setCardioIntensity] = useState<string>("moderada");
  const [cardioNotes, setCardioNotes] = useState<string>("");

  useEffect(() => {
    if (routeSearch.add) {
      setAddOpen(true);
      navigate({ to: "/app/treinos/$id", params: { id }, search: {}, replace: true });
    }
  }, [routeSearch.add, id, navigate]);

  const { data: workout } = useQuery({
    queryKey: ["workout", id],
    queryFn: async () => {
      const { data } = await supabase.from("workouts").select("*").eq("id", id).single();
      return data;
    },
  });

  const { data: items = [] } = useQuery({
    queryKey: ["workout-exercises", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("workout_exercises")
        .select("*, exercises(*)")
        .eq("workout_id", id)
        .order("order_idx");
      return data ?? [];
    },
  });

  const { data: exercises = [] } = useQuery({
    queryKey: ["exercises"],
    queryFn: async () => {
      const { data } = await supabase.from("exercises").select("*").order("name");
      return data ?? [];
    },
  });

  const muscleGroups = useMemo(() => {
    return Array.from(new Set(exercises.map((e) => e.muscle_group))).filter((g) => g !== "Cardio" && g !== "Esportes").sort();
  }, [exercises]);

  const filtered = exercises
    .filter((e) => e.muscle_group !== "Cardio" && e.muscle_group !== "Esportes")
    .filter(
      (e) =>
        (muscleFilter === "all" || e.muscle_group === muscleFilter) &&
        (!search || e.name.toLowerCase().includes(search.toLowerCase())),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));

  const updateWorkout = useMutation({
    mutationFn: async (patch: any) => {
      const { writeUpdate } = await import("@/lib/offline-writes");
      await writeUpdate("workouts", { id }, patch);
    },
    onMutate: async (patch: any) => {
      await qc.cancelQueries({ queryKey: ["workout", id] });
      const prev = qc.getQueryData<any>(["workout", id]);
      qc.setQueryData<any>(["workout", id], (old: any) => ({ ...(old ?? {}), ...patch }));
      return { prev };
    },
    onError: (_e, _p, ctx: any) => { if (ctx?.prev) qc.setQueryData(["workout", id], ctx.prev); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workout", id] }),
  });

  const addExercise = useMutation({
    mutationFn: async ({ exerciseId, orderIdx }: { exerciseId: string; orderIdx: number }) => {
      const { writeInsert } = await import("@/lib/offline-writes");
      return await writeInsert("workout_exercises", {
        workout_id: id,
        exercise_id: exerciseId,
        order_idx: orderIdx,
        target_sets: 3,
        target_reps: "10",
        target_rest_seconds: 90,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workout-exercises", id] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const addCardioItem = useMutation({
    mutationFn: async () => {
      const finalName = selectedCardio === "Outro" ? customCardioName.trim() : selectedCardio;
      if (!finalName) throw new Error("Informe o nome do cardio ou esporte");

      const durMin = parseInt(cardioDuration) || 20;
      const meta = findActivityByName(finalName);
      const isSportCategory = meta?.category === "esportes_coletivos" ||
        meta?.category === "esportes_raquete" ||
        meta?.category === "lutas_artes_marciais" ||
        meta?.category === "danca";
      const muscleGroup = isSportCategory ? "Esportes" : "Cardio";

      // Busca ou cria o registro em exercises
      const { data: existingEx } = await supabase
        .from("exercises")
        .select("id")
        .eq("name", finalName)
        .maybeSingle();

      let exId = existingEx?.id;
      if (!exId) {
        const { data: newEx, error: newErr } = await supabase
          .from("exercises")
          .insert({
            name: finalName,
            muscle_group: muscleGroup,
            is_default: false,
            created_by: user.id,
          })
          .select("id")
          .single();
        if (newErr) throw newErr;
        exId = newEx.id;
      }

      // Monta anotação estruturada (ex: Distância: 3.5km, Intensidade: moderada)
      const details: string[] = [];
      if (cardioDistance) details.push(`Distância planejada: ${cardioDistance} km`);
      if (cardioIntensity) details.push(`Intensidade: ${cardioIntensity}`);
      if (cardioNotes.trim()) details.push(cardioNotes.trim());
      const finalNotes = details.join(" · ") || null;

      const maxIdx = (items as any[]).reduce((m, it) => Math.max(m, it.order_idx ?? 0), -1);

      const { writeInsert } = await import("@/lib/offline-writes");
      await writeInsert("workout_exercises", {
        workout_id: id,
        exercise_id: exId,
        order_idx: maxIdx + 1,
        target_sets: 1, // 1 bloco de cardio
        target_reps: `${durMin} min`,
        target_rest_seconds: 60,
        notes: finalNotes,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workout-exercises", id] });
      qc.invalidateQueries({ queryKey: ["exercises"] });
      toast.success("Cardio / Esporte adicionado ao treino!");
      setAddOpen(false);
      setCardioDistance("");
      setCardioNotes("");
    },
    onError: (e: any) => toast.error(e.message || "Erro ao adicionar cardio"),
  });

  const addedIds = useMemo(() => new Set((items as any[]).map((it) => it.exercise_id)), [items]);
  useEffect(() => { pendingAddsRef.current = 0; }, [items]);

  const updateItem = useMutation({
    mutationFn: async ({ itemId, patch }: { itemId: string; patch: any }) => {
      const { writeUpdate } = await import("@/lib/offline-writes");
      await writeUpdate("workout_exercises", { id: itemId }, patch);
    },
    onMutate: async ({ itemId, patch }) => {
      await qc.cancelQueries({ queryKey: ["workout-exercises", id] });
      const prev = qc.getQueryData<any[]>(["workout-exercises", id]);
      qc.setQueryData<any[]>(["workout-exercises", id], (old = []) =>
        old.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
      );
      return { prev };
    },
    onError: (_e, _v, ctx: any) => { if (ctx?.prev) qc.setQueryData(["workout-exercises", id], ctx.prev); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workout-exercises", id] }),
  });

  // Histórico por exercício, em qualquer treino (atual ou antigo), e não só neste plano.
  const exerciseIds = useMemo(() => Array.from(new Set(items.map((it: any) => it.exercise_id as string))), [items]);
  const { data: recentSets = [] } = useQuery({
    enabled: exerciseIds.length > 0 && !!workout?.user_id,
    queryKey: ["workout-recent-sets", id, workout?.user_id, exerciseIds],
    queryFn: async () => {
      const { data } = await supabase
        .from("session_sets")
        .select("weight_kg, reps, rpe, set_number, session_id, completed_at, exercise_id, sessions!inner(user_id)")
        .eq("sessions.user_id", workout!.user_id)
        .in("exercise_id", exerciseIds)
        .order("completed_at", { ascending: false })
        .limit(1000);
      return data ?? [];
    },
  });
  const lastByExercise = useMemo(() => lastSessionByExercise(recentSets as any[]), [recentSets]);

  // Cardio sessions imported from watch/app linked to THIS workout — last 14 days.
  const { data: cardioLoads = [] } = useQuery({
    queryKey: ["workout-recent-cardio", id, user.id],
    queryFn: async (): Promise<CardioLoad[]> => {
      const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
      const { data } = await supabase
        .from("sessions")
        .select("started_at, ended_at, avg_hr, max_hr, calories, distance_m, activity_type")
        .eq("user_id", user.id)
        .eq("workout_id", id)
        .neq("source", "manual")
        .gte("started_at", since)
        .order("started_at", { ascending: false });
      return (data ?? []) as CardioLoad[];
    },
  });

  const suggestionsByItem = useMemo(() => {
    const map = new Map<string, Suggestion>();
    for (const it of items as any[]) {
      const rows = (recentSets as any[]).filter((r) => r.exercise_id === it.exercise_id);
      map.set(
        it.id,
        suggestAdjustment({
          currentWeight: it.target_weight_kg ?? null,
          currentRest: it.target_rest_seconds,
          repRange: it.target_reps,
          rows,
          cardioLoads,
        }),
      );
    }
    return map;
  }, [items, recentSets, cardioLoads]);

  const pendingSuggestions = useMemo(() => {
    const out: { itemId: string; patch: any }[] = [];
    for (const it of items as any[]) {
      const s = suggestionsByItem.get(it.id);
      if (!s) continue;
      const change = hasChange(s, it.target_weight_kg ?? null, it.target_rest_seconds);
      if (!change.any) continue;
      const patch: any = {};
      if (change.loadChanged) patch.target_weight_kg = s.suggested_weight_kg;
      if (change.restChanged) patch.target_rest_seconds = s.suggested_rest_seconds;
      out.push({ itemId: it.id, patch });
    }
    return out;
  }, [items, suggestionsByItem]);

  const applyAll = useMutation({
    mutationFn: async () => {
      const { writeUpdate } = await import("@/lib/offline-writes");
      for (const { itemId, patch } of pendingSuggestions) {
        await writeUpdate("workout_exercises", { id: itemId }, patch);
      }
      return pendingSuggestions.length;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ["workout-exercises", id] });
      toast.success(`${n} ajuste${n === 1 ? "" : "s"} aplicado${n === 1 ? "" : "s"}.`);
    },
    onError: (e: any) => toast.error(e.message ?? "Falha ao aplicar sugestões"),
  });


  const removeItem = useMutation({
    mutationFn: async (itemId: string) => {
      const { writeDelete } = await import("@/lib/offline-writes");
      await writeDelete("workout_exercises", { id: itemId });
      return itemId;
    },
    onMutate: async (itemId: string) => {
      await qc.cancelQueries({ queryKey: ["workout-exercises", id] });
      const prev = qc.getQueryData<any[]>(["workout-exercises", id]);
      // Guarda uma cópia do registro ANTES de remover da cache, para o "Desfazer".
      const snapshot = (prev ?? []).find((it) => it.id === itemId) ?? null;
      qc.setQueryData<any[]>(["workout-exercises", id], (old = []) => old.filter((it) => it.id !== itemId));
      return { prev, snapshot };
    },
    onError: (_e, _id, ctx: any) => { if (ctx?.prev) qc.setQueryData(["workout-exercises", id], ctx.prev); },
    onSuccess: (_itemId, _vars, ctx: any) => {
      const snapshot = ctx?.snapshot ?? null;
      qc.invalidateQueries({ queryKey: ["workout-exercises", id] });
      toastUndo({
        message: "Exercício removido",
        description: snapshot?.exercises?.name ?? undefined,
        onUndo: async () => {
          if (!snapshot) throw new Error("Não há dados para restaurar");
          const { writeInsert } = await import("@/lib/offline-writes");
          await writeInsert("workout_exercises", stripGenerated(snapshot));
        },
        onRestored: () => qc.invalidateQueries({ queryKey: ["workout-exercises", id] }),
        onRedo: async () => {
          const { writeDelete } = await import("@/lib/offline-writes");
          await writeDelete("workout_exercises", { id: snapshot.id });
        },
        onRedone: () => qc.invalidateQueries({ queryKey: ["workout-exercises", id] }),

      });
    },
  });



  const startSession = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase
        .from("sessions")
        .insert({ user_id: user.id, workout_id: id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (s) => navigate({ to: "/app/sessao/$id", params: { id: s.id } }),
  });

  if (!workout) return <PageSkeleton />;

  return (
    <TooltipProvider delayDuration={200}>
    <div className="app-container pt-6">

      <Link to="/app/treinos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Voltar
      </Link>

      <div className="mt-4 flex items-start gap-3">
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
          {workout.label}
        </span>
        <div className="min-w-0 flex-1">
          <Input
            className="border-0 bg-transparent p-0 text-2xl font-bold tracking-tight shadow-none focus-visible:ring-0"
            defaultValue={workout.name}
            onBlur={(e) => e.target.value !== workout.name && updateWorkout.mutate({ name: e.target.value })}
          />
          <Textarea
            className="mt-1 min-h-8 resize-none border-0 bg-transparent p-0 text-sm text-muted-foreground shadow-none focus-visible:ring-0"
            defaultValue={workout.notes ?? ""}
            placeholder="Adicione uma nota (ex: peito e tríceps, 2ª feira)"
            onBlur={(e) => e.target.value !== (workout.notes ?? "") && updateWorkout.mutate({ notes: e.target.value })}
          />
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <Button className="flex-1" onClick={() => startSession.mutate()} disabled={items.length === 0 || startSession.isPending}>
          <Play className="size-4" /> Iniciar treino
        </Button>
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogTrigger asChild>
            <Button variant="outline"><Plus className="size-4" /> Adicionar</Button>
          </DialogTrigger>
          <DialogContent className="max-h-[85vh] overflow-hidden flex flex-col">
            <DialogHeader>
              <DialogTitle>Adicionar ao treino</DialogTitle>
            </DialogHeader>

            {/* Tabs de Seleção: Musculação vs Cardio */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-muted/60 rounded-xl">
              <button
                type="button"
                onClick={() => setAddTab("musculacao")}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition-all ${
                  addTab === "musculacao"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Dumbbell className="size-4" />
                Musculação
              </button>
              <button
                type="button"
                onClick={() => setAddTab("cardio")}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition-all ${
                  addTab === "cardio"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ActivityIcon className="size-4" />
                Cardio / Esporte
              </button>
            </div>

            {addTab === "musculacao" ? (
              <div className="space-y-3 overflow-hidden flex flex-col flex-1">
                <div className="flex gap-2">
                  <Input placeholder="Buscar exercício..." value={search} onChange={(e) => setSearch(e.target.value)} />
                  <Select value={muscleFilter} onValueChange={setMuscleFilter}>
                    <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Todos os grupos</SelectItem>
                      {muscleGroups.map((g) => (
                        <SelectItem key={g} value={g}>{g}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="max-h-[45vh] space-y-1 overflow-y-auto pr-1">
                  {filtered.map((e) => {
                    const added = addedIds.has(e.id);
                    return (
                      <div key={e.id} className="flex items-center">
                      <button
                        onClick={() => {
                          if (added) return;
                          const maxIdx = (items as any[]).reduce((m, it) => Math.max(m, it.order_idx ?? 0), -1);
                          addExercise.mutate({ exerciseId: e.id, orderIdx: maxIdx + 1 + pendingAddsRef.current++ });
                        }}
                        disabled={added || addExercise.isPending}
                        className="flex min-w-0 flex-1 items-center justify-between rounded-lg p-3 text-left transition-colors hover:bg-secondary disabled:cursor-default"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{e.name}</p>
                          <p className="text-xs text-muted-foreground">{e.muscle_group}{e.equipment && ` · ${e.equipment}`}</p>
                        </div>
                        {added ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            <Check className="size-3" /> Adicionado
                          </span>
                        ) : (
                          <Plus className="size-4 text-muted-foreground" />
                        )}
                      </button>
                      <ExerciseDemo exercise={e} variant="icon" />
                      </div>
                    );
                  })}
                  {filtered.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">Nenhum exercício encontrado.</p>}
                </div>
              </div>
            ) : (
              <div className="space-y-3 overflow-y-auto max-h-[55vh] pr-1">
                <p className="text-xs text-muted-foreground">
                  Planeje esteira, bike, corrida, vôlei ou qualquer atividade aeróbica dentro deste treino.
                </p>
                <div>
                  <Label className="text-xs font-semibold mb-1.5 block">Modalidade</Label>
                  <ActivitySelector
                    selectedActivity={selectedCardio}
                    onSelectActivity={setSelectedCardio}
                    customActivityName={customCardioName}
                    onChangeCustomName={setCustomCardioName}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs font-semibold">Duração prevista (min)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={300}
                      value={cardioDuration}
                      onChange={(e) => setCardioDuration(e.target.value)}
                      placeholder="20"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Distância prevista (km)</Label>
                    <Input
                      type="number"
                      step="0.1"
                      min={0}
                      value={cardioDistance}
                      onChange={(e) => setCardioDistance(e.target.value)}
                      placeholder="Ex: 3.0"
                      className="mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs font-semibold">Intensidade planejada</Label>
                    <Select value={cardioIntensity} onValueChange={setCardioIntensity}>
                      <SelectTrigger className="mt-1">
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="leve">Leve</SelectItem>
                        <SelectItem value="moderada">Moderada</SelectItem>
                        <SelectItem value="intensa">Intensa</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Notas (opcional)</Label>
                    <Input
                      value={cardioNotes}
                      onChange={(e) => setCardioNotes(e.target.value)}
                      placeholder="Ex: No fim do treino"
                      className="mt-1"
                    />
                  </div>
                </div>
              </div>
            )}

            <DialogFooter className="mt-2 pt-2 border-t flex flex-row items-center justify-between sm:justify-end gap-2">
              <Button variant="outline" onClick={() => setAddOpen(false)}>Fechar</Button>
              {addTab === "cardio" && (
                <Button
                  onClick={() => addCardioItem.mutate()}
                  disabled={addCardioItem.isPending}
                  className="gap-1.5 font-semibold"
                >
                  <Plus className="size-4" />
                  Adicionar ao treino
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {cardioLoads.length > 0 && (() => {
        const first = suggestionsByItem.values().next().value;
        const fatigue = first?.cardioFatigue;
        if (!fatigue || fatigue.level === "none") return null;
        const isHigh = fatigue.level === "high";
        return (
          <div className={`mt-3 flex items-center gap-3 rounded-xl border p-3 ${isHigh ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10"}`}>
            <HeartPulse className={`size-4 shrink-0 ${isHigh ? "text-destructive" : "text-amber-600"}`} />
            <p className="min-w-0 flex-1 text-xs">
              <span className="font-semibold text-foreground">
                {isHigh ? "Recuperação recomendada" : "Cardio recente moderado"}
              </span>
              <span className="text-muted-foreground"> · {fatigue.summary}. Ajustes de descanso já refletem isso.</span>
            </p>
          </div>
        );
      })()}

      {pendingSuggestions.length > 0 && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 p-3">
          <Sparkles className="size-4 shrink-0 text-accent" />
          <p className="min-w-0 flex-1 text-xs">
            <span className="font-medium text-foreground">{pendingSuggestions.length} ajuste{pendingSuggestions.length === 1 ? "" : "s"} sugerido{pendingSuggestions.length === 1 ? "" : "s"}</span>
            <span className="text-muted-foreground"> com base nas últimas sessões.</span>
          </p>
          <Button size="sm" variant="secondary" onClick={() => applyAll.mutate()} disabled={applyAll.isPending}>
            Aplicar tudo
          </Button>
        </div>
      )}


      <div className="mt-6 grid gap-3 lg:grid-cols-2">
        {items.length === 0 && (
          <div className="card-soft p-6 text-center text-sm text-muted-foreground">
            Adicione exercícios para começar.
          </div>
        )}
        {items.map((it: any, idx: number) => {
          const isCardio = it.exercises?.muscle_group === "Cardio" || it.exercises?.muscle_group === "Esportes";

          return (
            <div key={it.id} className={`card-soft p-4 ${isCardio ? "border border-brand/40 bg-brand/5" : ""}`}>
              <div className="flex items-start gap-2">
                {!it.exercises ? (
                  <GripVertical className="mt-1 size-4 text-muted-foreground" />
                ) : (
                  <ExerciseDemo exercise={it.exercises} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="space-y-1">
                    {isCardio && (
                      <span className="inline-block rounded-md bg-brand/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground">
                        Cardio / Esporte
                      </span>
                    )}
                    <p className="font-semibold leading-tight">{idx + 1}. {it.exercises?.name}</p>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {isCardio ? "Atividade Aeróbica" : `${it.exercises?.muscle_group}${it.exercises?.equipment ? ` · ${it.exercises.equipment}` : ""}`}
                    {it.notes && !isCardio ? ` · ${it.notes}` : ""}
                  </p>
                </div>
                <button
                  onClick={() => removeItem.mutate(it.id)}
                  className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>

              {isCardio ? (
                <div className="mt-3 space-y-3">
                  <FieldText
                    label="Duração planejada"
                    value={it.target_reps || "20 min"}
                    onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { target_reps: v } })}
                  />
                  <FieldLongText
                    label="Como fazer"
                    placeholder="Inclinação, velocidade, tempo de cada etapa..."
                    value={it.notes || ""}
                    onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { notes: v.trim() || null } })}
                  />
                </div>
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    <FieldNum label="Séries" value={it.target_sets} onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { target_sets: v } })} />
                    <FieldText label="Reps" value={it.target_reps} onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { target_reps: v } })} />
                    <FieldNum label="Carga (kg)" step={0.5} value={it.target_weight_kg ?? ""} onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { target_weight_kg: v || null } })} />
                    <FieldNum label="Desc. (s)" value={it.target_rest_seconds} onSave={(v) => updateItem.mutate({ itemId: it.id, patch: { target_rest_seconds: v } })} />
                  </div>
                  {lastByExercise.has(it.exercise_id) && <LastTimeHint reference={lastByExercise.get(it.exercise_id)!} />}
                  <SuggestionRow
                    suggestion={suggestionsByItem.get(it.id)}
                    currentWeight={it.target_weight_kg ?? null}
                    currentRest={it.target_rest_seconds}
                    onApply={(patch) => updateItem.mutate({ itemId: it.id, patch })}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
    </TooltipProvider>
  );
}


function FieldNum({ label, value, onSave, step }: { label: string; value: any; step?: number; onSave: (v: number) => void }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <Input
        type="number"
        step={step ?? 1}
        defaultValue={value ?? ""}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (!Number.isNaN(n) && String(n) !== String(value)) onSave(n);
        }}
        className="mt-0.5 h-9 px-2 text-sm"
      />
    </label>
  );
}
function FieldText({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <Input
        defaultValue={value}
        onBlur={(e) => e.target.value !== value && onSave(e.target.value)}
        className="mt-0.5 h-9 px-2 text-sm"
      />
    </label>
  );
}

function SuggestionRow({
  suggestion,
  currentWeight,
  currentRest,
  onApply,
}: {
  suggestion: Suggestion | undefined;
  currentWeight: number | null;
  currentRest: number;
  onApply: (patch: { target_weight_kg?: number | null; target_rest_seconds?: number }) => void;
}) {
  if (!suggestion) return null;
  const change = hasChange(suggestion, currentWeight, currentRest);
  const noData = suggestion.sessions.length < 2;

  if (noData) {
    return (
      <p className="mt-2 text-[11px] text-muted-foreground">Sem dados suficientes ainda — registre pelo menos 2 sessões.</p>
    );
  }

  if (!change.any) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <p className="mt-2 inline-flex cursor-help items-center gap-1 text-[11px] text-muted-foreground">
            <Minus className="size-3" /> Progresso ok — manter carga e descanso
          </p>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">{suggestion.reason}</TooltipContent>
      </Tooltip>
    );
  }

  const patch: { target_weight_kg?: number | null; target_rest_seconds?: number } = {};
  if (change.loadChanged) patch.target_weight_kg = suggestion.suggested_weight_kg;
  if (change.restChanged && suggestion.suggested_rest_seconds != null) patch.target_rest_seconds = suggestion.suggested_rest_seconds;

  const loadIcon =
    suggestion.loadDirection === "up" ? <TrendingUp className="size-3" /> :
    suggestion.loadDirection === "down" ? <TrendingDown className="size-3" /> : null;
  const restIcon =
    suggestion.restDirection === "up" ? <TrendingUp className="size-3" /> :
    suggestion.restDirection === "down" ? <TrendingDown className="size-3" /> : null;

  const tone =
    suggestion.loadDirection === "up"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : suggestion.loadDirection === "down"
      ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      : "border-border bg-secondary/40 text-foreground";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => onApply(patch)}
          className={`mt-2 flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs hover:brightness-110 ${tone}`}
        >
          <Sparkles className="size-3 shrink-0" />
          <span className="min-w-0 flex-1">
            Sugestão:
            {change.loadChanged && (
              <span className="ml-1 inline-flex items-center gap-1 font-medium">
                {loadIcon} {suggestion.suggested_weight_kg}kg
              </span>
            )}
            {change.loadChanged && change.restChanged && <span className="mx-1 opacity-60">·</span>}
            {change.restChanged && (
              <span className="inline-flex items-center gap-1 font-medium">
                {restIcon} descanso {suggestion.suggested_rest_seconds}s
              </span>
            )}
          </span>
          <span className="shrink-0 text-[10px] opacity-70">tocar p/ aplicar</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{suggestion.reason}</TooltipContent>
    </Tooltip>
  );
}

function FieldLongText({ label, value, placeholder, onSave }: { label: string; value: string; placeholder?: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Textarea
        value={v}
        placeholder={placeholder}
        rows={Math.min(14, Math.max(3, Math.ceil(v.length / 38) + v.split("\n").length - 1))}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onSave(v)}
        className="mt-1 text-sm leading-relaxed"
      />
    </label>
  );
}
