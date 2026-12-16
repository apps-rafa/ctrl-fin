// Fechamento de fatura confirmado pela Pluggy (chamado pelo pluggy-webhook a cada sincronização de cartão).
//
// A Pluggy publica a fatura (bill) com a data REAL de fechamento logo depois que ela fecha. Com isso:
//  1. a caixinha "Fatura fechada" daquela fatura é marcada com a data real (faturas_fechadas, fechada_em = fechamento),
//     o que também encerra a pergunta diária do bot ("A fatura já fechou?");
//  2. os lançamentos do cartão que estão no mês errado são corrigidos: vale a fatura que o banco ligou à compra
//     (billId, quando o banco manda) e, sem isso, a data: antes do fechamento = esta fatura; no dia ou depois = a próxima.
//     Num parcelado, todas as parcelas andam juntas.
//  3. quem usa o Telegram recebe um aviso com o que mudou (só quando algo mudou).
//
// Mês da fatura = mês do vencimento (o mesmo do app e do pluggy-sync); sem vencimento, o do fechamento.

import type { createClient } from "npm:@supabase/supabase-js@2";
import { rotuloMetodoShared } from "./ocorrencias.ts";

type Admin = ReturnType<typeof createClient>;

export interface FaturaBanco { bill_id: string; fechamento: string | null; vencimento: string | null }
export interface TxFatura {
  id: number; grupo_id: string | null; parcela_num: number | null; data: string; competencia: string | null;
  descricao: string | null; categoria: string | null;
}
export interface Mudanca { id: number; grupo_id: string | null; nome: string; data: string; de: string; para: string }
export interface PlanoFatura { fechar: { competencia: string; fechada_em: string } | null; mudancas: Mudanca[] }

const mesDe = (iso: string) => `${iso.slice(0, 7)}-01`;

/** Soma `n` meses a uma competência 'YYYY-MM-01'. */
export function somarMeses(comp: string, n: number): string {
  const [a, m] = comp.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
}

const diffMeses = (de: string, para: string) => {
  const [a1, m1] = de.split("-").map(Number), [a2, m2] = para.split("-").map(Number);
  return (a2 * 12 + m2) - (a1 * 12 + m1);
};

/** Mês da fatura (competência): o do vencimento; sem vencimento, o do fechamento. */
export function compDaFatura(f: { vencimento: string | null; fechamento: string | null }): string | null {
  const ref = f.vencimento || f.fechamento;
  return ref ? mesDe(ref) : null;
}

/** Plano puro (sem banco, para testar): que fatura marcar como fechada e que lançamentos mudam de mês.
 *  `compPorTx`: mês da fatura que o banco ligou à compra (billId), por id do lançamento. */
export function planejarFaturaPluggy(p: { faturas: FaturaBanco[]; transacoes: TxFatura[]; compPorTx: Map<number, string>; hoje: string }): PlanoFatura {
  const fechadas = p.faturas
    .filter((f) => f.fechamento && f.fechamento <= p.hoje && compDaFatura(f))
    .sort((a, b) => String(a.fechamento).localeCompare(String(b.fechamento)));
  const ultima = fechadas[fechadas.length - 1];
  if (!ultima) return { fechar: null, mudancas: [] };
  const fech = String(ultima.fechamento).slice(0, 10);
  const comp = compDaFatura(ultima)!;
  const penultima = fechadas[fechadas.length - 2];
  // Só mexe na última fatura fechada e na aberta: compras a partir do fechamento anterior (sem ele, só as da aberta).
  const desde = penultima ? String(penultima.fechamento).slice(0, 10) : fech;

  const mudancas: Mudanca[] = [];
  for (const t of p.transacoes) {
    if (!t.competencia || (t.parcela_num != null && t.parcela_num > 1)) continue; // parcelado: decide pela 1ª parcela
    const data = String(t.data).slice(0, 10);
    if (data < desde) continue;
    const atual = String(t.competencia).slice(0, 10);
    const esperado = p.compPorTx.get(t.id) ?? (data < fech ? comp : somarMeses(comp, 1));
    if (esperado === atual || Math.abs(diffMeses(atual, esperado)) > 1) continue; // mês escolhido longe disso: não mexe
    mudancas.push({ id: t.id, grupo_id: t.grupo_id, nome: t.descricao || t.categoria || "Lançamento", data, de: atual, para: esperado });
  }
  return { fechar: { competencia: comp, fechada_em: fech }, mudancas };
}

/** Move lançamentos de fatura (num parcelado, todas as parcelas andam o mesmo tanto). */
export async function moverLancamentos(admin: Admin, userId: string, mudancas: Mudanca[]): Promise<void> {
  for (const m of mudancas) {
    const delta = diffMeses(m.de, m.para);
    const { data: linhas } = m.grupo_id
      ? await admin.from("transacoes").select("id, competencia").eq("user_id", userId).eq("grupo_id", m.grupo_id)
      : await admin.from("transacoes").select("id, competencia").eq("user_id", userId).eq("id", m.id);
    for (const l of ((linhas ?? []) as { id: number; competencia: string | null }[])) {
      if (!l.competencia) continue;
      await admin.from("transacoes").update({ competencia: somarMeses(String(l.competencia).slice(0, 10), delta) }).eq("id", l.id).eq("user_id", userId);
    }
  }
}

