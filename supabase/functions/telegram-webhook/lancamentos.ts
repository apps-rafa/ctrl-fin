// Gravação de lançamentos/menus pelo bot e montagem do endereço do Mini App.

import type { createClient } from "npm:@supabase/supabase-js@2";
import { rotuloMetodo, tg, formatarMoedaBR } from "./util.ts";
import { competenciaDe, competenciaComFechamento, addMeses, hojeBrasiliaISO, categoriaPodeAbater, type FaturaFechada, type RascunhoLancamento } from "./parser.ts";

/** Fatura fechada à mão no app (checkbox "Fatura fechada", tabela faturas_fechadas): compra no crédito sem mês escolhido
 *  à mão vai para a fatura seguinte. Ajusta r.competencia no lugar (quem fecha é o app ou a pergunta diária de fechamento.ts). */
export async function ajustarCompetenciaFechamento(
  admin: ReturnType<typeof createClient>, userId: string, r: RascunhoLancamento,
): Promise<void> {
  if (r.metodoKind !== "Crédito" || !r.metodo || !r.data || r.dataIndefinida) return;
  if (r.pluggyTransactionId && r.competencia) return; // mês da fatura vindo do banco (Pluggy) vale mais
  const padrao = competenciaDe(r.data, r.diaFechamento);
  if (r.competencia && r.competencia !== padrao) return; // mês escolhido pelo usuário vale mais
  const { data } = await admin.from("faturas_fechadas").select("competencia, fechada, fechada_em").eq("user_id", userId).eq("metodo", r.metodo);
  const c = competenciaComFechamento(r.data, r.diaFechamento, (data ?? []) as FaturaFechada[]);
  if (c !== padrao) r.competencia = c;
}

/** Grava de vez um rascunho (ver RascunhoLancamento) como lançamento de
 *  verdade em `transacoes` — chamado tanto pelo botão inline "✅ Confirmar"
 *  (callback "nlconfirmar:<id>") quanto pela submissão do mini app
 *  ("✏️ Editar"). Devolve também o id do lançamento gravado (no parcelado, o da 1ª parcela; na ocorrência,
 *  o da própria ocorrência) — é ele que o botão "✏️ Corrigir" da resposta usa. */
