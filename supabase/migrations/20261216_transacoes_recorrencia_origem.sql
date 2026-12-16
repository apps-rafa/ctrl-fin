-- Já aplicada via MCP. Vínculo PERMANENTE entre o lançamento e a recorrência de onde ele veio.
-- `recorrencia_id` é solto (vira nulo) quando a ocorrência confirmada passa; `recorrencia_origem_id` nunca é apagado.
-- Serve ao botão "Gerar recorrências": no mês escolhido ele só cria o que ainda não existe (ver _shared/ocorrencias.ts).
alter table public.transacoes add column if not exists recorrencia_origem_id bigint references public.recorrencias(id) on delete set null;
create index if not exists transacoes_recorrencia_origem_idx on public.transacoes (recorrencia_origem_id, data) where recorrencia_origem_id is not null;

-- Toda gravação com recorrencia_id/recorrencia_semanal_id guarda também a origem (geração, vínculo da sugestão, lixeira...)
create or replace function public.transacoes_preencher_origem() returns trigger language plpgsql set search_path = public as $$
begin
  if new.recorrencia_origem_id is null then new.recorrencia_origem_id := coalesce(new.recorrencia_id, new.recorrencia_semanal_id); end if;
  return new;
end $$;
drop trigger if exists transacoes_preencher_origem on public.transacoes;
create trigger transacoes_preencher_origem before insert or update on public.transacoes
  for each row execute function public.transacoes_preencher_origem();

-- Meses passados: o que ainda está ligado, as semanais já soltas e as mensais já soltas
update public.transacoes set recorrencia_origem_id = coalesce(recorrencia_id, recorrencia_semanal_id)
where recorrencia_origem_id is null and coalesce(recorrencia_id, recorrencia_semanal_id) is not null;

-- Mensais soltas: mesmo usuário, tipo, descrição, categoria e forma de pagamento, do mês de início da recorrência em diante
update public.transacoes t set recorrencia_origem_id = r.id
from public.recorrencias r
where t.recorrencia_origem_id is null and r.frequencia = 'mensal' and t.status = 'Ativa'
  and t.user_id = r.user_id and t.tipo = r.tipo and coalesce(t.descricao, '') = coalesce(r.descricao, '')
  and t.categoria = r.categoria and t.metodo = r.metodo
  and t.data >= date_trunc('month', r.inicio)::date
  and not exists ( -- ambíguo (bate com duas recorrências): fica sem vínculo
    select 1 from public.recorrencias r2 where r2.id <> r.id and r2.frequencia = 'mensal' and r2.user_id = r.user_id and r2.tipo = r.tipo
      and coalesce(r2.descricao, '') = coalesce(r.descricao, '') and r2.categoria = r.categoria and r2.metodo = r.metodo);
