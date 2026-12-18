-- Já aplicada via MCP.
-- Limite mensal por categoria de despesa (opcional) e "Abate de" nas receitas que devolvem um gasto.
-- limite_mensal: teto do mês; o gasto é somado pela DATA do lançamento (não pela fatura) — ver somarGastoPorCategoria (js/api.js)
--   e textoLimiteCategoria (supabase/functions/telegram-webhook/lancamentos.ts).
-- categoria_abatida: numa receita de Racha/Reembolso (ou num Estorno de cartão), a categoria de despesa cujo gasto ela abate.
alter table public.menu_itens add column if not exists limite_mensal numeric(12,2);
alter table public.menu_itens drop constraint if exists menu_itens_limite_mensal_positivo;
alter table public.menu_itens add constraint menu_itens_limite_mensal_positivo check (limite_mensal is null or limite_mensal > 0);
alter table public.transacoes add column if not exists categoria_abatida text;
-- a soma do mês filtra por usuário e data
create index if not exists transacoes_user_data_idx on public.transacoes (user_id, data);