export async function confirmarRascunhoNoBanco(
  supabaseAdmin: ReturnType<typeof createClient>,
  userId: string,
  d: RascunhoLancamento,
): Promise<{ erro: unknown; id?: number }> {
  const ehCredito = d.metodoKind === "Crédito";
  await ajustarCompetenciaFechamento(supabaseAdmin, userId, d); // fatura já fechada: compra nova vai para a seguinte
  const competencia = d.competencia || competenciaDe(d.data, ehCredito ? d.diaFechamento : null);
  // "Abate de" (Racha/Reembolso/Estorno): só vale nessas categorias; nas outras fica vazio, como no app
  const categoriaAbatida = categoriaPodeAbater(d.tipo, d.categoria) ? d.categoriaAbatida || null : null;
  // "Não conta no limite": só despesa (o Estorno é gravado como entrada e não tem)
  const foraDoLimite = d.tipo === "saidas" && d.categoria !== "Estorno" && !!d.foraDoLimite;
  // Ocorrência de recorrência ("a confirmar"): o lançamento JÁ existe — confirma/edita a própria linha, nunca insere outra.
  // O filtro a_confirmar=true evita duplicar/sobrescrever se ela já foi confirmada ou apagada pelo app.
  if (d.ocorrenciaId) {
    const campos = {
      tipo: d.tipo, data: d.data, valor: d.valor, metodo: d.metodo, categoria: d.categoria, descricao: d.descricao,
      ...(d.categoriaAbatida !== undefined || !categoriaAbatida ? { categoria_abatida: categoriaAbatida } : {}), ...(d.foraDoLimite !== undefined ? { fora_do_limite: foraDoLimite } : {}),
      competencia, a_confirmar: false, data_indefinida: !!d.dataIndefinida, // data escolhida no bot deixa de ser "?/mês"
      ...(d.data > hojeBrasiliaISO() ? { agendado: true } : {}),
    };
    // A mesma recorrência já tem um lançamento NESSA data (único por recorrência+data): é o mesmo gasto vindo por outro
    // caminho — atualiza esse e descarta a ocorrência "a confirmar" (só um rascunho gerado), em vez de dar erro de chave.
    const { data: oc } = await supabaseAdmin.from("transacoes").select("recorrencia_id")
      .eq("id", d.ocorrenciaId).eq("user_id", userId).eq("a_confirmar", true).maybeSingle();
    if (oc?.recorrencia_id) {
      const { data: mesmaData } = await supabaseAdmin.from("transacoes").select("id")
        .eq("user_id", userId).eq("recorrencia_id", oc.recorrencia_id).eq("data", d.data).neq("id", d.ocorrenciaId).limit(1);
      const alvo = mesmaData?.[0]?.id;
      if (alvo) {
        const { error: erroAlvo } = await supabaseAdmin.from("transacoes").update(campos).eq("id", alvo).eq("user_id", userId);
        if (erroAlvo) return { erro: erroAlvo };
        await supabaseAdmin.from("transacoes").delete().eq("id", d.ocorrenciaId).eq("user_id", userId).eq("a_confirmar", true);
        return { erro: null, id: alvo };
      }
    }
    const { data: atualizadas, error: erroOc } = await supabaseAdmin.from("transacoes").update(campos)
      .eq("id", d.ocorrenciaId).eq("user_id", userId).eq("a_confirmar", true).select("id");
    if (erroOc) return { erro: erroOc };
    if (!atualizadas || !atualizadas.length) return { erro: new Error("Essa ocorrência já foi confirmada ou apagada no app") };
    return { erro: null, id: d.ocorrenciaId };
  }
  // Despesa > categoria "Estorno" = crédito na fatura do cartão (gravado como entrada, igual ao app).
  const ehEstorno = d.tipo === "saidas" && d.categoria === "Estorno";
  if (ehEstorno && !ehCredito) return { erro: new Error("Estorno exige um cartão de crédito") };
  const tipoGravar = ehEstorno ? "entradas" : d.tipo;

  // Compra parcelada: uma linha por parcela, igual ao adicionarParceladoAPI do
  // app (grupo_id comum, centavos distribuídos, 1 mês entre parcelas).
  const n = d.parcelas && d.parcelas > 1 && ehCredito && d.tipo === "saidas" && !ehEstorno ? d.parcelas : 0;
  if (n) {
    const grupoId = crypto.randomUUID();
    const totalCent = Math.round(d.valor * 100);
    const base = Math.floor(totalCent / n);
    const resto = totalCent - base * n;
    const registros = Array.from({ length: n }, (_, i) => ({
      tipo: tipoGravar,
      data: addMeses(d.data, i),
      valor: (base + (i < resto ? 1 : 0)) / 100,
      metodo: d.metodo,
      categoria: d.categoria,
      descricao: d.descricao,
      fora_do_limite: foraDoLimite,
      forma_pagamento: "À vista",
      tipo_recorrencia: "Parcelada",
      competencia: i === 0 ? competencia : addMeses(competencia, i),
      status: "Ativa",
      grupo_id: grupoId,
      parcela_num: i + 1,
      parcelas_total: n,
      valor_total: totalCent / 100,
      user_id: userId,
    }));
    const { data: parcelas, error: erroParcelas } = await supabaseAdmin.from("transacoes").insert(registros).select("id, parcela_num");
    const primeira = ((parcelas ?? []) as { id: number; parcela_num: number }[]).find((x) => x.parcela_num === 1);
    return { erro: erroParcelas, id: primeira?.id };
  }

  // Veio do banco: reserva a transação importada ANTES de gravar (update condicional, atômico). Se ela já foi lançada por
  // outro caminho (✅ Confirmar do aviso, app, outro rascunho), não grava de novo. Sem linha importada (ex.: /atualizar
  // de algo que ainda não entrou na fila), segue normal.
  let reservouImportada = false;
  if (d.pluggyTransactionId) {
    const { data: reservada } = await supabaseAdmin.from("transacoes_importadas").update({ status: "confirmada" })
      .eq("user_id", userId).eq("pluggy_transaction_id", d.pluggyTransactionId).eq("status", "pendente").select("id");
    reservouImportada = !!reservada?.length;
    if (!reservouImportada) {
      const { data: existe } = await supabaseAdmin.from("transacoes_importadas").select("status")
        .eq("user_id", userId).eq("pluggy_transaction_id", d.pluggyTransactionId).maybeSingle();
      if (existe?.status === "confirmada") return { erro: new Error("Essa transação do banco já foi lançada") };
    }
  }
  const { data: gravada, error } = await supabaseAdmin.from("transacoes").insert({
    tipo: tipoGravar,
    data: d.data,
    valor: d.valor,
    metodo: d.metodo, // receita também guarda a forma (opcional)
    categoria: d.categoria,
    descricao: d.descricao,
    categoria_abatida: categoriaAbatida,
    fora_do_limite: foraDoLimite,
    forma_pagamento: "À vista",
    tipo_recorrencia: "Pontual",
    competencia,
    status: "Ativa",
    user_id: userId,
    agendado: !!d.dataIndefinida || d.data > hojeBrasiliaISO(), // data futura ou sem data = programado (o "Pago"/"Recebido" aparece quando a data chega; sem data, sempre)
    data_indefinida: !!d.dataIndefinida,
    ...(d.pluggyTransactionId ? { origem: "pluggy", dados_originais: { pluggy_transaction_id: d.pluggyTransactionId } } : {}),
  }).select("id").single();
  // Veio do banco (/atualizar): a transação sai da fila de revisão do app, ligada a este lançamento (não é importada de novo)
  if (d.pluggyTransactionId) {
    if (!error && gravada) {
      // a reservada (ou uma ignorada antes) fica ligada a este lançamento
      await supabaseAdmin.from("transacoes_importadas").update({ status: "confirmada", transacao_id: (gravada as { id: number }).id })
        .eq("user_id", userId).eq("pluggy_transaction_id", d.pluggyTransactionId).in("status", ["pendente", "ignorada", "confirmada"]).is("transacao_id", null);
    } else if (reservouImportada) {
      await supabaseAdmin.from("transacoes_importadas").update({ status: "pendente" }) // não gravou: volta para a fila
        .eq("user_id", userId).eq("pluggy_transaction_id", d.pluggyTransactionId).eq("status", "confirmada").is("transacao_id", null);
    }
  }
  return { erro: error, id: (gravada as { id: number } | null)?.id };
}

