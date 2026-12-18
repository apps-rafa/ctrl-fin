// Alertas de limite mensal (tarefa "limites"): avisa uma vez ao chegar a 80% e uma vez ao chegar a 100%, por categoria e mês.
import test from "node:test";
import assert from "node:assert/strict";
import { executarAlertasLimite, textoAlertaLimite, textoComandoLimites, responderLimites } from "../supabase/functions/telegram-webhook/alertas-limite.ts";
import { nivelAlertaLimite, chavesAlertaLimite } from "../supabase/functions/telegram-webhook/lancamentos.ts";
import { bancoFalso, capturaTelegram } from "./helpers/banco-falso.mjs";

const AGORA = new Date("2026-12-18T15:00:00Z");
const cat = (nome, valor, user_id = "u1") => ({ id: nome.length, user_id, tipo: "Categoria", categoria_tipo: "saidas", nome, limites: [{ desde: "2026-12", valor }] });
const gasto = (categoria, valor, data = "2026-12-10", user_id = "u1") => ({ user_id, tipo: "saidas", valor, categoria, categoria_abatida: null, data });

function banco(transacoes, extras = {}) {
  return bancoFalso({
    menu_itens: [cat("Mercado", 1000), cat("Casa", 2500), cat("Lazer", 300)],
    telegram_users: [{ user_id: "u1", chat_id: 77 }],
    push_inscricoes: [],
    alertas_bot: [],
    transacoes,
    ...extras,
  });
}

test("nível: abaixo de 80% nada; 80–99% aviso amarelo; a partir do limite, vermelho", () => {
  assert.equal(nivelAlertaLimite(790, 1000), 0);
  assert.equal(nivelAlertaLimite(800, 1000), 80);
  assert.equal(nivelAlertaLimite(999.99, 1000), 80);
  assert.equal(nivelAlertaLimite(1000, 1000), 100);
  assert.equal(nivelAlertaLimite(50, 0), 0);
  assert.deepEqual(chavesAlertaLimite("u1", "2026-12-01", "Mercado", 100), ["limite:u1:2026-12:80:Mercado", "limite:u1:2026-12:100:Mercado"]);
});

const sp = (t) => t.replace(/\u00a0/g, " ");

test("textos: 80% diz quanto resta; 100% diz quanto passou", () => {
  assert.equal(sp(textoAlertaLimite("Mercado", 850, 1000, "2026-12-01", 80)), "🟡 Mercado chegou a 85% do limite de dezembro: R$ 850,00 de R$ 1.000,00. Restam R$ 150,00.");
  assert.equal(sp(textoAlertaLimite("Casa", 2600, 2500, "2026-12-01", 100)), "🔴 Casa passou do limite de dezembro: R$ 2.600,00 de R$ 2.500,00 (passou R$ 100,00).");
});

test("tarefa: avisa quem cruzou, uma vez só; abaixo de 80% e outros meses não contam", async () => {
  const tg = capturaTelegram();
  const b = banco([gasto("Mercado", 850), gasto("Casa", 2600), gasto("Lazer", 100), gasto("Lazer", 900, "2026-11-30")]);
  assert.equal(await executarAlertasLimite(b, "tok", AGORA), 2);
  const textos = tg.filter((c) => c.metodo === "sendMessage").map((c) => c.corpo.text).sort();
  assert.equal(textos.length, 2);
  assert.match(textos[0], /^🔴 Casa passou do limite/);
  assert.match(textos[1], /^🟡 Mercado chegou a 85%/);
  // Casa pulou direto para 100%: o de 80% fica marcado e não sai depois
  assert.ok(b.tabelas.alertas_bot.some((r) => r.chave === "limite:u1:2026-12:80:Casa"));
  // segunda rodada: nada novo
  assert.equal(await executarAlertasLimite(b, "tok", AGORA), 0);
  // Mercado passa de 100%: sai o vermelho
  b.tabelas.transacoes.push(gasto("Mercado", 200));
  assert.equal(await executarAlertasLimite(b, "tok", AGORA), 1);
  assert.match(tg.filter((c) => c.metodo === "sendMessage").at(-1).corpo.text, /^🔴 Mercado passou do limite/);
});

test("tarefa: quem não tem Telegram nem notificação no aparelho não gera alerta (a faixa do app mostra)", async () => {
  const tg = capturaTelegram();
  const b = banco([gasto("Casa", 3000)], { telegram_users: [] });
  assert.equal(await executarAlertasLimite(b, "tok", AGORA), 0);
  assert.equal(tg.length, 0);
  assert.equal(b.tabelas.alertas_bot.length, 0);
});

test("/limites: ordem da faixa do app, ícones, quanto passou e o total", () => {
  const t = sp(textoComandoLimites([
    { nome: "Mercado", limite: 1000, gasto: 430 },
    { nome: "Casa", limite: 2500, gasto: 2600 },
    { nome: "Transporte", limite: 400, gasto: 380 },
  ], "2026-12-01"));
  assert.equal(t, [
    "🚦 Limites de dezembro",
    "",
    "🔴 Casa: R$ 2.600,00 de R$ 2.500,00 (104%) — passou R$ 100,00",
    "🟡 Transporte: R$ 380,00 de R$ 400,00 (95%)",
    "🟢 Mercado: R$ 430,00 de R$ 1.000,00 (43%)",
    "",
    "Total: R$ 3.410,00 de R$ 3.900,00 (87%)",
  ].join("\n"));
  assert.match(textoComandoLimites([], "2026-12-01"), /^Nenhuma categoria tem limite em dezembro/);
});

test("/limites: consulta o mês de hoje pela data e responde no chat", async () => {
  const tg = capturaTelegram();
  const b = banco([gasto("Mercado", 850), gasto("Mercado", 500, "2026-11-30"), { ...gasto("Casa", 0), tipo: "entradas", valor: 100, categoria: "Reembolso", categoria_abatida: "Casa" }]);
  await responderLimites(b, "tok", 77, AGORA);
  const msg = tg.find((c) => c.metodo === "sendMessage").corpo;
  assert.equal(msg.chat_id, 77);
  assert.match(sp(msg.text), /🟡 Mercado: R\$ 850,00 de R\$ 1\.000,00 \(85%\)/);
  assert.match(sp(msg.text), /🟢 Casa: R\$ 0,00 de R\$ 2\.500,00 \(0%\)/);
});
