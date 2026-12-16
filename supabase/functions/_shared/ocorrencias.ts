// Geração das OCORRÊNCIAS de uma recorrência (lançamentos reais em `transacoes`, nascem "a confirmar").
// Código compartilhado entre a função `recorrencias` (botão do app) e a tarefa agendada do telegram-webhook (só manutenção).
//
// Regras:
//  - Mensal: um por mês, no dia `dia_mes` (limitado ao último dia do mês; fim de semana/feriado vai para o próximo dia útil,
//    exceto no cartão de crédito, que vale qualquer dia). Semanal: no dia da semana escolhido
//    ou, em "Variável" (dia_semana nulo), de 7 em 7 dias a partir do início.
//  - Duração em meses (`meses`): vale até `inicio + meses` (exclusive); sem duração = contínua.
//  - Nada é gerado sozinho: o botão "Gerar recorrências" gera as ocorrências do MÊS escolhido e só cria o que falta.
//    "Já existe" = há lançamento com `recorrencia_origem_id` da recorrência na mesma data ou, no mensal, no mesmo mês
//    (o vínculo de origem nunca é apagado; se você apagou uma ocorrência, o botão a recria).
//  - Valor de cada nova ocorrência: o da última ocorrência confirmada (conta de luz: o último valor vira a
//    referência do mês seguinte); sem nenhuma confirmada, o valor cadastrado na recorrência.
//  - Ocorrência confirmada que já passou deixa de ser recorrente (recorrencia_id = nulo): edições da recorrência
//    não a alcançam mais. Ocorrência "a confirmar" vencida continua esperando o usuário decidir.

import type { createClient } from "npm:@supabase/supabase-js@2";
import { criarEhFeriado, proximoDiaUtil } from "./diautil.ts";

export interface RecorrenciaLinha {
  id: number; user_id: string; tipo: "entradas" | "saidas"; frequencia: "mensal" | "semanal";
  dia_semana: number | null; dia_mes: number | null; valor: number | string; meses: number | null;
  metodo: string; categoria: string; descricao: string; inicio: string; status: string; gerado_ate: string | null;
  competencia_offset?: number | null; // -1 = mês anterior, 0 = mesmo mês, 1 = mês seguinte ao da data do lançamento
  valor_referencia?: number | string | null; // valor da última ocorrência confirmada já solta (ver manutencaoOcorrencias)
}

const MS_DIA = 86400000;
const paraData = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const paraISO = (d: Date) => d.toISOString().slice(0, 10);

export function somarDias(iso: string, n: number): string {
  return paraISO(new Date(paraData(iso).getTime() + n * MS_DIA));
}