export const PALETA_CHIPS = [
  "#EF4444", "#F97316", "#F59E0B", "#EAB308", "#84CC16", "#22C55E",
  "#10B981", "#14B8A6", "#06B6D4", "#0EA5E9", "#3B82F6", "#6366F1",
  "#8B5CF6", "#A855F7", "#D946EF", "#EC4899", "#F43F5E", "#64748B",
];
/** Mesma cor padrão do app (js/config.js:corPadraoChip). */
export function corPadraoChip(nome: string): string {
  let h = 0;
  for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) >>> 0;
  return PALETA_CHIPS[h % PALETA_CHIPS.length];
}

/** Cria a categoria na posição alfabética da lista (mesma regra do app:
 *  js/ui.js:_inserirCategoriaAlfabetica). Ignora se já existir. */
export async function criarCategoria(
  admin: ReturnType<typeof createClient>, userId: string,
  tipo: "entradas" | "saidas", nome: string, descricao: string,
): Promise<boolean> {
  const { data } = await admin.from("menu_itens").select("id, nome, ordem")
    .eq("tipo", "Categoria").eq("categoria_tipo", tipo).eq("user_id", userId);
  const itens = ((data ?? []) as { id: number; nome: string; ordem: number | null }[])
    .sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || a.nome.localeCompare(b.nome, "pt-BR"))
    .map((it, i) => ({ ...it, ef: it.ordem ?? i + 1 }));
  if (itens.some((it) => it.nome.toLowerCase() === nome.toLowerCase())) return true;
  const depois = itens.findIndex((it) => it.nome.localeCompare(nome, "pt-BR") > 0);
  const ordem = depois === -1 ? (itens.length ? itens[itens.length - 1].ef + 1 : 1) : itens[depois].ef;
  const { error } = await admin.from("menu_itens").insert({
    tipo: "Categoria", nome, ordem, descricao, categoria_tipo: tipo, cor: corPadraoChip(nome), user_id: userId,
  });
  if (error) { console.error(error); return false; }
  if (depois !== -1) {
    for (const it of itens.slice(depois)) await admin.from("menu_itens").update({ ordem: it.ef + 1 }).eq("id", it.id);
  }
  return true;
}

