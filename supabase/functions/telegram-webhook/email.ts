// E-mail de conta (luz, gás, condomínio...) -> rascunho no Telegram, ligado à recorrência.
// O Google Apps Script do Gmail (scripts/gmail-contas.gs) manda cada e-mail rotulado para cá (ver index.ts, header
// x-email-secret). Aqui: acha a recorrência pelo remetente, lê valor e vencimento do texto, atualiza a ocorrência
// "a confirmar" do mês (sem valor no e-mail = vale o do mês anterior, que a ocorrência já traz) e manda o rascunho do bot.

import type { createClient } from "npm:@supabase/supabase-js@2";
import { tg, formatarMoedaBR, rotuloMetodo } from "./util.ts";
import { rotuloBotaoPago } from "./lembretes.ts";
import { enviarRascunho, carregarListasUsuario } from "./lancamentos.ts";
import { textoParecidos, tecladoParecidos } from "../_shared/parecidos.ts";
import { enviarPush } from "../_shared/webpush.ts";
import { responderDecisaoParecido, acaoDe } from "./decisao-parecido.ts";
import { hojeBrasiliaISO, somarDiasISO, normalizarTexto, type RascunhoLancamento } from "./parser.ts";

export interface EmailConta { messageId: string; from: string; subject: string; body: string; /** dia (AAAA-MM-DD) em que o e-mail chegou; ausente em scripts antigos */ data?: string }
export interface RecorrenciaEmail { id: number; descricao: string; categoria: string }
/** Vínculo cadastrado em ⚙️ Configurações > E-mails (tabela email_contas_vinculos): remetente e/ou palavra do assunto -> recorrência. */
export interface VinculoEmail { remetente: string; palavra: string; recorrencia_id: number | null }
export interface OcorrenciaEmail { id: number; data: string; valor: number | string }

const numeroBR = (s: string) => parseFloat(s.replace(/\./g, "").replace(",", "."));
/** Valor depois de "R$", com centavos opcionais (grupo 1): "R$ 15", "R$ 1.500", "R$ 35,90". */
const RS = String.raw`r\$\s*(\d+(?:\.\d{3})*(?:,\d{2})?)(?![\d,])`;
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Valor e vencimento de um texto de conta. Valor: o que vem logo depois de "valor total / total a pagar / valor da fatura /
 *  valor do documento..." (ou o único "R$" do texto); sem isso, null (o chamador usa o valor do mês anterior). */
export function extrairDadosConta(textoBruto: string, hoje = hojeBrasiliaISO()): { valor: number | null; vencimento: string | null } {
  const texto = textoBruto.replace(/\s+/g, " ");
  const baixo = normalizarTexto(texto);
  const rotulos = ["total a pagar", "valor a pagar", "valor total", "total da fatura", "valor da fatura", "valor do documento", "valor da conta", "valor"];
  let valor: number | null = null;
  // Com "R$" os centavos são opcionais ("Seu Pix de R$ 15 foi enviado"); sem "R$", só número com ",00".
  const dinheiro = [...baixo.matchAll(new RegExp(String.raw`${RS}|(\d{1,3}(?:\.\d{3})*,\d{2})(?!\d)`, "g"))];
  for (const r of rotulos) {
    const achado = dinheiro.find((m) => {
      const antes = baixo.slice(Math.max(0, (m.index ?? 0) - 45), m.index ?? 0);
      return antes.includes(r);
    });
    if (achado) { valor = numeroBR(achado[1] ?? achado[2]); break; }
  }
  if (valor === null) {
    const comRS = [...baixo.matchAll(new RegExp(RS, "g"))].map((m) => numeroBR(m[1]));
    const unicos = [...new Set(comRS)];
    if (unicos.length === 1) valor = unicos[0];
  }
  if (valor !== null && !(valor > 0)) valor = null;

  let vencimento: string | null = null;
  const mv = baixo.match(/venc\w*[^0-9]{0,30}(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (mv) {
    const d = Number(mv[1]), m = Number(mv[2]);
    let a = mv[3] ? Number(mv[3]) : Number(hoje.slice(0, 4));
    if (a < 100) a += 2000;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) vencimento = iso(a, m, d);
  }
  return { valor, vencimento };
}

/** Recorrência do vínculo que casa com o e-mail: remetente contido no "De", palavra contida no assunto (com os dois
 *  preenchidos, precisam casar os dois). Vínculo com os dois campos ganha do que tem um só (é mais específico). */
export function recorrenciaDoEmail(recs: RecorrenciaEmail[], vinculos: VinculoEmail[], from: string, subject: string): RecorrenciaEmail | null {
  const v = vinculoDoEmail(recs, vinculos, from, subject);
  return v && "rec" in v ? v.rec : null;
}

/** Vínculo que casa com o e-mail: a recorrência dele, ou `avulso` quando o vínculo é "Sem recorrência" (recorrencia_id nulo:
 *  o e-mail vira um lançamento avulso, ex.: "Pix enviado"). Vínculo com remetente E palavra ganha do que tem um só; vínculo
 *  de recorrência apagada/encerrada é pulado. */
export function vinculoDoEmail(recs: RecorrenciaEmail[], vinculos: VinculoEmail[], from: string, subject: string): { rec: RecorrenciaEmail } | { avulso: true } | null {
  const de = normalizarTexto(from), assunto = normalizarTexto(subject);
  const completo = (v: VinculoEmail) => Number(!!(v.remetente && v.palavra));
  const casam = vinculos.filter((v) => {
    const rem = normalizarTexto(v.remetente || "").trim(), pal = normalizarTexto(v.palavra || "").trim();
    // palavra: TODAS as palavras dela no assunto, em qualquer ordem ("pix enviado" casa com "Seu Pix foi enviado")
    return (rem || pal) && (!rem || de.includes(rem)) && (!pal || pal.split(/\s+/).every((p) => assunto.includes(p)));
  }).sort((a, b) => completo(b) - completo(a));
  for (const v of casam) {
    if (v.recorrencia_id == null) return { avulso: true };
    const r = recs.find((x) => x.id === v.recorrencia_id);
    if (r) return { rec: r };
  }
  return null;
}

/** Dados de um e-mail "Sem recorrência" (ex.: "Pix enviado" do Mercado Pago) para montar o lançamento avulso:
 *  - valor: o do rótulo ("valor", "total"...) ou o único R$ do texto; com vários R$ sem rótulo, o primeiro;
 *  - tipo: receita quando o e-mail fala em recebido/recebeu (e não em enviado/pagou), senão despesa;
 *  - descricao: o nome depois de "para"/"de" (quem recebeu/mandou), senão em branco (o assunto, tipo "Seu Pix foi enviado", não diz nada);
 *  - texto: assunto + o trecho em volta do valor, usado para adivinhar a categoria e a forma de pagamento. */
export function dadosAvulsoDoEmail(subject: string, body: string): { valor: number | null; tipo: "entradas" | "saidas"; descricao: string; texto: string; pessoa: string | null } {
  const corpo = body.replace(/\s+/g, " ").trim();
  let valor = extrairDadosConta(`${subject} ${corpo}`).valor;
  const primeiro = corpo.match(new RegExp(RS, "i"));
  if (valor === null && primeiro) valor = numeroBR(primeiro[1]);
  const pos = primeiro?.index ?? 0;
  const trecho = corpo.slice(Math.max(0, pos - 150), pos + 250);
  const cab = normalizarTexto(`${subject} ${trecho}`);
  const recebeu = /\b(recebid[oa]|recebeu|recebimento)\b/.test(cab) && !/\b(enviad[oa]|enviou|pagou|pagamento efetuado|transferiu)\b/.test(cab);
  const tipo: "entradas" | "saidas" = recebeu ? "entradas" : "saidas";
  const nome = trecho.match(new RegExp(`\\b${recebeu ? "de" : "para"}:?\\s+([A-ZÀ-Ý][\\p{L}'&-]*(?:\\s+(?:d[aeo]s?\\s+)?[A-ZÀ-Ý][\\p{L}'&-]*){0,4})`, "u"))?.[1];
  const titulo = (s: string) => s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, e, l) => e + l.toUpperCase()).replace(/\s(D[aeo]s?)\s/g, (m) => m.toLowerCase());
  const descricao = nome ? titulo(nome.trim()).slice(0, 60) : "";
  return { valor, tipo, descricao, texto: `${subject} ${trecho}`.trim(), pessoa: nome?.trim() || null };
}

