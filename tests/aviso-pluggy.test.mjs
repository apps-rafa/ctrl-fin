import test from "node:test";
import assert from "node:assert/strict";
import { montarAvisoPluggy } from "../supabase/functions/_shared/parecidos.ts";

const base = { id: 1, tipo: "saidas", valor: 10, data: "2026-10-10", descricao_banco: "MERCADO_LIVRE*PAG <x> & cia", categoria_sugerida: "Compras_online" };

test("aviso da Pluggy em HTML: descrição com _ * < & não quebra o envio", () => {
  const { texto } = montarAvisoPluggy(base, { rotulo: "Crédito Nubank", kind: "Crédito" }, (t) => t);
  assert.match(texto, /Descrição: MERCADO_LIVRE\*PAG &lt;x&gt; &amp; cia/);
  assert.doesNotMatch(texto, /<x>/);
});

test("aviso da Pluggy no mesmo formato do rascunho do cartão", () => {
  const { texto, botoes } = montarAvisoPluggy(base, { rotulo: "Crédito Nubank", kind: "Crédito" }, (t) => t);
  assert.equal(texto, [
    "🏦 Lançamento do banco (Pluggy)",
    "💸 Despesa",
    "Valor: R$ 10,00",
    "Data: 10/10/2026",
    "Categoria: Compras_online",
    "Descrição: MERCADO_LIVRE*PAG &lt;x&gt; &amp; cia",
    "Forma de pgto.: Crédito Nubank",
    "Mês da fatura: Out/2026",
    "Parcelas: à vista",
    "",
    "Confirma?",
  ].join("\n"));
  assert.deepEqual(botoes[0].map((b) => b.text), ["✅ Confirmar", "✏️ Editar", "❌ Cancelar"]);
});

test("aviso da Pluggy: parcela do banco, receita e sem categoria", () => {
  const parc = montarAvisoPluggy({ ...base, parcela_num: 3, parcelas_total: 10 }, { rotulo: "Crédito Nubank", kind: "Crédito" }, (t) => t);
  assert.match(parc.texto, /Parcela: 3 de 10/);

  const rec = montarAvisoPluggy({ ...base, tipo: "entradas", categoria_sugerida: null }, { rotulo: "PIX Nubank", kind: "PIX" }, (t) => t);
  assert.match(rec.texto, /💰 Receita\nValor/);
  assert.match(rec.texto, /\nMês: Out\/2026\n/);
  assert.doesNotMatch(rec.texto, /Parcela/);
  assert.match(rec.texto, /Categoria: \(sem sugestão — escolha no ✏️ Editar\)/);
  assert.deepEqual(rec.botoes[0].map((b) => b.text), ["✏️ Editar", "❌ Cancelar"]);
});

test("aviso da Pluggy mostra o mês em que vai gravar (fatura já fechada -> seguinte)", () => {
  const { texto } = montarAvisoPluggy(base, { rotulo: "Crédito Nubank", kind: "Crédito" }, (t) => t, "2026-11-01");
  assert.match(texto, /Mês da fatura: Nov\/2026/);
});

import { idAvisoPluggyDaResposta } from "../supabase/functions/telegram-webhook/pluggy-parecido.ts";

test("resposta (reply) ao aviso da Pluggy é reconhecida pelo botão ✏️ Editar, como o rascunho do cartão", () => {
  const { botoes } = montarAvisoPluggy(base, { rotulo: "PIX", kind: "PIX" }, (t) => t);
  assert.equal(idAvisoPluggyDaResposta({ reply_markup: { inline_keyboard: botoes } }), 1);
  assert.equal(idAvisoPluggyDaResposta({ reply_markup: { inline_keyboard: [[{ text: "✅", callback_data: "nlconfirmar:9" }]] } }), null);
  assert.equal(idAvisoPluggyDaResposta(undefined), null);
});
