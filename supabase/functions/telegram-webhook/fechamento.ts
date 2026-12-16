// Pergunta diária "A fatura já fechou?" (roda junto com os lembretes das 9h, ver lembretes.ts:executarLembretes).
//
// Regras:
//  - Só cartão de crédito ativo com dia de fechamento cadastrado, e só para quem usa o Telegram (precisa dos botões).
//  - O dia de fechamento cadastrado NÃO fecha a fatura sozinho: só diz quando o bot começa a perguntar. A fatura vira
//    só com "✅ Já fechou", com a caixinha "Fatura fechada" marcada no app ou com o fechamento confirmado pela Pluggy
//    (_shared/fatura-pluggy.ts, que também corrige depois o que tiver ficado na fatura errada).
//  - A partir do dia de fechamento do mês (dia 31 num mês de 30 dias = último dia), pergunta TODO DIA sobre a fatura
//    que fecha agora até ela ficar marcada. Cartão que vence antes do dia de fechamento (fecha 28, vence 5): a fatura
//    que fecha é a do mês seguinte (o mês da fatura é o do vencimento).
//  - ✅ Já fechou: marca a caixinha (faturas_fechadas fechada = true, a partir de hoje), igual ao app, e o que já estava
//    lançado nesse cartão com data de hoje em diante passa para a próxima fatura (num parcelado, todas as parcelas).
//  - ⏳ Ainda não / ❌ Cancelar: nada muda (as compras seguem nesta fatura); amanhã pergunta de novo.
//  - Uma pergunta por cartão por dia (a chave fica em alertas_bot).

import type { createClient } from "npm:@supabase/supabase-js@2";
import { tg, rotuloMetodo } from "./util.ts";
import { hojeBrasiliaISO, addMeses } from "./parser.ts";
import { mesAbrevAno } from "./lancamentos.ts";
import { moverLancamentos, type Mudanca } from "../_shared/fatura-pluggy.ts";

type Admin = ReturnType<typeof createClient>;

export interface CartaoFechamento { id: number; nome: string; metodo_kind: string | null; banco: string | null; dia_fechamento: number | null; dia_vencimento?: number | null }
export interface LinhaFechamento { metodo: string; competencia: string; fechada: boolean }
export interface PerguntaFechamento { chave: string; texto: string; reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] } }