const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
export const mesAbrev = (comp: string) => `${MES[Number(comp.slice(5, 7)) - 1]}/${comp.slice(0, 4)}`;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Texto do aviso no bot (nulo se nada mudou). */
export function textoAvisoFatura(rot: string, plano: PlanoFatura, marcou: boolean): string | null {
  if (!plano.fechar || (!marcou && !plano.mudancas.length)) return null;
  const linhas = [`💳 ${rot}: pela Pluggy, a fatura de ${mesAbrev(plano.fechar.competencia)} fechou em ${ddmm(plano.fechar.fechada_em)}.`];
  if (marcou) linhas.push(`✅ Marquei a caixinha "Fatura fechada": compras a partir de ${ddmm(plano.fechar.fechada_em)} vão para a fatura de ${mesAbrev(somarMeses(plano.fechar.competencia, 1))}.`);
  if (plano.mudancas.length) {
    linhas.push("", `🔁 Corrigi ${plano.mudancas.length === 1 ? "1 lançamento que estava" : `${plano.mudancas.length} lançamentos que estavam`} na fatura errada:`);
    for (const m of plano.mudancas.slice(0, 15)) linhas.push(`• ${m.nome} (${ddmm(m.data)}): ${mesAbrev(m.de)} → ${mesAbrev(m.para)}`);
    if (plano.mudancas.length > 15) linhas.push(`e mais ${plano.mudancas.length - 15}.`);
  }
  return linhas.join("\n");
}

/** Aplica o fechamento confirmado pela Pluggy a um cartão: marca a caixinha, corrige os meses e avisa no Telegram.
 *  `importadas`: billId -> mês da fatura já gravado em transacoes_importadas.competencia_fatura. Nunca derruba o sync. */
export async function aplicarFaturaPluggy(
  admin: Admin, token: string | undefined, conta: { id: number; user_id: string; metodo_id: number | null }, faturas: FaturaBanco[], hoje: string,
): Promise<PlanoFatura | null> {
  try {
    if (!conta.metodo_id || !faturas.length) return null;
    const userId = conta.user_id;
    const { data: met } = await admin.from("menu_itens").select("nome, metodo_kind, banco").eq("id", conta.metodo_id).eq("user_id", userId).maybeSingle();
    if (!met || (met as { metodo_kind: string | null }).metodo_kind !== "Crédito") return null;
    const rot = rotuloMetodoShared(met as { nome: string; metodo_kind: string | null; banco: string | null });

    const fechadas = faturas.filter((f) => f.fechamento && f.fechamento <= hoje).map((f) => String(f.fechamento)).sort();
    if (!fechadas.length) return null;
    const desde = fechadas.length > 1 ? fechadas[fechadas.length - 2] : fechadas[fechadas.length - 1];
    const { data: txs } = await admin.from("transacoes").select("id, grupo_id, parcela_num, data, competencia, descricao, categoria")
      .eq("user_id", userId).eq("metodo", rot).gte("data", desde.slice(0, 10));
    const transacoes = (txs ?? []) as TxFatura[];
    const compPorTx = new Map<number, string>();
    if (transacoes.length) {
      const { data: imps } = await admin.from("transacoes_importadas").select("transacao_id, competencia_fatura, parcela_num")
        .eq("user_id", userId).eq("conta_id", conta.id).in("transacao_id", transacoes.map((t) => t.id)).not("competencia_fatura", "is", null);
      for (const i of ((imps ?? []) as { transacao_id: number; competencia_fatura: string; parcela_num: number | null }[])) {
        if (i.parcela_num == null || i.parcela_num === 1) compPorTx.set(i.transacao_id, String(i.competencia_fatura).slice(0, 10));
      }
    }
    const plano = planejarFaturaPluggy({ faturas, transacoes, compPorTx, hoje });
    if (!plano.fechar) return null;

    // 1) caixinha: marca (ou acerta a data) se ainda não está assim
    const { data: linha } = await admin.from("faturas_fechadas").select("fechada, fechada_em")
      .eq("user_id", userId).eq("metodo", rot).eq("competencia", plano.fechar.competencia).maybeSingle();
    const l = linha as { fechada: boolean; fechada_em: string } | null;
    const marcou = !l || l.fechada !== true;
    if (marcou || String(l!.fechada_em).slice(0, 10) !== plano.fechar.fechada_em) {
      await admin.from("faturas_fechadas").upsert(
        { user_id: userId, metodo: rot, competencia: plano.fechar.competencia, fechada: true, fechada_em: `${plano.fechar.fechada_em}T12:00:00-03:00`, automatico: true },
        { onConflict: "user_id,metodo,competencia" },
      );
    }
    // 2) meses errados
    if (plano.mudancas.length) await moverLancamentos(admin, userId, plano.mudancas);
    // 3) aviso
    const texto = textoAvisoFatura(rot, plano, marcou);
    if (texto && token) {
      const { data: tgUser } = await admin.from("telegram_users").select("chat_id").eq("user_id", userId).maybeSingle();
      const chatId = (tgUser as { chat_id: number } | null)?.chat_id;
      if (chatId) {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text: texto, link_preview_options: { is_disabled: true } }),
        });
      }
    }
    return plano;
  } catch (e) {
    console.error(`Fechamento da fatura pela Pluggy (conta ${conta.id}):`, e);
    return null;
  }
}
