import { useEffect, useState, type ReactNode } from "react";
import { Dumbbell, ExternalLink, Maximize2, Play } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { hasDemo, videoSearchUrl } from "@/lib/exercise-demo";

export type DemoExercise = {
  name: string;
  image_url?: string | null;
  muscle_group?: string | null;
  equipment?: string | null;
  instructions?: string | null;
};

/** GIF do exercício. As fotos em dois quadros (0.jpg/1.jpg) são alternadas para simular o movimento. */
function DemoMedia({ url, name, className, fallback }: { url?: string | null; name: string; className?: string; fallback: ReactNode }) {
  const [frame, setFrame] = useState(0);
  const [failed, setFailed] = useState(false);
  const twoFrames = !!url && /\/0\.jpg$/.test(url);

  useEffect(() => setFailed(false), [url]);
  useEffect(() => {
    if (!twoFrames || failed) return;
    const t = setInterval(() => setFrame((f) => 1 - f), 900);
    return () => clearInterval(t);
  }, [twoFrames, failed]);

  if (!hasDemo(url) || failed) return <>{fallback}</>;
  const base = twoFrames && frame === 1 ? url!.replace(/0\.jpg$/, "1.jpg") : url!;
  // Evita um 404 antigo preso no cache de navegadores e PWAs.
  const src = `${base}${base.includes("?") ? "&" : "?"}v=2`;
  return (
    <img
      src={src}
      alt={`Demonstração: ${name}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

/** Miniatura (ou botão) que abre a demonstração ampliada, as instruções e a busca de vídeo. */
export function ExerciseDemo({ exercise, variant = "thumb" }: { exercise: DemoExercise; variant?: "thumb" | "icon" }) {
  const { name, image_url: url, instructions } = exercise;
  const detail = [exercise.muscle_group, exercise.equipment].filter(Boolean).join(" · ");

  return (
    <Dialog>
      <DialogTrigger asChild>
        {variant === "icon" ? (
          <button
            type="button"
            aria-label={`Ver como fazer ${name}`}
            className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <Play className="size-4" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Ver como fazer ${name}`}
            className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-white text-neutral-500 ring-1 ring-border"
          >
            <DemoMedia
              url={url}
              name={name}
              className="size-full object-cover"
              fallback={
                <span className="flex size-full flex-col items-center justify-center gap-1 text-[10px] font-semibold">
                  <Dumbbell className="size-5" /> Ver vídeo
                </span>
              }
            />
            {hasDemo(url) && (
              <span className="absolute bottom-1 right-1 grid size-5 place-items-center rounded bg-black/60 text-white">
                <Maximize2 className="size-3" />
              </span>
            )}
          </button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 text-left leading-snug">{name}</DialogTitle>
          <DialogDescription className="text-left">{detail || "Como fazer o exercício"}</DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-xl bg-white">
          <DemoMedia
            url={url}
            name={name}
            className="mx-auto max-h-[50dvh] w-full object-contain"
            fallback={
              <p className="px-6 py-10 text-center text-sm text-neutral-600">
                Ainda não há animação deste exercício. Veja um vídeo abaixo.
              </p>
            }
          />
        </div>
        {instructions && <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{instructions}</p>}
        <a
          href={videoSearchUrl(name)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          <Play className="size-4 fill-current" /> Ver vídeos no YouTube <ExternalLink className="size-3.5" />
        </a>
      </DialogContent>
    </Dialog>
  );
}
