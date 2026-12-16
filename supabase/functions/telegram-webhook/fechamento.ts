// Pergunta diária "A fatura já fechou?" (roda junto com os lembretes das 9h, ver lembretes.ts:executarLembretes).
//
// Regras:
//  - Só cartão de crédito ativo com dia de fechamento cadastrado, e só para quem usa o Telegram (precisa dos botões).
//  - A partir do dia de fechamento do mês (dia 31 num mês de 30 dias = último dia), pergunta TODO DIA sobre a fatura
//    deste mês até a resposta ser "✅ Já fechou" ou a caixinha "Fatura fechada" ser marcada à mão no app.
//  - ✅ Já fechou: marca a caixinha (faturas_fechadas fechada = true, a partir de hoje), igual ao app.
//  - ⏳ Ainda não: desmarca o fechamento automático (fechada = false), então as compras novas seguem nesta fatura;
//    as que já tinham ido para a próxima por causa do dia de fechamento voltam (num parcelado, todas as parcelas
//    recuam um mês). Amanhã pergunta de novo.
//  - ❌ Cancelar: só fecha a mensagem; amanhã pergunta de novo.
//  - Uma pergunta por cartão por dia (a chave fica em alertas_bot).

import type { createClient } from "npm:@supabase/supabase-js@2";
import { tg, rotuloMetodo } from "./util.ts";
import { hojeBrasiliaISO, addMeses } from "./parser.ts";
import { mesAbrevAno } from "./lancamentos.ts";

type Admin = ReturnType<typeof createClient>;

export interface CartaoFechamento { id: number; nome: string; metodo_kind: string | null; banco: string | null; dia_fechamento: number | null }
export interface LinhaFechamento { metodo: string; competencia: string; fechada: boolean }
export interface PerguntaFechamento { chave: string; texto: string; reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] } }

/** Dia de fechamento efetivo da fatura `comp` ('YYYY-MM-01'): o dia cadastrado limitado ao fim do mês, em ISO. */
export function dataFechamento(comp: string, dia: number): string {
  const [a, m] = comp.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${comp.slice(0, 8)}${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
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
  const comp = `${p.hojeISO.slice(0, 7)}-01`;
  const saida: PerguntaFechamento[] = [];
  for (const c of p.cartoes) {
    if (c.metodo_kind !== "Crédito" || !c.dia_fechamento) continue;
    const dia = dataFechamento(comp, Number(c.dia_fechamento));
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
      ].join("\n"),
      reply_markup: tecladoFechamento(c.id, comp),
    });
  }
  return saida;
}

/** Envia as perguntas do dia de um usuário do Telegram. Devolve quantas foram enviadas. */
export async function executarPerguntasFechamento(admin: Admin, token: string, userId: string, chatId: number, hojeISO: string): Promise<number> {
  const comp = `${hojeISO.slice(0, 7)}-01`;
  const [{ data: cartoes }, { data: fechamentos }] = await Promise.all([
    admin.from("menu_itens").select("id, nome, metodo_kind, banco, dia_fechamento")
      .eq("user_id", userId).eq("tipo", "Método").eq("status", "Ativo").eq("metodo_kind", "Crédito").not("dia_fechamento", "is", null),
    admin.from("faturas_fechadas").select("metodo, competencia, fechada").eq("user_id", userId).eq("competencia", comp),
  ]);
  const lista = (cartoes ?? []) as CartaoFechamento[];
  if (!lista.length) return 0;
  const chaves = lista.map((c) => `fechamento:${userId}:${rotuloMetodo(c)}:${comp}:${hojeISO}`);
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
  const fechou = acao === "fatsim";

  const { error } = await admin.from("faturas_fechadas").upsert(
    { user_id: userId, metodo: rot, competencia: comp, fechada: fechou, fechada_em: `${hoje}T12:00:00-03:00`, automatico: false },
    { onConflict: "user_id,metodo,competencia" },
  );
  if (error) { await responder("Não consegui atualizar a fatura"); return; }

  let voltaram = 0;
  if (!fechou && c.dia_fechamento) voltaram = await trazerDeVolta(admin, userId, rot, proxima, dataFechamento(comp, Number(c.dia_fechamento)));

  await responder(fechou ? "Fatura fechada ✅" : "Segue aberta");
  const fim = fechou
    ? `✅ Fatura fechada: as compras novas no ${rot} vão para a fatura de ${mesAbrevAno(proxima)}.`
    : `⏳ Segue aberta: as compras novas ficam na fatura de ${mesAbrevAno(comp)}. Amanhã eu pergunto de novo.`
      + (voltaram ? `\n${voltaram === 1 ? "1 lançamento voltou" : `${voltaram} lançamentos voltaram`} para esta fatura.` : "");
  await tg(token, "editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: `${cq.message.text}\n\n${fim}` });
}

/** "Ainda não": as compras que o dia de fechamento mandou para a próxima fatura voltam para esta — mesma regra do app ao
 *  desmarcar a caixinha (js/api.js:lancamentosLevadosPeloFechamentoAPI / trazerParaFaturaAnteriorAPI). Devolve quantas. */
async function trazerDeVolta(admin: Admin, userId: string, rot: string, proxima: string, inicio: string): Promise<number> {
  const { data: movidas } = await admin.from("transacoes").select("id, grupo_id")
    .eq("user_id", userId).eq("metodo", rot).eq("competencia", proxima).lt("data", proxima).gte("data", inicio);
  const lista = (movidas ?? []) as { id: number; grupo_id: string | null }[];
  const grupos = new Set<string>();
  let n = 0;
  for (const t of lista) {
    if (t.grupo_id && grupos.has(t.grupo_id)) continue;
    if (t.grupo_id) grupos.add(t.grupo_id);
    const { data: linhas } = t.grupo_id
      ? await admin.from("transacoes").select("id, competencia").eq("user_id", userId).eq("grupo_id", t.grupo_id)
      : await admin.from("transacoes").select("id, competencia").eq("user_id", userId).eq("id", t.id);
    for (const l of ((linhas ?? []) as { id: number; competencia: string }[])) {
      await admin.from("transacoes").update({ competencia: addMeses(String(l.competencia).slice(0, 10), -1) }).eq("id", l.id).eq("user_id", userId);
    }
    n += 1;
  }
  return n;
}
