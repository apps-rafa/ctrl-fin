// Resposta ÚNICA aos botões do aviso "já existe algo parecido" (ver _shared/parecidos.ts): igual para mensagem/SMS, e-mail e Pluggy.
// Cada origem só diz como carregar o que chegou e o que significa ignorar / atualizar / seguir como outro lançamento;
// os textos de resposta e a edição da mensagem são os mesmos.

import { tg } from "./util.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

export type AcaoParecido = "ig" | "eo" | "at" | "ou";

export interface FonteParecido {
  /** Carrega o lançamento recebido; false = já foi resolvido (não faz nada). */
  carregar(): Promise<boolean>;
  /** É o mesmo: descarta/concilia o que chegou. */
  ignorar(): Promise<void>;
  /** É o mesmo e os dados novos valem: atualiza o existente; false = não conseguiu. */
  atualizar(): Promise<boolean>;
  /** É outro lançamento: segue o fluxo normal (rascunho / aviso com Confirmar). */
  outro(): Promise<void>;
}

/** "smig" / "emat" / "pgou" -> "ig" | "at" | "ou". */
export const acaoDe = (callback: string): AcaoParecido => callback.slice(-2) as AcaoParecido;

/** Uma decisão por aviso: reserva a mensagem (chave única em alertas_bot) ANTES de agir. Um toque duplo ou o Telegram
 *  reenviando o update não roda a ação de novo (ex.: dois "➕ Criar novo" mandavam dois avisos/rascunhos iguais). */
async function reservarDecisao(admin: Admin, chatId: number, mensagemId: number): Promise<boolean> {
  const { error } = await admin.from("alertas_bot").insert({ chave: `decisao:${chatId}:${mensagemId}`, enviado_em: new Date().toISOString() });
  // limpeza de melhor esforço: reservas com mais de 30 dias saem (a tabela não cresce para sempre)
  try {
    await admin.from("alertas_bot").delete().like("chave", "decisao:%").lt("enviado_em", new Date(Date.now() - 30 * 86400000).toISOString());
  } catch (e) { console.error("limpar reservas de decisão:", e); }
  return !error;
}

export async function responderDecisaoParecido(
  admin: Admin, token: string, cq: { id: string; message: { message_id: number; text?: string } }, chatId: number,
  acao: AcaoParecido, fonte: FonteParecido,
): Promise<void> {
  const responder = (text: string) => tg(token, "answerCallbackQuery", { callback_query_id: cq.id, text });
  const editar = (texto: string) => tg(token, "editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: `${cq.message.text ?? ""}\n\n${texto}` });
  if (!(await fonte.carregar())) { await responder("Esse aviso já foi resolvido"); return; }
  if (!(await reservarDecisao(admin, chatId, cq.message.message_id))) { await responder("Esse aviso já foi resolvido"); return; }
  // "É o mesmo" e "Cancelar" dão no mesmo (nada é lançado); só a resposta muda
  if (acao === "ig" || acao === "eo") {
    await fonte.ignorar();
    await responder(acao === "eo" ? "Ok, é o mesmo" : "Cancelado");
    await editar(acao === "eo" ? "✅ É o mesmo — nada foi lançado" : "❌ Cancelado — nada foi lançado");
    return;
  }
  if (acao === "at") {
    const ok = await fonte.atualizar();
    await responder(ok ? "Atualizado" : "Não consegui atualizar");
    await editar(ok ? "🔄 Lançamento atualizado com o valor/data novos" : "⚠️ Não consegui atualizar — edite pelo app");
    return;
  }
  await responder("Ok, outro lançamento");
  await editar("➕ Ok, tratando como outro lançamento");
  await fonte.outro();
}