/** Cria a forma de pagamento (PIX ou Crédito) como o "+" do formulário do app. */
export async function criarMetodo(
  admin: ReturnType<typeof createClient>, userId: string,
  n: { kind: string; banco: string; venc: number | null; fech: number | null; melhor: number | null },
): Promise<boolean> {
  const kind = n.kind === "Crédito" ? "Crédito" : n.kind === "PIX" ? "PIX" : null;
  if (!kind) return false;
  const banco = String(n.banco ?? "").trim();
  if (kind === "Crédito" && (!banco || !(n.venc && n.venc >= 1 && n.venc <= 31))) return false;
  const nome = banco ? `${kind} — ${banco}` : kind;
  const rotulo = banco ? `${kind} ${banco}` : kind;
  const { data } = await admin.from("menu_itens").select("nome, banco, metodo_kind, ordem").eq("tipo", "Método").eq("user_id", userId);
  const existentes = (data ?? []) as { nome: string; banco: string | null; metodo_kind: string | null; ordem: number | null }[];
  if (existentes.some((m) => rotuloMetodo(m) === rotulo)) return true;
  const ordem = existentes.reduce((mx, m) => Math.max(mx, m.ordem ?? 0), 0) + 1;
  const fech = n.fech && n.fech >= 1 && n.fech <= 31 ? n.fech : null;
  const extra: Record<string, unknown> = { metodo_kind: kind, banco, cor: corPadraoChip(nome) };
  if (kind === "Crédito") {
    extra.dia_vencimento = n.venc;
    if (fech) extra.dia_fechamento = fech;
    const melhor = n.melhor && n.melhor >= 1 && n.melhor <= 31 ? n.melhor : (fech ? Math.min(31, fech + 1) : null);
    if (melhor) extra.melhor_dia_compra = melhor;
  }
  const { error } = await admin.from("menu_itens").insert({ tipo: "Método", nome, ordem, user_id: userId, ...extra });
  if (error) { console.error(error); return false; }
  return true;
}

export const MINIAPP_URL = "https://apps-rafa.github.io/ctrl-fin/lancamento-tg.html";

export interface ListasUsuario {
  catsR: string[];
  catsD: string[];
  /** As mesmas categorias (já sem as que não valem), com as palavras-chave de cada uma — pra sugerir categoria pelo texto. */
  catsInfo: { nome: string; categoria_tipo: string | null; palavras_chave: string[] | null }[];
  metodos: { nome: string; metodo_kind: string | null; banco: string | null; dia_fechamento: number | null }[];
}

export async function carregarListasUsuario(admin: ReturnType<typeof createClient>, userId: string): Promise<ListasUsuario> {
  const [{ data: cats }, { data: mets }] = await Promise.all([
    admin.from("menu_itens").select("nome, categoria_tipo, palavras_chave").eq("tipo", "Categoria").eq("status", "Ativo").eq("user_id", userId).order("ordem"),
    admin.from("menu_itens").select("nome, metodo_kind, banco, dia_fechamento").eq("tipo", "Método").eq("status", "Ativo").eq("user_id", userId).order("ordem"),
  ]);
  const lista = (cats ?? []) as { nome: string; categoria_tipo: string | null; palavras_chave?: string[] | null }[];
  // "Estorno" (Despesa) é fixa e sempre ativa, mas só existe a partir do 1º cartão de crédito.
  const temCartao = ((mets ?? []) as { metodo_kind: string | null }[]).some((m) => m.metodo_kind === "Crédito");
  if (temCartao && !lista.some((c) => c.categoria_tipo === "saidas" && c.nome === "Estorno")) {
    const { data: ex } = await admin.from("menu_itens").select("id").eq("tipo", "Categoria").eq("categoria_tipo", "saidas").eq("nome", "Estorno").eq("user_id", userId).maybeSingle();
    if (ex) await admin.from("menu_itens").update({ status: "Ativo" }).eq("id", ex.id);
    else await admin.from("menu_itens").insert({ tipo: "Categoria", nome: "Estorno", categoria_tipo: "saidas", cor: corPadraoChip("Estorno"), user_id: userId });
    lista.push({ nome: "Estorno", categoria_tipo: "saidas", palavras_chave: ["estorn"] });
  }
  const valeR = (c: { nome: string; categoria_tipo: string | null }) => c.categoria_tipo === "entradas" && c.nome !== "Estorno";
  const valeD = (c: { nome: string; categoria_tipo: string | null }) => c.categoria_tipo === "saidas" && (temCartao || c.nome !== "Estorno");
  return {
    catsInfo: lista.filter((c) => valeR(c) || valeD(c)).map((c) => ({ nome: c.nome, categoria_tipo: c.categoria_tipo, palavras_chave: c.palavras_chave ?? null })),
    catsR: lista.filter((c) => c.categoria_tipo === "entradas" && c.nome !== "Estorno").map((c) => c.nome),
    catsD: lista.filter((c) => c.categoria_tipo === "saidas" && (temCartao || c.nome !== "Estorno")).map((c) => c.nome),
    metodos: (mets ?? []) as ListasUsuario["metodos"],
  };
}

