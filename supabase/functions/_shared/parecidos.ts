// Aviso único de "já existe algo parecido": TODO lançamento que chega sozinho (mensagem/SMS, e-mail de conta, Pluggy)
// passa pela mesma busca e pergunta do mesmo jeito, com as mesmas opções; só muda a origem. Usado pelo telegram-webhook
// e pelo pluggy-webhook.

import { competenciaComFechamento, type FaturaFechada } from "../telegram-webhook/parser.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

export type OrigemAviso = "sms" | "email" | "pluggy";

export interface ParecidoTx {
  id: number; descricao: string | null; categoria: string; valor: number; data: string;
  metodo: string | null; a_confirmar: boolean; recorrencia_id: string | null;
}

const ROTULO: Record<OrigemAviso, string> = { sms: "💬 Mensagem", email: "📧 E-mail", pluggy: "🏦 Pluggy" };
const PREFIXO: Record<OrigemAviso, string> = { sms: "sm", email: "em", pluggy: "pg" };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const moeda = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const somarDias = (iso: string, d: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
const fmtDia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Varre as despesas/receitas do mês da data (a confirmar, a pagar, pagas...) e as ocorrências de recorrência próximas.
 *  `casada` = ocorrência "a confirmar" de recorrência que bate com o lançamento (nome e/ou valor); `parecidos` = o resto
 *  que se parece (palavra do nome + mesmo valor, mesmo valor em até 3 dias, ou nome inteiro em até 3 dias). */
export async function analisarParecidos(
  admin: Admin, userId: string,
  q: { tipo: "entradas" | "saidas"; valor: number; data: string; texto: string },
): Promise<{ casada: ParecidoTx | null; parecidos: ParecidoTx[] }> {
  const mes = q.data.slice(0, 7);
  const ini = [`${mes}-01`, somarDias(q.data, -12)].sort()[0];
  const fim = [`${mes}-31`, somarDias(q.data, 40)].sort().reverse()[0];
  const { data: todas } = await admin.from("transacoes")
    .select("id, descricao, categoria, valor, data, metodo, a_confirmar, recorrencia_id")
    .eq("user_id", userId).eq("tipo", q.tipo).gte("data", ini).lte("data", fim).order("data", { ascending: true });
  const lista = (todas ?? []) as ParecidoTx[];
  // Compara PALAVRAS inteiras (4+ letras): "churras" não bate com "churrasquinhodajo"
  const alvo = new Set(norm(q.texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 4));
  const dias = (d: string) => Math.abs(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) - Date.parse(`${q.data}T00:00:00Z`)) / 86400000;
  const nomeBate = (t: ParecidoTx) => {
    const palavras = norm(String(t.descricao ?? "")).split(/[^a-z0-9]+/).filter((p) => p.length >= 4);
    return palavras.length === 0 ? 0 : palavras.every((p) => alvo.has(p)) ? 2 : palavras.some((p) => alvo.has(p)) ? 1 : 0;
  };
  const mesmoValor = (t: ParecidoTx) => Math.abs(Math.abs(Number(t.valor)) - Math.abs(q.valor)) < 0.5;
  const casadas = lista.filter((t) => t.a_confirmar && t.recorrencia_id)
    .map((t) => ({ t, p: nomeBate(t) >= 2 || (nomeBate(t) >= 1 && mesmoValor(t)) ? nomeBate(t) + (mesmoValor(t) ? 1 : 0) : 0 }))
    .filter((x) => x.p > 0).sort((x, y) => y.p - x.p || dias(x.t.data) - dias(y.t.data));
  if (casadas.length) return { casada: casadas[0].t, parecidos: [] };
  // Parecido = mesmo valor (centavo a centavo) e mesma data. O nome não entra.
  const centavos = (n: number) => Math.round(Math.abs(n) * 100);
  const parecidos = lista.filter((t) => centavos(Number(t.valor)) === centavos(q.valor) && t.data.slice(0, 10) === q.data.slice(0, 10)).slice(0, 3);
  return { casada: null, parecidos };
}

const fmtDataLonga = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Lançamento que já existe, no MESMO formato da resposta padrão do bot (Despesa/Valor/Data/Categoria/Descrição/Forma). */
function blocoLancamento(t: ParecidoTx, tipo: "entradas" | "saidas"): string {
  return [
    tipo === "entradas" ? "💰 Receita" : "💸 Despesa",
    `Valor: ${moeda(Math.abs(Number(t.valor)))}`,
    `Data: ${fmtDataLonga(String(t.data))}${t.a_confirmar ? " (a confirmar)" : ""}`,
    `Categoria: ${t.categoria}`,
    `Descrição: ${t.descricao || "(em branco)"}`,
    `Forma de pgto.: ${t.metodo || "—"}`,
  ].join("\n");
}

/** Texto do aviso (igual para toda origem; só a primeira linha muda). */
export function textoParecidos(p: { origem: OrigemAviso; titulo: string; valor: number | null; data?: string | null; detalhe?: string; tipo?: "entradas" | "saidas"; parecidos: ParecidoTx[] | Record<string, unknown>[] }): string {
  const lista = (p.parecidos as ParecidoTx[]).slice(0, 3).map((t) => blocoLancamento(t, p.tipo ?? "saidas")).join("\n\n");
  const cab = `${ROTULO[p.origem]}: ${p.titulo}${p.valor !== null ? ` — ${moeda(p.valor)}` : ""}${p.data ? ` · ${fmtDia(p.data)}` : ""}${p.detalhe ? ` · ${p.detalhe}` : ""}`;
  return `${cab}\n⚠️ Já existe algo parecido:\n\n${lista}\n\nÉ o mesmo?`;
}

