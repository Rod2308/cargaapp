-- Agendador das notificações. Rode com a URL e a chave PUBLICÁVEL do projeto.
-- Cada job só chama a rota quando há algo vencendo, para não gastar execuções.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
-- Os jobs são criados por projeto (dependem da URL): carga-rest-push (5 s),
-- carga-push-outbox (30 s), carga-reminders (10 min) e carga-cron-cleanup (diário).