const CONECTIVOS_NOME = new Set(["da", "de", "do", "das", "dos", "e"]);
const palavrasDoNome = (s: string) => normalizarTexto(s).split(/[^a-z0-9]+/).filter((p) => p && !CONECTIVOS_NOME.has(p));

/** Quem recebeu/mandou o Pix é você mesmo (o "Seu nome completo" de Configurações > E-mails)? Precisa de nome e sobrenome
 *  (2+ palavras), o mesmo primeiro nome, e todas as palavras dele no seu nome ("Rafael Braz" casa com "Rafael da Silva Braz";
 *  e-mails costumam abreviar o nome). Um nome só ("Rafael") é pouco para decidir. */
export function ehOTitular(pessoa: string | null, titular: string | null | undefined): boolean {
  const p = palavrasDoNome(pessoa ?? ""), t = palavrasDoNome(titular ?? "");
  if (p.length < 2 || t.length < 2 || p[0] !== t[0]) return false;
  return p.every((x) => t.includes(x));
}

/** Monta o rascunho de um lançamento avulso a partir de texto (o mesmo caminho do SMS de cartão: categoria adivinhada pelo
 *  texto, "Outros" se não souber). Vem do index.ts (processarTextoLivre) para não haver import circular. */
export type LancarAvulso = (chatId: number, texto: string, opcoes: { valor: number; tipo: "entradas" | "saidas"; descricao: string; data: string; cabecalho: string }) => Promise<void>;

const PALAVRAS_COMUNS = new Set(["conta", "contas", "fatura", "boleto", "pagamento", "valor", "casa", "mensal", "digital", "servico", "servicos", "cobranca"]);

/** Sem remetente cadastrado: acha a recorrência pelas PALAVRAS da descrição/categoria dela no remetente, no assunto ou no corpo
 *  ("Luz Light" -> "light", "Gás Naturgy" -> "naturgy", "Condomínio" -> "condominio"). Palavra no remetente/assunto vale 2, no corpo 1;
 *  precisa de pelo menos 2 pontos e de um vencedor único. */
export function recorrenciaPorPalavras(recs: RecorrenciaEmail[], from: string, subject: string, body: string): RecorrenciaEmail | null {
  const cab = normalizarTexto(`${from} ${subject}`);
  const corpo = normalizarTexto(body.slice(0, 5000));
  const placar = recs.map((r) => {
    const palavras = [...new Set(normalizarTexto(`${r.descricao} ${r.categoria}`).split(/[^a-z0-9]+/).filter((p) => p.length >= 4 && !PALAVRAS_COMUNS.has(p)))];
    let pontos = 0;
    for (const p of palavras) pontos += cab.includes(p) ? 2 : corpo.includes(p) ? 1 : 0;
    return { r, pontos };
  }).filter((x) => x.pontos >= 2).sort((a, b) => b.pontos - a.pontos);
  if (!placar.length) return null;
  return placar.length === 1 || placar[0].pontos > placar[1].pontos ? placar[0].r : null;
}

