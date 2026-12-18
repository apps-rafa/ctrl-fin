-- Já aplicada via MCP. Gasto pontual (obra, troca de bateria...): conta no balanço e na despesa, mas não no limite da categoria
-- nem na sugestão de limite (js/api.js: somarGastoPorCategoria; bot: somarGastoCategoria).
alter table public.transacoes add column if not exists fora_do_limite boolean not null default false;
comment on column public.transacoes.fora_do_limite is 'Gasto pontual (ex.: obra, troca de bateria): conta no balanço e na despesa, mas não no limite da categoria nem na sugestão de limite.';
