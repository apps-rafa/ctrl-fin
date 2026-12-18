-- Já aplicada via MCP. Histórico do limite mensal de cada categoria de despesa: [{ "desde": "YYYY-MM", "valor": 1000 | null }, ...].
-- Cada mudança vale do mês "desde" em diante, até a próxima; valor null = sem limite a partir dali. Assim aumentar o limite
-- em janeiro não muda dezembro (meses passados ficam como rodaram). Fica na própria categoria para ir junto no backup,
-- acompanhar renomeações e sumir com ela. Leitura: limiteNoMes (js/menus-api.js e telegram-webhook/lancamentos.ts).
alter table public.menu_itens add column if not exists limites jsonb not null default '[]'::jsonb;
alter table public.menu_itens drop constraint if exists menu_itens_limites_lista;
alter table public.menu_itens add constraint menu_itens_limites_lista check (jsonb_typeof(limites) = 'array');
-- o limite único da versão anterior passa a valer desde o mês em que foi criado (dezembro/2026)
update public.menu_itens
   set limites = jsonb_build_array(jsonb_build_object('desde', '2026-12', 'valor', limite_mensal))
 where limite_mensal is not null and limites = '[]'::jsonb;