/** Endereço do mini app (formulário de lançamento) já preenchido com o rascunho.
 *  Leva o id do rascunho (`id`) pra o mini app devolver junto no envio — assim o
 *  bot sabe qual dos vários rascunhos pendentes foi editado (ver web_app_data
 *  em Deno.serve). */
export function urlMiniApp(id: number | string, r: RascunhoLancamento, l: ListasUsuario): string {
  const q = new URLSearchParams();
  q.set("id", String(id));
  if (r.dataIndefinida) q.set("di", "1"); // sem data: o campo Data abre em branco
  if (r.ocorrenciaId) q.set("o", "1"); // rascunho de uma ocorrência já existente: o botão do formulário vira "Atualizar"
  q.set("tipo", r.tipo);
  q.set("v", String(r.valor));
  q.set("d", r.data);
  q.set("c", r.categoria);
  if (r.categoriaAbatida) q.set("ab", r.categoriaAbatida);
  if (r.foraDoLimite) q.set("fl", "1");
  if (r.metodo) q.set("m", r.metodo);
  if (r.descricao) q.set("desc", r.descricao);
  if (r.parcelas && r.parcelas > 1) q.set("p", String(r.parcelas));
  q.set("cr", JSON.stringify(l.catsR));
  q.set("cd", JSON.stringify(l.catsD));
  q.set("mt", JSON.stringify(l.metodos.map((m) => [rotuloMetodo(m), m.metodo_kind, m.dia_fechamento])));
  // Toda despesa tem "Mês" no formulário (no crédito, o da fatura; nos outros, o da data)
  q.set("comp", (r.competencia || competenciaDe(r.data, r.tipo === "saidas" && r.metodoKind === "Crédito" ? r.diaFechamento : null)).slice(5, 7));
  return `${MINIAPP_URL}?${q.toString()}`;
}

/** Rascunhos não confirmados há mais de `dias` dias saem da fila (a tabela não cresce para sempre). */
export async function limparRascunhosAntigos(admin: ReturnType<typeof createClient>, dias = 7): Promise<void> {
  const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await admin.from("telegram_rascunhos").delete().lt("criado_em", limite);
  if (error) console.error("Falha ao limpar rascunhos antigos:", error);
}

/** Mensagem do rascunho + botões INLINE (grudados nesta mensagem, não um
 *  teclado embaixo compartilhado pela conversa) — assim vários SMS seguidos
 *  viram vários rascunhos independentes, cada um com seu próprio Confirmar/
 *  Editar/Cancelar, resolvíveis em qualquer ordem. "Editar" abre o mini app
 *  já preenchido; confirmar/cancelar chegam como callback_query
 *  "nlconfirmar:<id>"/"nlcancelar:<id>" (ver Deno.serve). */
/** Botões inline do rascunho pendente. */
export const tecladoRascunho = (id: number) => ({
  inline_keyboard: [[
    { text: "✅ Confirmar", callback_data: `nlconfirmar:${id}` },
    { text: "✏️ Editar", callback_data: `nleditar:${id}` },
    { text: "❌ Cancelar", callback_data: `nlcancelar:${id}` },
  ]],
});