/** Ocorrência "a confirmar" que essa conta representa: a de data mais próxima do vencimento (até 25 dias); sem vencimento,
 *  a primeira de hoje (ou até 10 dias atrás) em diante. */
export function escolherOcorrencia(ocs: OcorrenciaEmail[], vencimento: string | null, hoje: string): OcorrenciaEmail | null {
  const ordenadas = [...ocs].sort((a, b) => a.data.localeCompare(b.data));
  if (vencimento) {
    const dias = (a: string, b: string) => Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
    const melhor = ordenadas.map((o) => ({ o, d: dias(o.data.slice(0, 10), vencimento) })).sort((x, y) => x.d - y.d)[0];
    return melhor && melhor.d <= 25 ? melhor.o : null;
  }
  const piso = somarDiasISO(hoje, -10);
  return ordenadas.find((o) => o.data.slice(0, 10) >= piso) ?? null;
}

const nomeCurto = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).replace(/^.*@/, "@").slice(0, 40);

type Admin = ReturnType<typeof createClient>;
export interface DadosConta { valor: number | null; vencimento: string | null }
type Marcar = (status: string, extra?: Record<string, unknown>) => unknown;

const CAMPOS = "id, data, valor, tipo, metodo, categoria, descricao, competencia, data_indefinida";

/** Data cadastrada no app para esta conta: a da próxima ocorrência "a confirmar" da recorrência (com data definida). */
export async function dataCadastradaDaConta(admin: Admin, userId: string, rec: RecorrenciaEmail, hoje: string): Promise<string | null> {
  const { data } = await admin.from("transacoes").select("id, data, valor, data_indefinida")
    .eq("user_id", userId).eq("recorrencia_id", rec.id).eq("a_confirmar", true).order("data", { ascending: true });
  const ocs = ((data ?? []) as (OcorrenciaEmail & { data_indefinida?: boolean })[]).filter((o) => !o.data_indefinida);
  return escolherOcorrencia(ocs, null, hoje)?.data.slice(0, 10) ?? null;
}

/** Lançamentos JÁ existentes (confirmados) com o MESMO valor (centavo a centavo) e a MESMA data da conta. A data é o vencimento
 *  do e-mail; sem ele, a cadastrada no app (`dataCadastrada`); sem as duas, o dia em que o e-mail chegou (`chegada`).
 *  Sem valor no e-mail não há o que comparar: nada é parecido. */
export async function buscarSimilares(admin: Admin, userId: string, _rec: RecorrenciaEmail, dados: DadosConta, chegada: string, dataCadastrada: string | null = null): Promise<Record<string, unknown>[]> {
  if (dados.valor === null) return [];
  const base = dados.vencimento ?? dataCadastrada ?? chegada;
  const { data } = await admin.from("transacoes").select(`${CAMPOS}, recorrencia_id`)
    .eq("user_id", userId).eq("tipo", "saidas").eq("a_confirmar", false).eq("data", base).order("data", { ascending: true });
  const centavos = (n: number) => Math.round(Math.abs(n) * 100);
  return ((data ?? []) as Record<string, unknown>[]).filter((t) =>
    String(t.data).slice(0, 10) === base && centavos(Number(t.valor)) === centavos(dados.valor as number));
}

/** Conta já lançada que esse Pix enviado paga: despesa ainda "a pagar" (agendado), fora de "A confirmar" e do cartão de
 *  crédito, com o MESMO valor (centavo a centavo) e data até 1 dia antes ou depois do Pix. Mais próximas do dia primeiro. */
