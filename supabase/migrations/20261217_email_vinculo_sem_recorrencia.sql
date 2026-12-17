-- Configurações > E-mails: vínculo "Sem recorrência" (recorrencia_id nulo). O e-mail que casa com ele (ex.: "Pix enviado" do
-- Mercado Pago) vira um rascunho de lançamento avulso no bot, com a categoria adivinhada pelo texto ("Outros" se não souber).
alter table public.email_contas_vinculos alter column recorrencia_id drop not null;
drop policy if exists "email_contas_vinculos_dono" on public.email_contas_vinculos;
create policy "email_contas_vinculos_dono" on public.email_contas_vinculos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid())
    and (recorrencia_id is null
      or exists (select 1 from public.recorrencias r where r.id = recorrencia_id and r.user_id = (select auth.uid()))));
