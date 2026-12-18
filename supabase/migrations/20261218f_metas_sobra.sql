-- "Quero que sobre" da página Limites: quanto se quer que sobre da receita no mês. Como os limites, vale do mês em que
-- foi definida (desde = 'AAAA-MM') em diante, até outra mudança; valor nulo = sem meta a partir dali.
create table if not exists public.metas_sobra (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  desde text not null check (desde ~ '^\d{4}-\d{2}$'),
  valor numeric(12,2) check (valor is null or valor > 0),
  atualizado_em timestamptz not null default now(),
  unique (user_id, desde)
);
alter table public.metas_sobra enable row level security;
drop policy if exists "metas_sobra_dono" on public.metas_sobra;
create policy "metas_sobra_dono" on public.metas_sobra for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
