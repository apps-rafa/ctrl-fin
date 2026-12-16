// Pergunta diária "A fatura já fechou?" do bot (supabase/functions/telegram-webhook/fechamento.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { montarPerguntasFechamento, dataFechamento, executarPerguntasFechamento, tratarRespostaFechamento } from "../supabase/functions/telegram-webhook/fechamento.ts";
import { hojeBrasiliaISO } from "../supabase/functions/telegram-webhook/parser.ts";
import { bancoFalso } from "./helpers/banco-falso.mjs";

function capturaTelegram() {
  const chamadas = [];
  globalThis.fetch = async (url, init) => {
    chamadas.push({ metodo: String(url).split("/").pop(), corpo: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ ok: true }), text: async () => "" };
  };
  return chamadas;
}

const nubank = { id: 7, nome: "Nubank", metodo_kind: "Crédito", banco: "Nubank", dia_fechamento: 20 };
const base = { userId: "u1", cartoes: [nubank], fechamentos: [], jaEnviados: new Set() };

test("antes do dia de fechamento não pergunta; no dia e depois, pergunta todo dia", () => {
  assert.equal(montarPerguntasFechamento({ ...base, hojeISO: "2026-12-19" }).length, 0);
  const [p] = montarPerguntasFechamento({ ...base, hojeISO: "2026-12-20" });
  assert.match(p.texto, /Crédito Nubank: a fatura de Dez\/2026 já fechou\?/);
  assert.match(p.texto, /fatura de Jan\/2027/);
  assert.deepEqual(p.reply_markup.inline_keyboard[0].map((b) => b.callback_data), ["fatsim:7-202612", "fatnao:7-202612", "cancelar"]);
  const p2 = montarPerguntasFechamento({ ...base, hojeISO: "2026-12-23" });
  assert.equal(p2.length, 1);
  assert.notEqual(p2[0].chave, p.chave); // uma chave por dia: pergunta de novo amanhã
});

test("para de perguntar quando a caixinha está marcada; 'Ainda não' (fechada=false) continua perguntando", () => {
  const marcada = [{ metodo: "Crédito Nubank", competencia: "2026-12-01", fechada: true }];
  assert.equal(montarPerguntasFechamento({ ...base, hojeISO: "2026-12-21", fechamentos: marcada }).length, 0);
  const aberta = [{ metodo: "Crédito Nubank", competencia: "2026-12-01", fechada: false }];
  assert.equal(montarPerguntasFechamento({ ...base, hojeISO: "2026-12-21", fechamentos: aberta }).length, 1);
});

test("sem dia de fechamento, cartão de outro tipo ou já perguntado hoje: nada", () => {
  const cartoes = [{ ...nubank, dia_fechamento: null }, { ...nubank, id: 8, metodo_kind: "PIX" }];
  assert.equal(montarPerguntasFechamento({ ...base, cartoes, hojeISO: "2026-12-25" }).length, 0);
  const [p] = montarPerguntasFechamento({ ...base, hojeISO: "2026-12-25" });
  assert.equal(montarPerguntasFechamento({ ...base, hojeISO: "2026-12-25", jaEnviados: new Set([p.chave]) }).length, 0);
});

test("fechamento dia 31 num mês de 30 dias cai no último dia", () => {
  assert.equal(dataFechamento("2026-11-01", 31), "2026-11-30");
  assert.equal(montarPerguntasFechamento({ ...base, cartoes: [{ ...nubank, dia_fechamento: 31 }], hojeISO: "2026-11-30" }).length, 1);
});

test("executarPerguntasFechamento envia uma vez por dia por cartão", async () => {
  const chamadas = capturaTelegram();
  const banco = bancoFalso({ menu_itens: [{ ...nubank, user_id: "u1", tipo: "Método", status: "Ativo" }], faturas_fechadas: [], alertas_bot: [] });
  assert.equal(await executarPerguntasFechamento(banco, "T", "u1", 99, "2026-12-20"), 1);
  assert.equal(await executarPerguntasFechamento(banco, "T", "u1", 99, "2026-12-20"), 0);
  assert.equal(chamadas.filter((c) => c.metodo === "sendMessage").length, 1);
  assert.equal(chamadas[0].corpo.chat_id, 99);
});

