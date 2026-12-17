-- Configurações > E-mails: "Seu nome completo". Pix avulso (vínculo "Sem recorrência") para ou de alguém com esse nome é
-- transferência entre as suas contas: o bot ignora (não vira despesa nem receita).
alter table public.email_contas_config add column if not exists titular text not null default '';
