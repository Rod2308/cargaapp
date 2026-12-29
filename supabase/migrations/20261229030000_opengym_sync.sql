-- Integração com o openGym: o Carga funciona como a pasta WebDAV de backup dele.
CREATE TABLE IF NOT EXISTS public.opengym_links (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  last_error text,
  last_summary jsonb,
  -- O que já veio de lá ({ id: impressão digital }): o que for apagado no Carga não volta.
  imported jsonb NOT NULL DEFAULT '{}'::jsonb,
  routines jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS public.opengym_backups (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  content text NOT NULL,
  size integer NOT NULL,
  workouts integer NOT NULL DEFAULT 0,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, name)
);
ALTER TABLE public.opengym_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opengym_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.opengym_links, public.opengym_backups FROM anon, authenticated;
GRANT ALL ON public.opengym_links, public.opengym_backups TO service_role;
-- O app só enxerga a situação da própria conexão, nunca a senha.
GRANT SELECT (user_id, created_at, last_sync_at, last_error, last_summary) ON public.opengym_links TO authenticated;
DROP POLICY IF EXISTS "own opengym link" ON public.opengym_links;
CREATE POLICY "own opengym link" ON public.opengym_links FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE UNIQUE INDEX IF NOT EXISTS sessions_user_opengym_uk
  ON public.sessions (user_id, source_id) WHERE source_platform = 'opengym';

-- Cria (ou troca) a senha da conexão. Ela só aparece nesta resposta.
CREATE OR REPLACE FUNCTION public.opengym_connect() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid uuid := auth.uid();
  token text := encode(extensions.gen_random_bytes(16), 'hex');
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  INSERT INTO public.opengym_links (user_id, token_hash)
  VALUES (uid, encode(extensions.digest(token, 'sha256'), 'hex'))
  ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, last_error = NULL;
  RETURN token;
END $$;

CREATE OR REPLACE FUNCTION public.opengym_disconnect() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.opengym_backups WHERE user_id = auth.uid();
  DELETE FROM public.opengym_links WHERE user_id = auth.uid();
END $$;
REVOKE ALL ON FUNCTION public.opengym_connect(), public.opengym_disconnect() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.opengym_connect(), public.opengym_disconnect() TO authenticated;