/** Soma `n` meses a uma data ISO fixando o dia em `dia` (limitado ao último do mês). */
export function somarMesesNoDia(iso: string, n: number, dia: number): string {
  const d = paraData(iso);
  const total = d.getUTCMonth() + n;
  const ano = d.getUTCFullYear() + Math.floor(total / 12);
  const mes = ((total % 12) + 12) % 12;
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return `${ano}-${String(mes + 1).padStart(2, "0")}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
}

/** Fim da recorrência (exclusivo) quando tem duração; nulo = sem prazo. */
export function fimDaRecorrencia(r: Pick<RecorrenciaLinha, "inicio" | "meses" | "dia_mes">): string | null {
  return r.meses && r.meses > 1 ? somarMesesNoDia(r.inicio, r.meses, paraData(r.inicio).getUTCDate()) : null;
}

/** Todas as datas da recorrência de `inicio` até `ate` (inclusive), respeitando a duração. */
export interface OcorrenciaData { data: string; nominal: string; indefinida?: boolean }

/** Datas + a data NOMINAL de cada uma (o dia da regra, antes de ir para o próximo dia útil). A competência sai da nominal:
 *  salário do dia 31/10 pago em 03/11 (dia útil) continua sendo de outubro. */
export function ocorrenciasDaRecorrencia(
  r: Pick<RecorrenciaLinha, "frequencia" | "dia_semana" | "dia_mes" | "inicio" | "meses">, ate: string,
  ajustar: (d: string) => string = (d) => d,
): OcorrenciaData[] {
  const fim = fimDaRecorrencia(r);
  const dentro = (d: string) => d <= ate && (!fim || d < fim);
  const saida: OcorrenciaData[] = [];
  if (r.frequencia === "mensal") {
    const variavel = r.dia_mes == null; // "Variável": sem dia definido -> cai no fim do mês, marcada como data indefinida ("?/mês")
    const dia = r.dia_mes ?? 31;
    for (let k = 0; k < 600; k++) {
      const d = somarMesesNoDia(r.inicio, k, dia);
      if (d < r.inicio.slice(0, 10)) continue; // no mês do início o dia escolhido já tinha passado: começa no mês seguinte
      if (d > ate || (fim && d >= fim)) break;
      saida.push(variavel ? { data: d, nominal: d, indefinida: true } : { data: ajustar(d), nominal: d }); // mensal: fim de semana/feriado vai para o próximo dia útil
    }
    return saida;
  }
  let d = r.inicio.slice(0, 10);
  if (r.dia_semana != null) {
    while (paraData(d).getUTCDay() !== r.dia_semana) d = somarDias(d, 1);
  }
  for (let k = 0; k < 3000 && dentro(d); k++) { saida.push({ data: d, nominal: d }); d = somarDias(d, 7); }
  return saida;
}

export function datasDaRecorrencia(
  r: Pick<RecorrenciaLinha, "frequencia" | "dia_semana" | "dia_mes" | "inicio" | "meses">, ate: string,
  ajustar: (d: string) => string = (d) => d,
): string[] {
  return ocorrenciasDaRecorrencia(r, ate, ajustar).map((o) => o.data);
}

/** 'YYYY-MM' -> último dia do mês ('YYYY-MM-DD'). */
export function fimDoMes(mes: string): string {
  return somarDias(somarMesesNoDia(`${mes}-01`, 1, 1), -1);
}

/** Ocorrências da recorrência que pertencem ao mês `mes` ('YYYY-MM'), pela data NOMINAL (salário do dia 31 pago no dia
 *  útil seguinte continua sendo do mês). */
export function ocorrenciasDoMes(
  r: Pick<RecorrenciaLinha, "frequencia" | "dia_semana" | "dia_mes" | "inicio" | "meses">, mes: string,
  ajustar?: (d: string) => string,
): OcorrenciaData[] {
  return ocorrenciasDaRecorrencia(r, fimDoMes(mes), ajustar).filter((o) => o.nominal.slice(0, 7) === mes);
}

/** Das ocorrências do mês, as que ainda não existem. `existentes` = datas dos lançamentos com a origem desta recorrência.
 *  Semanal: só a mesma data conta. Mensal: a mesma data ou qualquer lançamento no mês da ocorrência (data mudada à mão). */
export function ocorrenciasQueFaltam(
  frequencia: "mensal" | "semanal", doMes: OcorrenciaData[], existentes: string[],
): OcorrenciaData[] {
  const datas = new Set(existentes.map((d) => d.slice(0, 10)));
  const meses = new Set(existentes.map((d) => d.slice(0, 7)));
  return doMes.filter((o) => !datas.has(o.data) && !(frequencia === "mensal" && meses.has(o.nominal.slice(0, 7))));
}

export function rotuloMetodoShared(m: { nome: string; metodo_kind: string | null; banco: string | null }): string {
  if (!m.metodo_kind || m.metodo_kind === "Dinheiro") return m.nome;
  return m.banco ? `${m.metodo_kind} ${m.banco}` : m.metodo_kind;
}

/** Mesma regra do app (js/recorrencia.js:competenciaDe): compra no/depois do fechamento cai na fatura seguinte. */
export function competenciaDoLancamento(dataISO: string, diaFechamento: number | null): string {
  const [a0, m0, d0] = dataISO.split("-").map(Number);
  let ano = a0, mes = m0 - 1;
  if (diaFechamento && d0 >= diaFechamento) { mes += 1; if (mes > 11) { mes = 0; ano += 1; } }
  return `${ano}-${String(mes + 1).padStart(2, "0")}-01`;
}

/** Competência da ocorrência: a do lançamento (mês da data; no crédito, a da fatura) deslocada em `deslocamento` meses.
 *  Ex.: salário de outubro pago em 30/09 (dia 31, competência "mês seguinte") -> competência 2026-10-01. */
export function competenciaDaOcorrencia(dataISO: string, diaFechamento: number | null, deslocamento: number | null | undefined): string {
  const base = competenciaDoLancamento(dataISO, diaFechamento);
  return deslocamento ? somarMesesNoDia(base, deslocamento, 1) : base;
}

export interface OcorrenciaCriada { recorrencia_id: number; descricao: string; categoria: string; tipo: string; data: string; valor: number }
export interface ResultadoGeracao { mes: string; esperadas: number; criadas: OcorrenciaCriada[] }

/** Botão "Gerar recorrências": gera, para um usuário, as ocorrências do mês `mes` ('YYYY-MM') que ainda não existem.
 *  Todas nascem "a confirmar". Devolve quantas o mês tem (esperadas) e quais foram criadas agora. */
export async function gerarOcorrenciasDoMes(
  admin: ReturnType<typeof createClient>, userId: string, mes: string, hoje: string,
): Promise<ResultadoGeracao> {
  await manutencaoOcorrencias(admin, hoje, userId);
  const { data: recs } = await admin.from("recorrencias").select("*").eq("status", "ativa").eq("user_id", userId);
  const [{ data: metodos }, { data: feriados }] = await Promise.all([
    admin.from("menu_itens").select("nome, metodo_kind, banco, dia_fechamento").eq("tipo", "Método").eq("user_id", userId),
    admin.from("feriados").select("data, origem, ativo").eq("user_id", userId),
  ]);
  const ehFeriado = criarEhFeriado((feriados ?? []) as { data: string; origem: string; ativo: boolean }[]);
  // margem de uma semana dos dois lados: ocorrência que foi para o dia útil seguinte / data mudada à mão
  const de = somarDias(`${mes}-01`, -7), ate = somarDias(fimDoMes(mes), 7);
  const resultado: ResultadoGeracao = { mes, esperadas: 0, criadas: [] };
  for (const r of (recs ?? []) as RecorrenciaLinha[]) {
    const met = ((metodos ?? []) as { nome: string; metodo_kind: string | null; banco: string | null; dia_fechamento: number | null }[])
      .find((m) => rotuloMetodoShared(m) === r.metodo);
    const fech = met?.metodo_kind === "Crédito" ? met.dia_fechamento : null;
    // Cartão de crédito vale qualquer dia (fim de semana/feriado incluídos); as demais formas vão para o próximo dia útil
    const ajustar = met?.metodo_kind === "Crédito" ? (d: string) => d : (d: string) => proximoDiaUtil(d, ehFeriado);
    const doMes = ocorrenciasDoMes(r, mes, ajustar);
    if (!doMes.length) continue;
    resultado.esperadas += doMes.length;
    const [{ data: existentes }, { data: ultimas }] = await Promise.all([
      admin.from("transacoes").select("data").eq("recorrencia_origem_id", r.id).gte("data", de).lte("data", ate),
      admin.from("transacoes").select("valor, data").eq("recorrencia_id", r.id).eq("a_confirmar", false).order("data", { ascending: false }).limit(1),
    ]);
    const novas = ocorrenciasQueFaltam(r.frequencia, doMes, ((existentes ?? []) as { data: string }[]).map((t) => String(t.data)));
    if (!novas.length) continue;
    // Último confirmado vira a referência: o que ainda está ligado à recorrência ou, se já foi solto, o guardado nela
    const valorRef = (ultimas && ultimas[0]) ? Number(ultimas[0].valor)
      : r.valor_referencia != null ? Number(r.valor_referencia) : Number(r.valor);
    const linhas = novas.map((o) => ({
      user_id: r.user_id, tipo: r.tipo, data: o.data, valor: valorRef, metodo: r.metodo, categoria: r.categoria,
      descricao: r.descricao, forma_pagamento: "À vista", tipo_recorrencia: "Pontual", competencia: competenciaDaOcorrencia(o.nominal, fech, r.competencia_offset),
      status: "Ativa", recorrencia_id: r.id, recorrencia_origem_id: r.id, a_confirmar: true, data_indefinida: !!o.indefinida,
      agendado: !!o.indefinida || o.data >= hoje,
      // semanal: o mesmo valor/forma/descrição várias vezes no mês é o normal, nunca duplicata
      duplicata_ok: r.frequencia === "semanal",
      // semanal: marca o grupo (as ocorrências aparecem agrupadas, com o total, mesmo depois de confirmadas e soltas da recorrência)
      recorrencia_semanal_id: r.frequencia === "semanal" ? r.id : null,
    }));
    const { error } = await admin.from("transacoes").insert(linhas);
    if (error) { console.error("Ocorrências não geradas:", error); continue; }
    for (const l of linhas) {
      resultado.criadas.push({ recorrencia_id: r.id, descricao: r.descricao || "", categoria: r.categoria, tipo: r.tipo, data: l.data, valor: valorRef });
    }
  }
  resultado.criadas.sort((a, b) => a.data.localeCompare(b.data));
  return resultado;
}

/** Manutenção (tarefa diária e antes de gerar): encerra as recorrências cuja duração terminou e solta as ocorrências
 *  passadas já confirmadas. Não cria nenhuma ocorrência. */
export async function manutencaoOcorrencias(
  admin: ReturnType<typeof createClient>, hoje: string, userId?: string,
): Promise<void> {
  let q = admin.from("recorrencias").select("id, inicio, meses, dia_mes").eq("status", "ativa").not("meses", "is", null);
  if (userId) q = q.eq("user_id", userId);
  const { data: comPrazo } = await q;
  for (const r of (comPrazo ?? []) as Pick<RecorrenciaLinha, "id" | "inicio" | "meses" | "dia_mes">[]) {
    const fim = fimDaRecorrencia(r);
    if (fim && hoje >= fim) await admin.from("recorrencias").update({ status: "encerrada", encerrada_em: hoje }).eq("id", r.id);
  }
  // O que já passou e foi confirmado deixa de ser recorrente (não é mais afetado por edições da recorrência).
  // Antes de soltar, guarda na recorrência o valor da ocorrência confirmada mais recente (referência do próximo mês).
  let s = admin.from("transacoes").select("recorrencia_id, valor, data").not("recorrencia_id", "is", null).eq("a_confirmar", false).lt("data", hoje);
  if (userId) s = s.eq("user_id", userId);
  const { data: soltas } = await s;
  const maisRecente = new Map<number, { valor: number | string; data: string }>();
  for (const t of (soltas ?? []) as { recorrencia_id: number; valor: number | string; data: string }[]) {
    const atual = maisRecente.get(t.recorrencia_id);
    if (!atual || t.data > atual.data) maisRecente.set(t.recorrencia_id, t);
  }
  for (const [recId, t] of maisRecente) {
    // só substitui uma referência mais antiga (confirmar um mês atrasado não passa por cima do mais recente)
    await admin.from("recorrencias").update({ valor_referencia: Number(t.valor), valor_referencia_data: String(t.data).slice(0, 10) })
      .eq("id", recId).or(`valor_referencia_data.is.null,valor_referencia_data.lte.${String(t.data).slice(0, 10)}`);
  }
  let d = admin.from("transacoes").update({ recorrencia_id: null }).not("recorrencia_id", "is", null).eq("a_confirmar", false).lt("data", hoje);
  if (userId) d = d.eq("user_id", userId);
  await d;
}