/** Gasto diário do mês de hoje, como no card do app: balanço do mês (receitas − despesas; estorno no cartão abate a despesa) ÷ dias que restam (contando hoje). */
export async function textoGastoDiario(admin: ReturnType<typeof createClient>, userId: string): Promise<string> {
  try { return await calcularGastoDiario(admin, userId); } catch (e) { console.error("gasto diário:", e); return ""; } // nunca atrapalha a confirmação
}

async function calcularGastoDiario(admin: ReturnType<typeof createClient>, userId: string): Promise<string> {
  const hoje = hojeBrasiliaISO();
  const [ano, mes, dia] = hoje.split("-").map(Number);
  const comp = `${ano}-${String(mes).padStart(2, "0")}-01`;
  const { data: linhas, error } = await admin.from("transacoes").select("tipo, valor").eq("user_id", userId).eq("competencia", comp).limit(5000);
  if (error) { console.error(error); return ""; }
  let balanco = 0;
  for (const t of (linhas ?? []) as { tipo: string; valor: number }[]) {
    const v = Number(t.valor) || 0;
    if (t.tipo === "entradas") balanco += v; // entrada no cartão (estorno) também soma: abate a despesa
    else balanco -= v;
  }
  const dias = Math.max(1, new Date(ano, mes, 0).getDate() - dia + 1);
  return `

📅 Gasto diário: ${formatarMoedaBR(balanco / dias)} (${dias} dia${dias === 1 ? "" : "s"} restante${dias === 1 ? "" : "s"})`;
}

type LinhaGasto = { tipo: string; valor: number | string; categoria: string | null; categoria_abatida: string | null; a_confirmar?: boolean | null; fora_do_limite?: boolean | null; tipo_recorrencia?: string | null; semanas?: string[] | null; valor_sessao?: number | string | null };

/** Gasto de UMA categoria no mês, com as mesmas regras do app (js/api.js: somarGastoPorCategoria): despesas da categoria
 *  somam, receitas com "Abate de" nela descontam, "a confirmar" não conta; o Semanal vale o mês todo (sessões × valor). */
export function somarGastoCategoria(linhas: LinhaGasto[], categoria: string): number {
  let total = 0;
  for (const t of linhas) {
    if (t.a_confirmar || t.fora_do_limite) continue; // fora do limite: gasto pontual marcado no app
    const semanal = t.tipo_recorrencia === "Semanal" && Array.isArray(t.semanas) && t.valor_sessao != null;
    const v = semanal ? t.semanas!.length * Number(t.valor_sessao) : Number(t.valor) || 0;
    if (t.tipo === "saidas" && t.categoria === categoria) total += v;
    else if (t.tipo === "entradas" && t.categoria_abatida === categoria) total -= v;
  }
  return Math.round(total * 100) / 100;
}

export type LimiteMes = { desde: string; valor: number | null };

/** Limite que valia no mês ('YYYY-MM'), pelo histórico menu_itens.limites: a última mudança feita até ele (null = sem limite).
 *  Mesma regra do app (js/menus-api.js: limiteNoMes). */
export function limiteNoMes(limites: LimiteMes[] | null | undefined, mes: string): number | null {
  let vigente: number | null = null;
  for (const l of [...(limites ?? [])].sort((a, b) => String(a.desde).localeCompare(String(b.desde)))) {
    if (String(l.desde) <= mes) vigente = Number(l.valor) > 0 ? Number(l.valor) : null;
  }
  return vigente;
}

/** Linha do limite mensal para a resposta depois de lançar: "🟢 Alimentação em dez: R$ 820,00 de R$ 1.000,00 (82%)".
 *  Vale para a categoria do lançamento (despesa) ou a do "Abate de" (Racha/Reembolso/Estorno), no mês da DATA dele.
 *  Sem limite cadastrado (ou sem categoria), volta vazio. */
