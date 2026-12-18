-- Já aplicada via MCP, depois do deploy do histórico (20261218b). O limite único (limite_mensal) virou o histórico menu_itens.limites.
-- Copia de novo o que tiver sido salvo na coluna antiga entre as duas migrations e apaga a coluna.
update public.menu_itens
   set limites = jsonb_build_array(jsonb_build_object('desde', '2026-12', 'valor', limite_mensal))
 where limite_mensal is not null and limites = '[]'::jsonb;
alter table public.menu_itens drop constraint if exists menu_itens_limite_mensal_positivo;
alter table public.menu_itens drop column if exists limite_mensal;