const cq = (data) => ({ id: "cq1", data, message: { message_id: 5, text: "💳 Crédito Nubank: a fatura de dez/26 já fechou?" } });
const dadosResp = (extra = {}) => ({
  telegram_users: [{ chat_id: 99, user_id: "u1" }],
  menu_itens: [{ ...nubank, user_id: "u1", tipo: "Método", status: "Ativo" }],
  faturas_fechadas: [], transacoes: [], ...extra,
});

test("✅ Já fechou marca a caixinha (fechada = true a partir de hoje)", async () => {
  const chamadas = capturaTelegram();
  const banco = bancoFalso(dadosResp());
  await tratarRespostaFechamento(banco, "T", cq("fatsim:7-202612"), 99, "fatsim", "7-202612");
  const [f] = banco.tabelas.faturas_fechadas;
  assert.equal(f.metodo, "Crédito Nubank");
  assert.equal(f.competencia, "2026-12-01");
  assert.equal(f.fechada, true);
  assert.equal(f.fechada_em.slice(0, 10), hojeBrasiliaISO());
  const ed = chamadas.find((c) => c.metodo === "editMessageText");
  assert.match(ed.corpo.text, /✅ Fatura fechada/);
  assert.equal(ed.corpo.reply_markup, undefined); // botões somem
});

test("⏳ Ainda não não grava nada (a fatura só vira com confirmação)", async () => {
  const chamadas = capturaTelegram();
  const banco = bancoFalso(dadosResp());
  await tratarRespostaFechamento(banco, "T", cq("fatnao:7-202612"), 99, "fatnao", "7-202612");
  assert.equal(banco.tabelas.faturas_fechadas.length, 0);
  assert.match(chamadas.find((c) => c.metodo === "editMessageText").corpo.text, /Segue aberta/);
});

test("✅ Já fechou leva para a próxima fatura o que já estava lançado com data de hoje em diante", async () => {
  capturaTelegram();
  const hoje = hojeBrasiliaISO();
  const comp = hoje.slice(0, 7) + "-01";
  const ref = `7-${hoje.slice(0, 4)}${hoje.slice(5, 7)}`;
  const banco = bancoFalso(dadosResp({
    transacoes: [
      { id: 1, user_id: "u1", metodo: "Crédito Nubank", data: hoje, competencia: comp, grupo_id: null, parcela_num: null },
      { id: 2, user_id: "u1", metodo: "Crédito Nubank", data: hoje.slice(0, 8) + "01", competencia: comp, grupo_id: null, parcela_num: null },
    ],
  }));
  await tratarRespostaFechamento(banco, "T", cq(`fatsim:${ref}`), 99, "fatsim", ref);
  const t = Object.fromEntries(banco.tabelas.transacoes.map((x) => [x.id, x.competencia]));
  assert.notEqual(t[1], comp); // foi para a próxima
  if (hoje.slice(8, 10) !== "01") assert.equal(t[2], comp); // antes de hoje: fica
});

test("cartão que vence antes do dia de fechamento: a fatura que fecha é a do mês seguinte", () => {
  const [p] = montarPerguntasFechamento({ ...base, cartoes: [{ ...nubank, dia_fechamento: 28, dia_vencimento: 5 }], hojeISO: "2026-12-28" });
  assert.match(p.texto, /fatura de Jan\/2027 já fechou/);
  assert.equal(p.reply_markup.inline_keyboard[0][0].callback_data, "fatsim:7-202701");
});

test("botão de cartão de outro usuário não mexe em nada", async () => {
  capturaTelegram();
  const banco = bancoFalso(dadosResp({ menu_itens: [{ ...nubank, user_id: "outro", tipo: "Método", status: "Ativo" }] }));
  await tratarRespostaFechamento(banco, "T", cq("fatsim:7-202612"), 99, "fatsim", "7-202612");
  assert.equal(banco.tabelas.faturas_fechadas.length, 0);
});
