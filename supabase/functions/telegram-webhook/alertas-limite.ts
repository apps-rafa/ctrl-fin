// Alertas de limite mensal (tarefa agendada "limites", a cada 10 minutos; ver index.ts e a migration 20261218d).
//
// Regras:
//  - Vale o mês de hoje (Brasília), com o limite que vale nele (histórico menu_itens.limites) e o gasto pela DATA
//    dos lançamentos, como no app e na linha do bot (somarGastoCategoria).
//  - Dois avisos por categoria por mês: ao chegar a 80% e ao chegar a 100%. Quem pula direto para 100% recebe só
//    esse. Cada um sai uma vez só (chave em alertas_bot, ver chavesAlertaLimite).
//  - Lançado pelo bot: a resposta "✅ Lançado" já traz a linha 🟡/🔴 e marca a chave, então a tarefa não repete.
//    Lançado no app ou vindo do banco (Open Finance): a tarefa avisa em até 10 minutos.
//  - Vai pelo Telegram para quem tem o bot; para quem só ativou as notificações no aparelho, por Web Push.

import type { createClient } from "npm:@supabase/supabase-js@2";
import { tg, formatarMoedaBR } from "./util.ts";
import { hojeBrasiliaISO, addMeses } from "./parser.ts";
import { somarGastoCategoria, limiteNoMes, nivelAlertaLimite, chavesAlertaLimite, type LimiteMes } from "./lancamentos.ts";
import { enviarPush } from "../_shared/webpush.ts";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Texto do alerta. 80%: quanto já foi e quanto falta; 100%: quanto passou (ou "no limite", se bateu exato). */
export function textoAlertaLimite(categoria: string, gasto: number, limite: number, mesISO: string, nivel: 80 | 100): string {
  const mes = MESES[Number(mesISO.slice(5, 7)) - 1];
  const uso = `${formatarMoedaBR(gasto)} de ${formatarMoedaBR(limite)}`;
  if (nivel === 100) {
    const passou = gasto > limite ? `passou ${formatarMoedaBR(gasto - limite)}` : "bateu o limite";
    return `🔴 ${categoria} passou do limite de ${mes}: ${uso} (${passou}).`;
  }
  return `🟡 ${categoria} chegou a ${Math.floor(gasto / limite * 100)}% do limite de ${mes}: ${uso}. Restam ${formatarMoedaBR(limite - gasto)}.`;
}

// deno-lint-ignore no-explicit-any
type Linha = any;

/** Confere os limites de todo mundo que tem algum e avisa quem cruzou 80% ou 100%. Devolve quantos alertas saíram. */
export async function executarAlertasLimite(admin: ReturnType<typeof createClient>, token: string, agora: Date = new Date()): Promise<number> {
  const mes = hojeBrasiliaISO(agora).slice(0, 7);
  const ini = `${mes}-01`, fim = addMeses(ini, 1);
  // chaves de meses antigos não servem mais (a tarefa só olha o mês de hoje)
  await admin.from("alertas_bot").delete().like("chave", "limite:%").lt("enviado_em", new Date(agora.getTime() - 70 * 86400000).toISOString());
  const { data: cats } = await admin.from("menu_itens").select("user_id, nome, limites")
    .eq("tipo", "Categoria").eq("categoria_tipo", "saidas"); // poucas linhas: as sem limite saem no filtro abaixo
  // categorias com limite valendo neste mês, por usuário
  const porUsuario = new Map<string, { nome: string; limite: number }[]>();
  for (const c of (cats ?? []) as { user_id: string; nome: string; limites: LimiteMes[] }[]) {
    const limite = limiteNoMes(c.limites, mes);
    if (!(limite && limite > 0)) continue;
    if (!porUsuario.has(c.user_id)) porUsuario.set(c.user_id, []);
    porUsuario.get(c.user_id)!.push({ nome: c.nome, limite });
  }
  if (!porUsuario.size) return 0;
  const ids = [...porUsuario.keys()];
  const [{ data: tgs }, { data: inscritos }] = await Promise.all([
    admin.from("telegram_users").select("user_id, chat_id").in("user_id", ids),
    admin.from("push_inscricoes").select("user_id").in("user_id", ids),
  ]);
  const chatDe = new Map(((tgs ?? []) as { user_id: string; chat_id: number | null }[]).filter((u) => u.chat_id).map((u) => [u.user_id, u.chat_id!]));
  const comPush = new Set(((inscritos ?? []) as { user_id: string }[]).map((i) => i.user_id));
  let enviados = 0;
  for (const [userId, limites] of porUsuario) {
    const chat = chatDe.get(userId);
    if (!chat && !comPush.has(userId)) continue; // sem Telegram nem notificação no aparelho: a faixa do app já mostra
    const { data: linhas, error } = await admin.from("transacoes")
      .select("tipo, valor, categoria, categoria_abatida, a_confirmar, tipo_recorrencia, semanas, valor_sessao")
      .eq("user_id", userId).gte("data", ini).lt("data", fim).limit(10000);
    if (error) { console.error("alertas de limite:", error); continue; }
    const candidatos = limites.map((l) => {
      const gasto = somarGastoCategoria((linhas ?? []) as Linha[], l.nome);
      const nivel = nivelAlertaLimite(gasto, l.limite);
      return { ...l, gasto, nivel, chaves: chavesAlertaLimite(userId, ini, l.nome, nivel) };
    }).filter((c) => c.nivel > 0);
    if (!candidatos.length) continue;
    const { data: ja } = await admin.from("alertas_bot").select("chave").in("chave", candidatos.flatMap((c) => c.chaves));
    const enviadas = new Set(((ja ?? []) as { chave: string }[]).map((r) => r.chave));
    for (const c of candidatos) {
      if (enviadas.has(c.chaves[c.chaves.length - 1])) continue; // o aviso deste nível já saiu
      // reserva ANTES de mandar: duas execuções juntas não avisam duas vezes
      const { error: eRes } = await admin.from("alertas_bot").insert({ chave: c.chaves[c.chaves.length - 1] });
      if (eRes) continue;
      if (c.chaves.length > 1) await admin.from("alertas_bot").upsert({ chave: c.chaves[0] }, { onConflict: "chave", ignoreDuplicates: true });
      const texto = textoAlertaLimite(c.nome, c.gasto, c.limite, ini, c.nivel as 80 | 100);
      if (chat) await tg(token, "sendMessage", { chat_id: chat, text: texto });
      else await enviarPush(admin, userId, { titulo: c.nivel === 100 ? "🔴 Limite estourado" : "🟡 Limite perto do fim", corpo: texto.replace(/^\S+\s/, ""), url: "./", tag: `limite-${c.nome}` });
      enviados++;
    }
  }
  return enviados;
}
