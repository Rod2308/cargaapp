import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check, Copy, Loader2, Unlink, Watch } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

const db = supabase as any; // tabela e funções novas ainda fora dos tipos gerados

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-3">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        <p className="break-all font-mono text-xs">{value}</p>
      </div>
      <Button
        size="icon"
        variant="secondary"
        aria-label={`Copiar ${label.toLowerCase()}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            toast.error("Não consegui copiar. Segure o texto para copiar à mão.");
          }
        }}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </Button>
    </div>
  );
}

export function OpenGymConnect({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: link, isLoading, isError } = useQuery({
    queryKey: ["opengym-link", userId],
    retry: false,
    refetchInterval: password ? 5000 : false,
    queryFn: async () => {
      const { data, error } = await db
        .from("opengym_links")
        .select("created_at, last_sync_at, last_error, last_summary")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data as {
        last_sync_at: string | null;
        last_error: string | null;
        last_summary: { workouts: number; updated: number; sets: number; routines: number } | null;
      } | null;
    },
  });

  // O espelho do Lovable usa outro banco, sem esta integração.
  if (isLoading || isError) return null;

  async function connect() {
    setBusy(true);
    const { data, error } = await db.rpc("opengym_connect");
    setBusy(false);
    if (error) return toast.error("Não consegui criar a conexão. Tente de novo.");
    setPassword(data);
    qc.invalidateQueries({ queryKey: ["opengym-link"] });
  }

  async function disconnect() {
    if (!window.confirm("Desconectar o openGym? Os treinos que já vieram ficam no Carga; os backups guardados aqui são apagados.")) return;
    setBusy(true);
    const { error } = await db.rpc("opengym_disconnect");
    setBusy(false);
    if (error) return toast.error("Não consegui desconectar. Tente de novo.");
    setPassword(null);
    qc.invalidateQueries({ queryKey: ["opengym-link"] });
  }

  const s = link?.last_summary;
  return (
    <div className="card-soft mt-6 space-y-4 p-5">
      <div className="flex items-center gap-2">
        <Watch className="size-5 text-brand" />
        <h2 className="text-lg font-semibold">openGym e Apple Watch</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Leva seus treinos e cargas do Carga para o openGym e traz de volta o que você fizer lá, inclusive pelo relógio.
      </p>

      {link && (
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs" role="status">
          {link.last_error ? (
            <p className="text-destructive">A última sincronização falhou: {link.last_error}</p>
          ) : link.last_sync_at ? (
            <>
              <p className="font-medium">Última sincronização: {format(new Date(link.last_sync_at), "dd/MM/yyyy 'às' HH:mm")}</p>
              {s && (
                <p className="mt-0.5 text-muted-foreground">
                  {s.workouts || s.updated || s.routines
                    ? `${s.workouts} treino(s) novo(s), ${s.updated} atualizado(s), ${s.sets} série(s), ${s.routines} ficha(s)`
                    : "Nada novo para trazer"}
                </p>
              )}
            </>
          ) : (
            <p>Conexão criada. Aguardando o primeiro envio do openGym.</p>
          )}
        </div>
      )}

      {password && (
        <div className="space-y-2">
          <CopyRow label="Endereço da pasta" value={`${window.location.origin}/api/public/opengym/`} />
          <CopyRow label="Usuário" value="carga" />
          <CopyRow label="Senha" value={password} />
          <p className="text-[11px] text-muted-foreground">
            A senha só aparece agora. Ela dá acesso aos seus treinos: não compartilhe.
          </p>
        </div>
      )}

      {(password || link) && (
        <ol className="list-decimal space-y-1.5 pl-5 text-xs">
          <li>No openGym do iPhone: <strong>Configurações → Integrações → Cópia WebDAV</strong>.</li>
          <li>Cole o endereço, o usuário e a senha, e toque em <strong>Conectar</strong>.</li>
          <li>
            Toque em <strong>Restaurar de uma cópia</strong> e escolha <strong>2099-01-01</strong>: são seus treinos e cargas do Carga.
            Se ele perguntar, escolha <strong>Juntar os treinos</strong>.
          </li>
          <li>
            Depois de treinar, abra <strong>Cópia WebDAV</strong> no openGym e toque em <strong>Fazer cópia agora</strong>: o treino entra
            aqui na hora. Sozinho, ele só envia quando está aberto no iPhone e a última cópia tem mais de 20 horas.
          </li>
          <li>
            Cardio pelo relógio: inicie a ficha, caminhe e finalize. O Carga registra o tempo total e os batimentos. Para guardar também
            velocidade e inclinação, marque a série no iPhone.
          </li>
        </ol>
      )}

      <Button onClick={connect} disabled={busy} variant={link ? "outline" : "default"} className="w-full">
        {busy && <Loader2 className="size-4 animate-spin" />}
        {link ? "Gerar nova senha" : "Conectar openGym"}
      </Button>
      {link && (
        <Button onClick={disconnect} disabled={busy} variant="ghost" className="w-full text-destructive">
          <Unlink className="size-4" /> Desconectar
        </Button>
      )}
    </div>
  );
}