/** Dia de fechamento efetivo da fatura `comp` ('YYYY-MM-01'): o dia cadastrado limitado ao fim do mês, em ISO. */
export function dataFechamento(comp: string, dia: number): string {
  const [a, m] = comp.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${comp.slice(0, 8)}${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
}

/** Mês da fatura que fecha no mês de `hojeISO`: o mesmo mês; se o cartão vence antes do dia de fechamento, o seguinte. */
export function compQueFecha(hojeISO: string, c: CartaoFechamento): string {
  const comp = `${hojeISO.slice(0, 7)}-01`;
  return c.dia_vencimento && c.dia_fechamento && Number(c.dia_vencimento) < Number(c.dia_fechamento) ? addMeses(comp, 1) : comp;
}

/** Botões da pergunta: id do cartão + mês da fatura (AAAAMM) no callback, que é limitado a 64 bytes. */
export function tecladoFechamento(cartaoId: number, comp: string) {
  const ref = `${cartaoId}-${comp.slice(0, 4)}${comp.slice(5, 7)}`;
  return {
    inline_keyboard: [[
      { text: "✅ Já fechou", callback_data: `fatsim:${ref}` },
      { text: "⏳ Ainda não", callback_data: `fatnao:${ref}` },
      { text: "❌ Cancelar", callback_data: "cancelar" },
    ]],
  };
}

/** Perguntas do dia (puro, para poder testar): um cartão por mensagem. */
export function montarPerguntasFechamento(p: {
  userId: string; hojeISO: string; cartoes: CartaoFechamento[]; fechamentos: LinhaFechamento[]; jaEnviados: Set<string>;
}): PerguntaFechamento[] {
  const saida: PerguntaFechamento[] = [];
  for (const c of p.cartoes) {
    if (c.metodo_kind !== "Crédito" || !c.dia_fechamento) continue;
    const dia = dataFechamento(`${p.hojeISO.slice(0, 7)}-01`, Number(c.dia_fechamento));
    const comp = compQueFecha(p.hojeISO, c);
    if (p.hojeISO < dia) continue;
    const rot = rotuloMetodo(c);
    if (p.fechamentos.some((f) => f.metodo === rot && String(f.competencia).slice(0, 10) === comp && f.fechada === true)) continue; // já confirmada
    const chave = `fechamento:${p.userId}:${rot}:${comp}:${p.hojeISO}`;
    if (p.jaEnviados.has(chave)) continue;
    saida.push({
      chave,
      texto: [
        `💳 ${rot}: a fatura de ${mesAbrevAno(comp)} já fechou?`,
        `Fechamento cadastrado: dia ${dia.slice(8, 10).replace(/^0/, "")}.`,
        "",
        `Já fechou: as compras novas nesse cartão vão para a fatura de ${mesAbrevAno(addMeses(comp, 1))}.`,
        "Ainda não: seguem nesta fatura, e amanhã eu pergunto de novo.",
        "Se a Pluggy estiver ligada a esse cartão, ela confirma o fechamento sozinha e corrige o que precisar.",
      ].join("\n"),
      reply_markup: tecladoFechamento(c.id, comp),
    });
  }
  return saida;
}

/** Envia as perguntas do dia de um usuário do Telegram. Devolve quantas foram enviadas. */
export async function executarPerguntasFechamento(admin: Admin, token: string, userId: string, chatId: number, hojeISO: string): Promise<number> {
  const { data: cartoes } = await admin.from("menu_itens").select("id, nome, metodo_kind, banco, dia_fechamento, dia_vencimento")
    .eq("user_id", userId).eq("tipo", "Método").eq("status", "Ativo").eq("metodo_kind", "Crédito").not("dia_fechamento", "is", null);
  const lista = (cartoes ?? []) as CartaoFechamento[];
  if (!lista.length) return 0;
  const comps = [...new Set(lista.map((c) => compQueFecha(hojeISO, c)))];
  const { data: fechamentos } = await admin.from("faturas_fechadas").select("metodo, competencia, fechada").eq("user_id", userId).in("competencia", comps);
  const chaves = lista.map((c) => `fechamento:${userId}:${rotuloMetodo(c)}:${compQueFecha(hojeISO, c)}:${hojeISO}`);
  const { data: ja } = await admin.from("alertas_bot").select("chave").in("chave", chaves);
  const perguntas = montarPerguntasFechamento({
    userId, hojeISO, cartoes: lista, fechamentos: (fechamentos ?? []) as LinhaFechamento[],
    jaEnviados: new Set(((ja ?? []) as { chave: string }[]).map((x) => x.chave)),
  });
  let n = 0;
  for (const p of perguntas) {
    // marca ANTES de enviar: numa falha de rede perde-se a pergunta de hoje, mas nunca sai em dobro
    const { error } = await admin.from("alertas_bot").insert({ chave: p.chave, enviado_em: new Date().toISOString() });
    if (error) continue;
    await tg(token, "sendMessage", { chat_id: chatId, text: p.texto, reply_markup: p.reply_markup });
    n += 1;
  }
  return n;
}

/** Botões ✅ Já fechou ("fatsim:<id>-<AAAAMM>") e ⏳ Ainda não ("fatnao:<id>-<AAAAMM>") da pergunta de fechamento. */
export async function tratarRespostaFechamento(
  admin: Admin, token: string, cq: any, chatId: number, acao: string, idStr: string,
): Promise<void> {
  const responder = (text: string) => tg(token, "answerCallbackQuery", { callback_query_id: cq.id, text });
  const m = /^(\d+)-(\d{4})(\d{2})$/.exec(String(idStr));
  if (!m) { await responder("Botão inválido"); return; }
  const comp = `${m[2]}-${m[3]}-01`;
  const { data: tgUser } = await admin.from("telegram_users").select("user_id").eq("chat_id", chatId).maybeSingle();
  if (!tgUser) { await responder("Conta não vinculada"); return; }
  const userId = (tgUser as { user_id: string }).user_id;
  const { data: cartao } = await admin.from("menu_itens").select("id, nome, metodo_kind, banco, dia_fechamento")
    .eq("id", Number(m[1])).eq("user_id", userId).maybeSingle(); // nunca confia só no id vindo do botão
  if (!cartao) { await responder("Esse cartão já não existe mais"); return; }
  const c = cartao as CartaoFechamento;
  const rot = rotuloMetodo(c);
  const hoje = hojeBrasiliaISO();
  const proxima = addMeses(comp, 1);

  if (acao !== "fatsim") { // ⏳ Ainda não: nada muda — a fatura só vira com confirmação
    await responder("Segue aberta");
    await tg(token, "editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: `${cq.message.text}\n\n⏳ Segue aberta: as compras ficam na fatura de ${mesAbrevAno(comp)}. Amanhã eu pergunto de novo.` });
    return;
  }

  const { error } = await admin.from("faturas_fechadas").upsert(
    { user_id: userId, metodo: rot, competencia: comp, fechada: true, fechada_em: `${hoje}T12:00:00-03:00`, automatico: false },
    { onConflict: "user_id,metodo,competencia" },
  );
  if (error) { await responder("Não consegui atualizar a fatura"); return; }

  // O que já estava lançado nesse cartão com data de hoje em diante (ex.: ocorrência de recorrência) vai para a próxima
  const { data: depois } = await admin.from("transacoes").select("id, grupo_id, parcela_num, data, descricao, categoria")
    .eq("user_id", userId).eq("metodo", rot).eq("competencia", comp).gte("data", hoje);
  const mudancas: Mudanca[] = ((depois ?? []) as { id: number; grupo_id: string | null; parcela_num: number | null; data: string; descricao: string | null; categoria: string | null }[])
    .filter((t) => t.parcela_num == null || t.parcela_num === 1)
    .map((t) => ({ id: t.id, grupo_id: t.grupo_id, nome: t.descricao || t.categoria || "Lançamento", data: t.data, de: comp, para: proxima }));
  if (mudancas.length) await moverLancamentos(admin, userId, mudancas);

  await responder("Fatura fechada ✅");
  const fim = `✅ Fatura fechada: as compras novas no ${rot} vão para a fatura de ${mesAbrevAno(proxima)}.`
    + (mudancas.length ? `\n${mudancas.length === 1 ? "1 lançamento com data de hoje em diante foi" : `${mudancas.length} lançamentos com data de hoje em diante foram`} para ela.` : "");
  await tg(token, "editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: `${cq.message.text}\n\n${fim}` });
}
