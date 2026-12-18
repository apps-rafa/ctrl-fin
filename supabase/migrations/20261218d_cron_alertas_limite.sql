-- Já aplicada via MCP, depois do deploy da Edge Function com a tarefa "limites".
-- Alertas de limite mensal (80% e 100%): a cada 10 minutos o telegram-webhook confere o gasto do mês de quem tem
-- limite e avisa pelo Telegram (ou notificação no aparelho). Cada aviso sai uma vez (chave em alertas_bot).
-- Ver supabase/functions/telegram-webhook/alertas-limite.ts.
select cron.unschedule('alertas-limite') where exists (select 1 from cron.job where jobname = 'alertas-limite');
select cron.schedule('alertas-limite', '*/10 * * * *', $$
  select net.http_post(url := 'https://hhmuqgkabknquvhxafmf.supabase.co/functions/v1/telegram-webhook',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select valor from public.app_cron_segredo where nome='tarefas')),
    body := '{"tarefa":"limites"}'::jsonb);
$$);