export function textoUsoLimite(categoria: string, gasto: number, limite: number, mesISO: string): string {
  const g = Math.max(0, gasto);
  const pct = Math.floor(g / limite * 100);
  const mes = MESES_ABREV[Number(mesISO.slice(5, 7)) - 1].toLowerCase();
  const icone = g >= limite ? "🔴" : pct >= 80 ? "🟡" : "🟢";
  const passou = g > limite ? ` — passou ${formatarMoedaBR(g - limite)}` : "";
  return `${icone} ${categoria} em ${mes}: ${formatarMoedaBR(g)} de ${formatarMoedaBR(limite)} (${pct}%)${passou}`;
}

/** Nível do alerta de limite: 100 (chegou/passou do limite), 80 (de 80% a 99%) ou 0 (abaixo de 80%). */
export function nivelAlertaLimite(gasto: number, limite: number): 0 | 80 | 100 {
  if (!(limite > 0)) return 0;
  if (gasto >= limite) return 100;
  return Math.floor(gasto / limite * 100) >= 80 ? 80 : 0;
}

/** Chaves (em alertas_bot) dos alertas que esse nível já cobre: quem pula direto para 100% não recebe o de 80% depois. */
export function chavesAlertaLimite(userId: string, mes: string, categoria: string, nivel: 0 | 80 | 100): string[] {
  const niveis = nivel === 100 ? [80, 100] : nivel === 80 ? [80] : [];
  return niveis.map((n) => `limite:${userId}:${mes.slice(0, 7)}:${n}:${categoria}`);
}

export async function textoLimiteCategoria(admin: ReturnType<typeof createClient>, userId: string, transacaoId?: number | null): Promise<string> {
  if (!transacaoId) return "";
  try {
    const { data: t } = await admin.from("transacoes").select("tipo, categoria, categoria_abatida, data")
      .eq("id", transacaoId).eq("user_id", userId).maybeSingle();
    if (!t) return "";
    const categoria = t.tipo === "saidas" ? t.categoria : t.categoria_abatida;
    if (!categoria || !t.data) return "";
    const { data: cat } = await admin.from("menu_itens").select("limites")
      .eq("user_id", userId).eq("tipo", "Categoria").eq("categoria_tipo", "saidas").eq("nome", categoria).limit(1).maybeSingle();
    const limite = limiteNoMes(cat?.limites as LimiteMes[] | null, String(t.data).slice(0, 7)) || 0; // o limite que valia no mês da data
    if (!(limite > 0)) return "";
    const ini = `${String(t.data).slice(0, 7)}-01`;
    const fim = addMeses(ini, 1);
    const { data: linhas, error } = await admin.from("transacoes")
      .select("tipo, valor, categoria, categoria_abatida, a_confirmar, fora_do_limite, tipo_recorrencia, semanas, valor_sessao")
      .eq("user_id", userId).gte("data", ini).lt("data", fim)
      .or(`categoria.eq."${categoria.replace(/"/g, '\\"')}",categoria_abatida.eq."${categoria.replace(/"/g, '\\"')}"`).limit(5000);
    if (error) { console.error(error); return ""; }
    const gasto = somarGastoCategoria((linhas ?? []) as LinhaGasto[], categoria);
    // a linha 🟡/🔴 desta resposta já é o alerta: marca para a tarefa "limites" não repetir o aviso
    const chaves = chavesAlertaLimite(userId, ini, categoria, nivelAlertaLimite(gasto, limite));
    if (chaves.length) await admin.from("alertas_bot").upsert(chaves.map((chave) => ({ chave })), { onConflict: "chave", ignoreDuplicates: true });
    return `\n${textoUsoLimite(categoria, gasto, limite, ini)}`;
  } catch (e) { console.error("limite da categoria:", e); return ""; } // nunca atrapalha a confirmação
}

/** Dados de um lançamento, no formato do rascunho (sem a pergunta "Confirma?"). Usado no rascunho e na resposta
 *  depois de lançar ("… ✅ Lançado + gasto diário"), para as duas terem sempre o mesmo formato. */