/** Botões do aviso (iguais para toda origem). `id` = o que identifica o lançamento recebido naquela origem. */
export function tecladoParecidos(origem: OrigemAviso, id: number | string, podeAtualizar = true) {
  const p = PREFIXO[origem];
  // É o mesmo (nada é lançado) | Atualizar (o existente recebe valor/data novos) | Criar novo | Cancelar.
  // 4 botões: 2 por linha (sem item sozinho); 3: uma linha só.
  const botoes = [
    { text: "✅ É o mesmo", callback_data: `${p}eo:${id}` },
    ...(podeAtualizar ? [{ text: "🔄 Atualizar", callback_data: `${p}at:${id}` }] : []),
    { text: "➕ Criar novo", callback_data: `${p}ou:${id}` },
    { text: "❌ Cancelar", callback_data: `${p}ig:${id}` },
  ];
  return { inline_keyboard: botoes.length === 4 ? [botoes.slice(0, 2), botoes.slice(2)] : [botoes] };
}

/** Texto para mensagem com parse_mode HTML: descrição do banco com "_", "*", "<"... nunca quebra o envio. */
const escHtml = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const MESES_ABREV = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
/** '2026-10-15' -> 'Out/2026' (igual ao mesAbrevAno do telegram-webhook) */
const mesAbrevAno = (iso: string) => `${MESES_ABREV[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`;

/** Forma de pagamento ligada à conta: rótulo (como no app) e tipo ("Crédito" mostra "Mês da fatura" e "Parcelas"). */
/** Categoria do lançamento do banco quando a sincronização não sugeriu nenhuma: o aviso, o ✅ Confirmar e o rascunho usam a mesma. */
export const CATEGORIA_PADRAO_PLUGGY = "Outros";

export type MetodoAviso = { rotulo: string; kind: string | null } | null;

/** Mês (competência) em que a transação do banco será gravada: no cartão de crédito, a fatura já fechada empurra a compra
 *  para a seguinte (mesma regra do rascunho — ajustarCompetenciaFechamento/competenciaComFechamento); fora do crédito, o
 *  mês da data. Usado no aviso, para mostrar o mesmo mês que o ✅ Confirmar e o ✏️ Editar gravam. */
export async function competenciaAvisoPluggy(admin: Admin, userId: string, data: string, metodo: MetodoAviso): Promise<string> {
  const dia = String(data).slice(0, 10);
  if (metodo?.kind !== "Crédito") return `${dia.slice(0, 7)}-01`;
  const { data: linhas } = await admin.from("faturas_fechadas").select("competencia, fechada, fechada_em").eq("user_id", userId).eq("metodo", metodo.rotulo);
  return competenciaComFechamento(dia, null, (linhas ?? []) as FaturaFechada[]);
}

/** Aviso de lançamento novo da Pluggy (enviar com parse_mode "HTML"), no MESMO formato do rascunho de uma compra no
 *  cartão (textoLancamento do telegram-webhook): Despesa/Valor/Data/Categoria/Descrição/Forma de pgto./Mês + "Confirma?".
 *  O cabeçalho é o mesmo do rascunho e da resposta "✅ Lançado" da Pluggy: a mensagem não muda de cara ao editar/lançar. */
export function montarAvisoPluggy(
  item: {
    id: number; tipo: string; valor: number; data: string; descricao_banco: string | null; categoria_sugerida: string | null;
    parcela_num?: number | null; parcelas_total?: number | null;
  },
  metodo: MetodoAviso, limpar: (t: string) => string,
  /** Mês em que será gravado (ver competenciaAvisoPluggy); sem ele, o mês da data. */
  competencia?: string | null,
): { texto: string; botoes: unknown[][] } {
  const data = String(item.data).slice(0, 10);
  const mes = competencia || `${data.slice(0, 7)}-01`;
  const ehCreditoSaida = item.tipo !== "entradas" && metodo?.kind === "Crédito";
  const categoria = item.categoria_sugerida || CATEGORIA_PADRAO_PLUGGY;
  const descricao = limpar(item.descricao_banco || "");
  const parcelado = Number(item.parcelas_total) > 1 && Number(item.parcela_num) >= 1;
  const texto = [
    "🏦 Lançamento do banco (Pluggy)",
    item.tipo === "entradas" ? "💰 Receita" : "💸 Despesa",
    `Valor: ${moeda(Math.abs(Number(item.valor)))}`,
    `Data: ${fmtDataLonga(data)}`,
    `Categoria: ${escHtml(categoria)}`,
    `Descrição: ${descricao ? escHtml(descricao) : "(em branco)"}`,
    `Forma de pgto.: ${metodo ? escHtml(metodo.rotulo) : "nenhuma ligada à conta — ajuste no app"}`,
    `${ehCreditoSaida ? "Mês da fatura" : "Mês"}: ${mesAbrevAno(mes)}`,
    ehCreditoSaida && categoria !== "Estorno" ? (parcelado ? `Parcela: ${item.parcela_num} de ${item.parcelas_total}` : "Parcelas: à vista") : null,
    "",
    "Confirma?",
  ].filter((l) => l !== null).join("\n");
  // Mesmos botões do rascunho, numa linha: ✅ Confirmar lança · ✏️ Editar vira rascunho (com o formulário) ·
  // ❌ Cancelar descarta a transação (e deixa ♻️ Resgatar pra voltar atrás). Sem categoria sugerida, vai como "Outros".
  const botoes = [[
    { text: "✅ Confirmar", callback_data: `confirmar:${item.id}` },
    { text: "✏️ Editar", callback_data: `pgeditar:${item.id}` },
    { text: "❌ Cancelar", callback_data: `ignorar:${item.id}` },
  ]];
  return { texto, botoes };
}