export interface ContaPix { id: number; data: string; valor: number | string; descricao: string | null; categoria: string | null; metodo: string | null; a_confirmar?: boolean | null; agendado?: boolean | null }
export function contasPagasPeloPix(linhas: ContaPix[], valor: number, dataPix: string, metodosCredito: Set<string>): ContaPix[] {
  const centavos = (n: number) => Math.round(Math.abs(n) * 100);
  const dias = (a: string) => Math.abs((Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${dataPix}T00:00:00Z`)) / 86400000);
  return linhas
    .filter((t) => t.agendado === true && !t.a_confirmar && !metodosCredito.has(String(t.metodo ?? "")) &&
      centavos(Number(t.valor)) === centavos(valor) && dias(String(t.data)) <= 1)
    .sort((a, b) => dias(String(a.data)) - dias(String(b.data)) || a.id - b.id);
}

/** Pergunta do Pix que bate com conta(s) lançada(s): um botão "Marcar como pago: <conta>" por conta (o mesmo do aviso de
 *  vencimentos, callback pgmarcar), e embaixo "➕ É outro gasto" (lança como avulso) e "❌ Cancelar". */
export function mensagemPixConta(assunto: string, valor: number, pessoa: string | null, contas: ContaPix[], seq: number) {
  const nome = (c: ContaPix) => c.descricao || c.categoria || "Despesa";
  const dia = (c: ContaPix) => String(c.data).slice(0, 10).split("-").reverse().slice(0, 2).join("/");
  const texto = [
    `📧 ${assunto}`,
    `Pix de ${formatarMoedaBR(valor)}${pessoa ? ` para ${pessoa}` : ""}.`,
    contas.length === 1
      ? `É o pagamento de ${nome(contas[0])} (${dia(contas[0])})?`
      : "É o pagamento de uma destas contas?\n" + contas.map((c) => `• ${nome(c)} (${dia(c)})`).join("\n"),
  ].join("\n");
  const reply_markup = {
    inline_keyboard: [
      ...contas.slice(0, 5).map((c) => [{ text: rotuloBotaoPago(false, nome(c), true), callback_data: `pgmarcar:${c.id}` }]),
      [{ text: "➕ É outro gasto", callback_data: `pixnovo:${seq}` }, { text: "❌ Cancelar", callback_data: "cancelar" }],
    ],
  };
  return { text: texto, reply_markup };
}

/** Avisa o usuário: pelo Telegram quando vinculado (chatId), senão por notificação no aparelho (Web Push). */
function avisador(admin: Admin, token: string, userId: string, chatId: number | null) {
  return (texto: string, extra: Record<string, unknown> = {}) => chatId
    ? tg(token, "sendMessage", { chat_id: chatId, text: texto, ...extra })
    : enviarPush(admin, userId, { titulo: "📧 Conta por e-mail", corpo: texto, url: "./", tag: "email-conta" });
}

/** E-mail de um vínculo "Sem recorrência": vira um rascunho de lançamento avulso (como um SMS de cartão), com o valor do
 *  e-mail, a data em que chegou e a categoria adivinhada pelo texto ("Outros" se não souber). Sem Telegram não há rascunho:
 *  o aviso no aparelho diz o valor para lançar no app. */
async function processarEmailAvulso(
  admin: Admin, token: string, userId: string, chatId: number | null, e: EmailConta, marcar: Marcar, lancarAvulso?: LancarAvulso,
): Promise<{ ok: boolean; status: string }> {
  const avisar = avisador(admin, token, userId, chatId);
  const d = dadosAvulsoDoEmail(e.subject, e.body);
  const assunto = e.subject.replace(/\s+/g, " ").trim().slice(0, 80);
  // Pix para/de uma conta sua (mesmo nome do titular): transferência entre suas contas, não é despesa nem receita — ignora
  const { data: cfg } = await admin.from("email_contas_config").select("titular").eq("user_id", userId).maybeSingle();
  if (ehOTitular(d.pessoa, (cfg as { titular?: string } | null)?.titular)) {
    await marcar("transferencia_propria");
    return { ok: true, status: "transferencia_propria" };
  }
  if (d.valor === null) {
    await marcar("avulso_sem_valor");
    // Com Telegram vira rascunho do mesmo jeito (categoria adivinhada, "Outros" se não souber), só que sem valor:
    // o Confirmar pede o valor, que entra respondendo à mensagem ("25") ou pelo ✏️ Editar.
    if (chatId && lancarAvulso) {
      await lancarAvulso(chatId, d.texto, { valor: 0, tipo: d.tipo, descricao: d.descricao, data: e.data ?? hojeBrasiliaISO(), cabecalho: `📧 ${assunto}` });
    } else {
      await avisar(`📧 ${assunto}\nNão achei o valor nesse e-mail: lance pelo app.`);
    }
    return { ok: true, status: "avulso_sem_valor" };
  }
  // Pix enviado com o mesmo valor de uma conta do dia ainda "a pagar" (ex.: Terapia): pergunta se é ela, em vez de lançar de novo
  if (chatId && d.tipo === "saidas") {
    const dataPix = e.data ?? hojeBrasiliaISO();
    const [{ data: linhas }, { data: metodos }] = await Promise.all([
      admin.from("transacoes").select("id, data, valor, descricao, categoria, metodo, a_confirmar, agendado")
        .eq("user_id", userId).eq("tipo", "saidas").eq("agendado", true)
        .gte("data", somarDiasISO(dataPix, -1)).lte("data", somarDiasISO(dataPix, 1)),
      admin.from("menu_itens").select("nome, metodo_kind, banco").eq("tipo", "Método").eq("user_id", userId).eq("metodo_kind", "Crédito"),
    ]);
    const creditos = new Set(((metodos ?? []) as Parameters<typeof rotuloMetodo>[0][]).map((m) => rotuloMetodo(m)));
    const contas = contasPagasPeloPix((linhas ?? []) as ContaPix[], d.valor, dataPix, creditos);
    if (contas.length) {
      const { data: linhaEmail } = await admin.from("emails_processados")
        .update({ status: "aguardando_pix", pendente: { pix: { texto: d.texto, valor: d.valor, tipo: d.tipo, descricao: d.descricao, data: dataPix, cabecalho: `📧 ${assunto}` } } })
        .eq("user_id", userId).eq("message_id", e.messageId).select("seq").single();
      const seq = (linhaEmail as { seq: number } | null)?.seq;
      if (seq) {
        await tg(token, "sendMessage", { chat_id: chatId, ...mensagemPixConta(assunto, d.valor, d.pessoa ? d.descricao : null, contas, seq) });
        return { ok: true, status: "aguardando_pix" };
      }
    }
  }
  if (!chatId || !lancarAvulso) {
    await marcar("avulso");
    await avisar(`${assunto}: ${formatarMoedaBR(d.valor)}${d.descricao ? ` (${d.descricao})` : ""}. Lance no app.`);
    return { ok: true, status: "avulso" };
  }
  await lancarAvulso(chatId, d.texto, { valor: d.valor, tipo: d.tipo, descricao: d.descricao, data: e.data ?? hojeBrasiliaISO(), cabecalho: `📧 ${assunto}` });
  await marcar("avulso");
  return { ok: true, status: "avulso" };
}

/** chatId null = usuário sem Telegram: os avisos vão por notificação no aparelho e a conta fica no grupo "A confirmar" do app. */
export async function processarEmailConta(
  admin: Admin, token: string, userId: string, chatId: number | null, e: EmailConta, lancarAvulso?: LancarAvulso,
): Promise<{ ok: boolean; status: string }> {
  const { error: jaTem } = await admin.from("emails_processados").insert({ user_id: userId, message_id: e.messageId, remetente: e.from.slice(0, 200), assunto: e.subject.slice(0, 200), status: "recebido" });
  if (jaTem) return { ok: true, status: "duplicado" }; // mesmo e-mail nunca é processado duas vezes
  const marcar: Marcar = (status, extra = {}) =>
    admin.from("emails_processados").update({ status, ...extra }).eq("user_id", userId).eq("message_id", e.messageId);

  const { data: recs } = await admin.from("recorrencias").select("id, descricao, categoria, tipo")
    .eq("user_id", userId).eq("status", "ativa");
  const { data: vincs } = await admin.from("email_contas_vinculos").select("remetente, palavra, recorrencia_id").eq("user_id", userId);
  const despesas = ((recs ?? []) as (RecorrenciaEmail & { tipo: string })[]).filter((r) => r.tipo === "saidas");
  const vinculo = vinculoDoEmail(despesas, (vincs ?? []) as VinculoEmail[], e.from, e.subject);
  if (vinculo && "avulso" in vinculo) return await processarEmailAvulso(admin, token, userId, chatId, e, marcar, lancarAvulso);
  const rec = vinculo?.rec ?? recorrenciaPorPalavras(despesas, e.from, e.subject, e.body);
  if (!rec) {
    await marcar("sem_recorrencia");
    await avisador(admin, token, userId, chatId)(`📧 E-mail de ${nomeCurto(e.from)} — "${e.subject.slice(0, 80)}"\nNão consegui ligar a nenhuma recorrência. Cadastre o remetente ou uma palavra do assunto em ⚙️ Configurações > E-mails para eu vincular da próxima vez.`);
    return { ok: true, status: "sem_recorrencia" };
  }

  const hoje = hojeBrasiliaISO();
  const chegada = e.data ?? hoje; // dia em que o e-mail chegou
  const dados = extrairDadosConta(`${e.subject}\n${e.body}`, chegada);
  const similaresDaConta = async () => buscarSimilares(admin, userId, rec, dados, chegada, dados.vencimento ? null : await dataCadastradaDaConta(admin, userId, rec, hoje)); // ano do vencimento sem ano = o do dia em que o e-mail chegou
  const nome = rec.descricao || rec.categoria;

  // O que já aconteceu com essa conta (mesma recorrência) nos últimos 60 dias: lembrete repetido não avisa de novo, e uma
  // decisão sua ("é o mesmo" / "é outro") vale para os e-mails seguintes.
  const desde = new Date(Date.now() - 60 * 86400000).toISOString();
  const { data: anteriores } = await admin.from("emails_processados").select("transacao_id, status")
    .eq("user_id", userId).eq("recorrencia_id", rec.id).in("status", ["rascunho", "atualizado", "repetido", "sem_ocorrencia", "aguardando", "ignorado", "outro"]).gte("criado_em", desde);
  const jaTratada = (anteriores ?? []) as { transacao_id: number | null; status: string }[];
  if (jaTratada.some((x) => x.status === "ignorado" || x.status === "aguardando")) { // já perguntei / você já disse que é o mesmo
    await marcar("repetido", { recorrencia_id: rec.id });
    return { ok: true, status: "repetido" };
  }

  // Sem Telegram não há botões para perguntar "é o mesmo?": segue com a conta e o aviso no aparelho pede para conferir.
  if (!chatId) {
    const parecido = !jaTratada.some((x) => x.status === "outro") && (await similaresDaConta()).length > 0;
    return await executarConta(admin, token, userId, null, rec, dados, marcar, jaTratada, parecido);
  }
  // Já existe um lançamento parecido? Pergunta se é o mesmo (não decidiu "é outro" antes).
  if (!jaTratada.some((x) => x.status === "outro")) {
    const similares = await similaresDaConta();
    if (similares.length) {
      const { data: linhaEmail } = await admin.from("emails_processados")
        .update({ status: "aguardando", recorrencia_id: rec.id, pendente: { valor: dados.valor, vencimento: dados.vencimento, similares: similares.map((s) => s.id) } })
        .eq("user_id", userId).eq("message_id", e.messageId).select("seq").single();
      const seq = (linhaEmail as { seq: number } | null)?.seq;
      if (seq) {
        await tg(token, "sendMessage", {
          chat_id: chatId,
          text: textoParecidos({ origem: "email", titulo: nome, valor: dados.valor, data: dados.vencimento, detalhe: dados.vencimento ? "vencimento" : undefined, parecidos: similares }),
          reply_markup: tecladoParecidos("email", seq, dados.valor !== null || !!dados.vencimento),
        });
        return { ok: true, status: "aguardando" };
      }
    }
  }
  return await executarConta(admin, token, userId, chatId, rec, dados, marcar, jaTratada);
}

/** Atualiza a ocorrência/lançamento da conta e manda o rascunho (ou o aviso de "a pagar" atualizado). */
export async function executarConta(
  admin: Admin, token: string, userId: string, chatId: number | null, rec: RecorrenciaEmail, dados: DadosConta, marcar: Marcar,
  jaTratada: { transacao_id: number | null; status: string }[], temParecido = false, criou = false,
): Promise<{ ok: boolean; status: string }> {
  const hoje = hojeBrasiliaISO();
  const avisar = avisador(admin, token, userId, chatId);
  const notaParecido = temParecido ? "\n⚠️ Já existe um lançamento parecido: confira antes de confirmar." : "";
  const nome = rec.descricao || rec.categoria;
  const { data: ocs } = await admin.from("transacoes").select(CAMPOS)
    .eq("user_id", userId).eq("recorrencia_id", rec.id).eq("a_confirmar", true).order("data", { ascending: true });
  const campos = CAMPOS;
  // Candidatas da MESMA recorrência: as "a confirmar" (viram rascunho) e as já confirmadas ainda "a pagar". A escolha vale para o
  // conjunto todo — a conta que acabou de chegar é a mais próxima de vencer, esteja ela confirmada ou não (a de outubro já
  // confirmada vence antes da de novembro a confirmar).
  const piso = somarDiasISO(hoje, -10);
  const { data: apagar } = await admin.from("transacoes").select(campos)
    .eq("user_id", userId).eq("recorrencia_id", rec.id).eq("a_confirmar", false).gte("data", piso).order("data", { ascending: true });
  const doRascunho = ((ocs ?? []) as Record<string, unknown>[]).map((o) => ({ ...o, _rascunho: true }));
  const jaConfirmadas = ((apagar ?? []) as Record<string, unknown>[]).map((o) => ({ ...o, _rascunho: false }));
  let candidatas = [...doRascunho, ...jaConfirmadas] as Record<string, unknown>[];
  let ocorrencia = escolherOcorrencia(candidatas as unknown as OcorrenciaEmail[], dados.vencimento, hoje);
  let rascunhoDeOcorrencia = !!ocorrencia && (candidatas.find((o) => o.id === ocorrencia!.id) as Record<string, unknown>)._rascunho === true;
  if (!ocorrencia && (rec.descricao || "").trim().length >= 4) {
    // 3) lançamento avulso "a pagar" com a mesma descrição (não veio da recorrência)
    const { data: avulsos } = await admin.from("transacoes").select(campos)
      .eq("user_id", userId).eq("tipo", "saidas").eq("a_confirmar", false).ilike("descricao", `%${rec.descricao.trim()}%`).gte("data", piso).order("data", { ascending: true });
    candidatas = (avulsos ?? []) as Record<string, unknown>[];
    ocorrencia = escolherOcorrencia(candidatas as unknown as OcorrenciaEmail[], dados.vencimento, hoje);
    rascunhoDeOcorrencia = false;
  }
  if (!ocorrencia) {
    if (jaTratada.length) { await marcar("repetido", { recorrencia_id: rec.id }); return { ok: true, status: "repetido" }; } // ex.: já confirmada
    if (dados.vencimento && dados.vencimento < piso) { // fatura antiga (vencimento já passou): não é para nenhuma ocorrência atual
      await marcar("repetido", { recorrencia_id: rec.id });
      await avisar(`📧 ${nome}: chegou um e-mail de fatura antiga${dados.valor ? ` (${formatarMoedaBR(dados.valor)})` : ""}, vencimento ${dados.vencimento.split("-").reverse().join("/")}. Ignorei: não é a conta deste mês.`);
      return { ok: true, status: "repetido" };
    }
    // Nenhuma ocorrência da conta: cria a "a confirmar" (data do vencimento ou "?/mês") e segue o fluxo normal, para você ajustar no rascunho
    if (!criou) {
      const { data: r } = await admin.from("recorrencias").select("tipo, valor, metodo, categoria, descricao, frequencia").eq("id", rec.id).eq("user_id", userId).maybeSingle();
      const valor = dados.valor ?? Number(r?.valor);
      if (r && valor > 0) {
        const { error } = await admin.from("transacoes").insert({
          user_id: userId, tipo: r.tipo, data: dados.vencimento ?? hoje, valor, metodo: r.metodo, categoria: r.categoria, descricao: r.descricao,
          forma_pagamento: "À vista", tipo_recorrencia: "Pontual", competencia: `${(dados.vencimento ?? hoje).slice(0, 7)}-01`,
          status: "Ativa", recorrencia_id: rec.id, a_confirmar: true, data_indefinida: !dados.vencimento, agendado: true,
          duplicata_ok: r.frequencia === "semanal",
        });
        if (!error) return await executarConta(admin, token, userId, chatId, rec, dados, marcar, jaTratada, temParecido, true);
        console.error("Ocorrência não criada pelo e-mail:", error);
      }
    }
    await marcar("sem_ocorrencia", { recorrencia_id: rec.id });
    await avisar(`📧 ${nome}: chegou o e-mail${dados.valor ? ` (${formatarMoedaBR(dados.valor)})` : ""}, mas não achei nenhum lançamento "a confirmar" nem "a pagar" dessa conta para atualizar.`);
    return { ok: true, status: "sem_ocorrencia" };
  }

  const linha = candidatas.find((o) => o.id === ocorrencia!.id) as Record<string, unknown>;
  const valorAnterior = Number(linha.valor);
  const mudancas: Record<string, unknown> = {};
  if (dados.valor !== null) mudancas.valor = dados.valor;
  const dataAtual = String(linha.data).slice(0, 10);
  // vencimento do e-mail: a data passa a ser definida (sai do "?/mês")
  if (dados.vencimento && (dados.vencimento !== dataAtual || linha.data_indefinida)) { mudancas.data = dados.vencimento; mudancas.data_indefinida = false; }
  if (Object.keys(mudancas).length) {
    const atualizar = (m: Record<string, unknown>) => {
      const q = admin.from("transacoes").update(m).eq("id", ocorrencia!.id).eq("user_id", userId);
      return rascunhoDeOcorrencia ? q.eq("a_confirmar", true) : q;
    };
    let { error } = await atualizar(mudancas);
    if (error && mudancas.data) { // data já ocupada por outra ocorrência (índice único): atualiza só o valor
      delete mudancas.data; delete mudancas.data_indefinida;
      if (Object.keys(mudancas).length) ({ error } = await atualizar(mudancas));
    }
    if (error) console.error("Ocorrência não atualizada pelo e-mail:", error);
  }
  const valorFinal = Number(mudancas.valor ?? valorAnterior);
  const dataFinal = String(mudancas.data ?? dataAtual);
  // lembrete repetido da mesma ocorrência sem nada de novo (mesmo valor e data): só registra, sem novo aviso
  const jaAvisada = jaTratada.some((x) => x.transacao_id === ocorrencia.id);
  const semNovidade = !(("valor" in mudancas && Number(mudancas.valor) !== valorAnterior) || ("data" in mudancas && String(mudancas.data) !== dataAtual));
  if (jaAvisada && semNovidade) { await marcar("repetido", { recorrencia_id: rec.id, transacao_id: ocorrencia.id }); return { ok: true, status: "repetido" }; }

  if (!rascunhoDeOcorrencia) {
    const origem = dados.valor !== null ? "valor do e-mail" : "e-mail sem valor: mantive o valor do mês anterior";
    await marcar("atualizado", { recorrencia_id: rec.id, transacao_id: ocorrencia.id });
    await avisar(
      `📧 ${nome} — atualizei o lançamento em "a pagar"\n${formatarMoedaBR(valorFinal)} · vence ${dataFinal.split("-").reverse().join("/")} (${origem})${dados.valor !== null && valorAnterior > 0 && Math.abs(dados.valor - valorAnterior) / valorAnterior > 0.4 ? `\n⚠️ Bem diferente do mês anterior (${formatarMoedaBR(valorAnterior)})` : ""}${notaParecido}`,
      { reply_markup: { inline_keyboard: [[{ text: "✏️ Editar", callback_data: `ultedit:${ocorrencia.id}` }, { text: "❌ Cancelar", callback_data: "cancelar" }]] } },
    );
    return { ok: true, status: "atualizado" };
  }

  // Sem Telegram: a própria ocorrência "a confirmar" (já atualizada acima) é o rascunho — fica no grupo "A confirmar" do app.
  if (!chatId) {
    const alertaValor = dados.valor !== null && valorAnterior > 0 && Math.abs(dados.valor - valorAnterior) / valorAnterior > 0.4
      ? `\n⚠️ Bem diferente do mês anterior (${formatarMoedaBR(valorAnterior)})` : "";
    await marcar(jaAvisada ? "atualizado" : "rascunho", { recorrencia_id: rec.id, transacao_id: ocorrencia.id });
    await avisar(`${nome}: ${formatarMoedaBR(valorFinal)} · vence ${dataFinal.split("-").reverse().join("/")} (${dados.valor !== null ? "valor do e-mail" : "e-mail sem valor: mesmo valor do mês anterior"})${alertaValor}${notaParecido}\nConfirme no app, no grupo "A confirmar" das Despesas.`);
    return { ok: true, status: "rascunho" };
  }

  // rascunho da própria ocorrência (o mesmo do lembrete: confirmar atualiza a linha, nunca insere outra)
  const listas = await carregarListasUsuario(admin, userId);
  const met = linha.metodo ? listas.metodos.find((m) => rotuloMetodo(m) === linha.metodo) ?? null : null;
  const rascunho: RascunhoLancamento = {
    tipo: linha.tipo === "entradas" ? "entradas" : "saidas", valor: valorFinal, descricao: String(linha.descricao ?? ""), categoria: String(linha.categoria ?? ""),
    metodo: (linha.metodo as string) ?? null, metodoKind: met?.metodo_kind ?? null, diaFechamento: met?.dia_fechamento ?? null,
    data: dataFinal, parcelas: null, competencia: linha.competencia ? String(linha.competencia).slice(0, 10) : null,
    metodoOrigem: "texto", ocorrenciaId: ocorrencia.id, dataIndefinida: !!linha.data_indefinida && !("data" in mudancas),
  };
  const { data: existentes } = await admin.from("telegram_rascunhos").select("id").eq("user_id", userId).eq("chat_id", chatId).contains("dados", { ocorrenciaId: ocorrencia.id }).limit(1);
  let rascunhoId: number;
  if (existentes && existentes.length) {
    rascunhoId = existentes[0].id;
    await admin.from("telegram_rascunhos").update({ dados: rascunho, status: "pendente" }).eq("id", rascunhoId);
  } else {
    const { data: novo, error } = await admin.from("telegram_rascunhos").insert({ user_id: userId, chat_id: chatId, dados: rascunho }).select("id").single();
    if (error || !novo) { console.error(error); await marcar("erro", { recorrencia_id: rec.id, transacao_id: ocorrencia.id }); return { ok: false, status: "erro" }; }
    rascunhoId = novo.id;
  }
  const origemValor = dados.valor !== null ? "valor do e-mail" : "e-mail sem valor: mesmo valor do mês anterior";
  const alerta = dados.valor !== null && valorAnterior > 0 && Math.abs(dados.valor - valorAnterior) / valorAnterior > 0.4
    ? `\n⚠️ Bem diferente do mês anterior (${formatarMoedaBR(valorAnterior)})` : "";
  await marcar(jaAvisada ? "atualizado" : "rascunho", { recorrencia_id: rec.id, transacao_id: ocorrencia.id });
  await enviarRascunho(token, chatId, rascunhoId, rascunho, admin, userId, `📧 ${nome}${jaAvisada ? " (atualizado por novo e-mail)" : ""} — ${origemValor}${dados.vencimento ? ` · vence ${dados.vencimento.split("-").reverse().join("/")}` : ""}${alerta}`);
  return { ok: true, status: "rascunho" };
}

/** Botões do aviso "já existe lançamento parecido" de um e-mail (emig / emat / emou) — resposta compartilhada com as demais origens. */
export async function tratarDecisaoEmail(
  admin: Admin, token: string, cq: { id: string; message: { message_id: number; text?: string } }, chatId: number, acao: string, seq: number,
): Promise<void> {
  const { data: tgUser } = await admin.from("telegram_users").select("user_id").eq("chat_id", chatId).maybeSingle();
  const userId = tgUser?.user_id as string | undefined;
  let linha: { recorrencia_id: number; pendente: unknown } | null = null;
  const marcar: Marcar = (status, extra = {}) => admin.from("emails_processados").update({ status, ...extra }).eq("seq", seq);
  const pend = () => ((linha?.pendente ?? {}) as { valor: number | null; vencimento: string | null; similares: number[] });
  await responderDecisaoParecido(admin, token, cq, chatId, acaoDe(acao), {
    carregar: async () => {
      if (!userId) return false;
      const { data } = await admin.from("emails_processados").select("recorrencia_id, status, pendente").eq("seq", seq).eq("user_id", userId).maybeSingle();
      if (!data || data.status !== "aguardando") return false;
      linha = data;
      return true;
    },
    ignorar: async () => { await marcar("ignorado"); },
    atualizar: async () => {
      const alvoId = (pend().similares ?? [])[0];
      const mudancas: Record<string, unknown> = {};
      if (pend().valor !== null && pend().valor !== undefined) mudancas.valor = pend().valor;
      if (pend().vencimento) mudancas.data = pend().vencimento;
      // Sem lançamento parecido ou sem valor/vencimento no e-mail: nada a atualizar — responde "não consegui" (edite pelo app)
      if (!alvoId || !Object.keys(mudancas).length) return false;
      let { error: erro } = await admin.from("transacoes").update(mudancas).eq("id", alvoId).eq("user_id", userId);
      if (erro && mudancas.data) { delete mudancas.data; if (Object.keys(mudancas).length) ({ error: erro } = await admin.from("transacoes").update(mudancas).eq("id", alvoId).eq("user_id", userId)); }
      if (erro) return false;
      await marcar("atualizado", { transacao_id: alvoId });
      return true;
    },
    outro: async () => {
      await marcar("outro");
      const { data: rec } = await admin.from("recorrencias").select("id, descricao, categoria").eq("id", linha!.recorrencia_id).maybeSingle();
      if (rec) await executarConta(admin, token, userId!, chatId, rec as RecorrenciaEmail, { valor: pend().valor ?? null, vencimento: pend().vencimento ?? null }, marcar, []);
    },
  });
}

/** Botões do aviso "já existe lançamento parecido" de uma mensagem/SMS (smig / smat / smou). */
export async function tratarDecisaoSms(
  admin: Admin, token: string, cq: { id: string; message: { message_id: number; text?: string } }, chatId: number, acao: string, rascunhoId: number,
): Promise<void> {
  const { data: tgUser } = await admin.from("telegram_users").select("user_id").eq("chat_id", chatId).maybeSingle();
  const userId = tgUser?.user_id as string | undefined;
  let d: RascunhoLancamento | null = null;
  await responderDecisaoParecido(admin, token, cq, chatId, acaoDe(acao), {
    carregar: async () => {
      if (!userId) return false;
      const { data } = await admin.from("telegram_rascunhos").select("dados").eq("id", rascunhoId).eq("chat_id", chatId).eq("user_id", userId).maybeSingle();
      if (!data) return false;
      d = data.dados as RascunhoLancamento;
      return true;
    },
    ignorar: async () => { await admin.from("telegram_rascunhos").delete().eq("id", rascunhoId); },
    atualizar: async () => {
      const alvoId = (d!.similares ?? [])[0];
      let erro: unknown = alvoId ? null : "sem alvo";
      if (alvoId) ({ error: erro } = await admin.from("transacoes").update({ valor: d!.valor, data: d!.data }).eq("id", alvoId).eq("user_id", userId));
      await admin.from("telegram_rascunhos").delete().eq("id", rascunhoId);
      return !erro;
    },
    outro: async () => { await enviarRascunho(token, chatId, rascunhoId, { ...d!, similares: undefined }, admin, userId!); },
  });
}

/** "➕ É outro gasto" na pergunta do Pix: o Pix não pagou nenhuma das contas, vira o lançamento avulso de sempre. */
export async function tratarPixOutroGasto(
  admin: Admin, token: string, cq: { id: string; message: { message_id: number; text?: string } }, chatId: number, seq: number, lancarAvulso: LancarAvulso,
): Promise<void> {
  const responder = (text: string) => tg(token, "answerCallbackQuery", { callback_query_id: cq.id, text });
  const { data: tgUser } = await admin.from("telegram_users").select("user_id").eq("chat_id", chatId).maybeSingle();
  if (!tgUser) { await responder("Conta não vinculada"); return; }
  const userId = (tgUser as { user_id: string }).user_id;
  const { data } = await admin.from("emails_processados").select("status, pendente").eq("seq", seq).eq("user_id", userId).maybeSingle();
  const linha = data as { status: string; pendente: { pix?: { texto: string; valor: number; tipo: "entradas" | "saidas"; descricao: string; data: string; cabecalho: string } } | null } | null;
  const pix = linha?.pendente?.pix;
  if (!linha || linha.status !== "aguardando_pix" || !pix) { await responder("Esse Pix já foi resolvido"); return; }
  await admin.from("emails_processados").update({ status: "avulso" }).eq("seq", seq).eq("user_id", userId);
  await responder("Lançando como outro gasto");
  await tg(token, "editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: `${cq.message.text ?? ""}\n\n➕ Lançado como outro gasto` });
  await lancarAvulso(chatId, pix.texto, { valor: pix.valor, tipo: pix.tipo, descricao: pix.descricao, data: pix.data, cabecalho: pix.cabecalho });
}