export function textoLancamento(r: RascunhoLancamento, cabecalho?: string | null): string {
  const sinal = r.tipo === "entradas" ? "💰 Receita" : "💸 Despesa";
  const dataFmt = r.dataIndefinida ? `?/${r.data.slice(5, 7)} (sem data definida)` : new Date(`${r.data}T00:00:00`).toLocaleDateString("pt-BR");
  const ehCreditoSaida = r.tipo === "saidas" && r.metodoKind === "Crédito";
  const compFatura = r.competencia || competenciaDe(r.data, r.diaFechamento);
  const linhas = [
    cabecalho ?? null,
    sinal,
    r.valor > 0
      ? `Valor: ${formatarMoedaBR(r.valor)}${r.parcelas && r.parcelas > 1 ? " (total)" : ""}`
      : "Valor: ⚠️ falta — responda a esta mensagem com o valor (ex.: 25) ou toque em ✏️ Editar",
    `Data: ${dataFmt}`,
    `Categoria: ${r.categoria}`,
    r.categoriaAbatida && categoriaPodeAbater(r.tipo, r.categoria) ? `Abate de: ${r.categoriaAbatida}` : null,
    r.foraDoLimite && r.tipo === "saidas" && r.categoria !== "Estorno" ? "Não conta no limite" : null,
    `Descrição: ${r.descricao || "(em branco)"}`,
    `Forma de pgto.: ${r.metodo || "nenhuma cadastrada — ajuste no app"}${r.metodoOrigem === "padrao" ? " (padrão)" : ""}`,
    ehCreditoSaida ? `Mês da fatura: ${mesAbrevAno(compFatura)}` : `Mês: ${mesAbrevAno(r.competencia || r.data.slice(0, 7) + "-01")}`,
    ehCreditoSaida && r.categoria !== "Estorno" ? (r.parcelas && r.parcelas > 1 ? `Parcelas: ${r.parcelas}x de ${formatarMoedaBR(r.valor / r.parcelas)}` : "Parcelas: à vista") : null,
  ].filter((l) => l !== null).join("\n");
  return linhas;
}

/** Botão que fica em todo lançamento feito pelo bot: abre o menu ✏️ Editar · 🗑️ Apagar · ❌ Cancelar (ver callbacks.ts). */
export const tecladoCorrigir = (transacaoId: number) => ({ inline_keyboard: [[{ text: "✏️ Corrigir", callback_data: `corrigir:${transacaoId}` }]] });

/** Resposta padrão depois de lançar (ou atualizar): os dados + "✅ Lançado" + gasto diário do mês (sem o "Confirma?")
 *  + o limite mensal da categoria, quando ela tem um (passe o id do lançamento). */
export async function textoLancado(admin: ReturnType<typeof createClient>, userId: string, dados: string, rotulo = "✅ Lançado", transacaoId?: number | null): Promise<string> {
  const [diario, limite] = await Promise.all([textoGastoDiario(admin, userId), textoLimiteCategoria(admin, userId, transacaoId)]);
  return `${dados.replace(/\n+Confirma\?\s*$/, "")}\n\n${rotulo}${diario}${limite}`;
}

export async function enviarRascunho(
  token: string, chatId: number, rascunhoId: number, r: RascunhoLancamento,
  admin?: ReturnType<typeof createClient>, userId?: string, cabecalho?: string,
) {
  if (admin && userId) await ajustarCompetenciaFechamento(admin, userId, r); // mostra o mês certo se a fatura já fechou
  const linhas = `${textoLancamento(r, cabecalho)}\n\nConfirma?`;
  // "✏️ Editar" não abre o formulário direto: o Telegram só devolve os dados do mini app (sendData)
  // quando ele é aberto por um botão do TECLADO, não por botão inline. Então o toque vira o callback
  // "nleditar:<id>" e o bot responde com o botão do formulário DAQUELE rascunho (ver Deno.serve).
  const resp = await tg(token, "sendMessage", { chat_id: chatId, text: linhas, reply_markup: tecladoRascunho(rascunhoId) });
  // guarda a mensagem do rascunho: é nela que "Cancelar" vira "Resgatar" (também quando o cancelamento vem do teclado do ✏️ Editar)
  if (admin && resp?.result?.message_id) await admin.from("telegram_rascunhos").update({ mensagem_id: resp.result.message_id, status: "pendente" }).eq("id", rascunhoId);
}

const MESES_ABREV = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
/** '2026-10-01' -> 'Out/2026' */
export function mesAbrevAno(iso: string): string {
  const [a, m] = iso.split("-").map(Number);
  return `${MESES_ABREV[m - 1]}/${a}`;
}
