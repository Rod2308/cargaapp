import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Route as AuthedRoute } from "./route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Plus, Trash2, ChevronRight, ChevronDown, Dumbbell, Archive, ArchiveRestore } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { toastUndo, stripGenerated } from "@/lib/undo";
import { splitWorkouts } from "@/lib/workout-archive";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OldWorkoutLoads } from "@/components/OldWorkoutLoads";

import { CardioRecoveryAlert } from "@/components/CardioRecoveryAlert";
import { ImportWorkoutPlanDialog } from "@/components/ImportWorkoutPlanDialog";
import { AiWorkoutGenerator } from "@/components/AiWorkoutGenerator";
import { EmptyState } from "@/components/EmptyState";
import { GridSkeleton } from "@/components/LoadingState";

export const Route = createFileRoute("/_authenticated/app/treinos/")({
  component: TreinosList,
});

function TreinosList() {
  const { user } = AuthedRoute.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("A");
  const [name, setName] = useState("");

  const { data: workouts = [], isLoading } = useQuery({
    queryKey: ["workouts", user.id],
    queryFn: async () => {
      const { data } = await supabase.from("workouts").select("*").eq("user_id", user.id).order("order_idx");
      return data ?? [];
    },
  });

  const { current, old } = splitWorkouts(workouts);
  const [openLoads, setOpenLoads] = useState<string | null>(null);

  // Arquivar/reativar não altera séries nem cargas registradas.
  const setArchived = useMutation({
    mutationFn: async ({ ids, at }: { ids: string[]; at: string | null }) => {
      const { writeUpdate } = await import("@/lib/offline-writes");
      for (const id of ids) await writeUpdate("workouts", { id }, { archived_at: at });
    },
    onMutate: async ({ ids, at }) => {
      await qc.cancelQueries({ queryKey: ["workouts", user.id] });
      const prev = qc.getQueryData<any[]>(["workouts", user.id]);
      qc.setQueryData<any[]>(["workouts", user.id], (list = []) =>
        list.map((w) => (ids.includes(w.id) ? { ...w, archived_at: at } : w)),
      );
      return { prev };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["workouts", user.id], ctx.prev);
      toast.error(e?.message ?? "Não foi possível mover o treino");
    },
    onSuccess: (_r, { ids, at }) => {
      const many = ids.length > 1;
      toast.success(
        at
          ? many ? `${ids.length} treinos movidos para Antigos` : "Treino movido para Antigos"
          : many ? `${ids.length} treinos voltaram para Atuais` : "Treino voltou para Atuais",
        at ? { action: { label: "Desfazer", onClick: () => setArchived.mutate({ ids, at: null }) } } : undefined,
      );
    },
    onSettled: () => {
      // Offline, a mudança está na fila: refazer a busca traria o estado antigo.
      if (navigator.onLine) qc.invalidateQueries({ queryKey: ["workouts"] });
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const { writeInsert } = await import("@/lib/offline-writes");
      return await writeInsert("workouts", {
        user_id: user.id,
        label,
        name,
        order_idx: workouts.length,
      });
    },
    onSuccess: (w: any) => {
      qc.setQueryData<any[]>(["workouts", user.id], (old = []) => [...old, w]);
      qc.invalidateQueries({ queryKey: ["workouts"] });
      setOpen(false);
      setName("");
      navigate({ to: "/app/treinos/$id", params: { id: w.id }, search: { add: 1 } });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      // Snapshot dos exercícios para permitir "Desfazer" (o treino vem do onMutate).
      const { data: items } = await supabase.from("workout_exercises").select("*").eq("workout_id", id);
      const { writeDelete } = await import("@/lib/offline-writes");
      await writeDelete("workouts", { id });
      return { items: items ?? [] };
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ["workouts", user.id] });
      const prev = qc.getQueryData<any[]>(["workouts", user.id]);
      const workout = (prev ?? []).find((w) => w.id === id) ?? null;
      qc.setQueryData<any[]>(["workouts", user.id], (old = []) => old.filter((w) => w.id !== id));
      return { prev, workout };
    },
    onError: (_e, _id, ctx: any) => {
      if (ctx?.prev) qc.setQueryData(["workouts", user.id], ctx.prev);
    },
    onSuccess: (res: any, _id, ctx: any) => {
      const snap = { workout: ctx?.workout ?? null, items: res?.items ?? [] };

      qc.invalidateQueries({ queryKey: ["workouts"] });
      toastUndo({
        message: "Treino excluído",
        description: snap?.workout ? `${snap.workout.label} · ${snap.workout.name}` : undefined,
        onUndo: async () => {
          if (!snap?.workout) throw new Error("Não há dados para restaurar");
          const { error } = await supabase.from("workouts").insert(stripGenerated(snap.workout) as any);
          if (error) throw error;
          if (snap.items.length) {
            const { error: e2 } = await supabase
              .from("workout_exercises")
              .insert(snap.items.map((it: any) => stripGenerated(it)) as any);
            if (e2) throw e2;
          }
        },
        onRestored: () => qc.invalidateQueries({ queryKey: ["workouts"] }),
        onRedo: async () => {
          const { writeDelete } = await import("@/lib/offline-writes");
          await writeDelete("workouts", { id: snap.workout.id });
        },
        onRedone: () => qc.invalidateQueries({ queryKey: ["workouts"] }),

      });
    },
  });


  return (
    <div className="app-container pt-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Meus treinos</h1>
          <p className="mt-1 text-sm text-muted-foreground">Suas divisões A, B, C...</p>
        </div>
        <div className="flex gap-2">
          <ImportWorkoutPlanDialog userId={user.id} />
          <AiWorkoutGenerator userId={user.id} />
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline"><Plus className="size-4" /> Novo</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Novo treino</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="grid grid-cols-[80px_1fr] gap-3">
                <div className="space-y-1.5">
                  <Label>Letra</Label>
                  <Input maxLength={3} value={label} onChange={(e) => setLabel(e.target.value.toUpperCase())} />
                </div>
                <div className="space-y-1.5">
                  <Label>Nome</Label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Peito e tríceps" />
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => create.mutate()} disabled={!name || create.isPending}>Criar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </header>

      <div className="mt-5">
        <CardioRecoveryAlert userId={user.id} />
      </div>

      {isLoading ? (
        <div className="mt-5">
          <GridSkeleton count={4} itemHeight="h-24" />
        </div>
      ) : workouts.length === 0 ? (
        <EmptyState
          className="mt-5"
          icon={Dumbbell}
          title="Nenhum treino ainda"
          message="Toque em Novo para criar seu primeiro treino."
        />
      ) : (
        <Tabs defaultValue="atuais" className="mt-5">
          <TabsList className="grid h-auto w-full grid-cols-2 sm:w-80">
            <TabsTrigger value="atuais" className="min-h-11">Atuais ({current.length})</TabsTrigger>
            <TabsTrigger value="antigos" className="min-h-11">Antigos ({old.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="atuais" className="mt-4">
            {current.length === 0 ? (
              <EmptyState
                icon={Dumbbell}
                title="Nenhum treino atual"
                message="Crie um treino novo ou reative um da aba Antigos."
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {current.map((w) => (
                    <div key={w.id} className="card-soft flex items-center gap-2 p-4">
                      <span className="mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
                        {w.label}
                      </span>
                      <Link to="/app/treinos/$id" params={{ id: w.id }} className="min-w-0 flex-1">
                        <p className="line-clamp-2 font-semibold leading-snug">{w.name}</p>
                        {w.notes && <p className="truncate text-xs text-muted-foreground">{w.notes}</p>}
                      </Link>
                      <button
                        aria-label={`Mover ${w.name} para Antigos`}
                        title="Mover para Antigos"
                        disabled={setArchived.isPending}
                        onClick={() => setArchived.mutate({ ids: [w.id], at: new Date().toISOString() })}
                        className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
                      >
                        <Archive className="size-4" />
                      </button>
                      <Link
                        to="/app/treinos/$id"
                        params={{ id: w.id }}
                        aria-label={`Abrir ${w.name}`}
                        className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary"
                      >
                        <ChevronRight className="size-4" />
                      </Link>
                    </div>
                  ))}
                </div>
                {current.length > 1 && (
                  <Button
                    variant="outline"
                    className="mt-4 h-auto min-h-11 w-full whitespace-normal sm:w-auto"
                    disabled={setArchived.isPending}
                    onClick={() => {
                      if (confirm(`Mover os ${current.length} treinos atuais para Antigos? Nenhuma carga é apagada.`)) {
                        setArchived.mutate({ ids: current.map((w) => w.id), at: new Date().toISOString() });
                      }
                    }}
                  >
                    <Archive className="size-4" /> Vou trocar de treino: mover todos para Antigos
                  </Button>
                )}
              </>
            )}
          </TabsContent>

          <TabsContent value="antigos" className="mt-4">
            {old.length === 0 ? (
              <EmptyState
                icon={Archive}
                title="Nenhum treino antigo"
                message="Quando trocar de treino, mova o anterior para cá. As cargas ficam guardadas."
              />
            ) : (
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {old.map((w) => {
                  const expanded = openLoads === w.id;
                  return (
                    <div key={w.id} className="card-soft p-4">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-lg font-bold text-muted-foreground">
                          {w.label}
                        </span>
                        <Link to="/app/treinos/$id" params={{ id: w.id }} className="min-w-0 flex-1">
                          <p className="line-clamp-2 font-semibold leading-snug">{w.name}</p>
                          <p className="text-xs text-muted-foreground">
                            Em Antigos desde {format(new Date(w.archived_at!), "dd/MM/yyyy")}
                          </p>
                        </Link>
                        <button
                          aria-label={`Excluir ${w.name}`}
                          onClick={() => {
                            if (confirm(`Excluir "${w.name}" de vez? As séries continuam no Histórico, mas sem o nome do treino, e esta lista de cargas some.`)) {
                              remove.mutate(w.id);
                            }
                          }}
                          className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-destructive"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <Button
                          variant="outline"
                          className="h-11"
                          aria-expanded={expanded}
                          onClick={() => setOpenLoads(expanded ? null : w.id)}
                        >
                          <ChevronDown className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
                          {expanded ? "Ocultar cargas" : "Ver cargas"}
                        </Button>
                        <Button
                          variant="outline"
                          className="h-11"
                          disabled={setArchived.isPending}
                          onClick={() => setArchived.mutate({ ids: [w.id], at: null })}
                        >
                          <ArchiveRestore className="size-4" /> Reativar
                        </Button>
                      </div>
                      {expanded && (
                        <div className="mt-3 border-t border-border pt-2">
                          <OldWorkoutLoads workoutId={w.id} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
