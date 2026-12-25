-- Treinos antigos: NULL = treino atual; preenchido = arquivado em "Antigos".
ALTER TABLE public.workouts ADD COLUMN IF NOT EXISTS archived_at timestamptz;
NOTIFY pgrst, 'reload schema';
