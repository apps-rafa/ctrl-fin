// Fechamento de fatura confirmado pela Pluggy (supabase/functions/_shared/fatura-pluggy.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { planejarFaturaPluggy, aplicarFaturaPluggy, compDaFatura, textoAvisoFatura } from "../supabase/functions/_shared/fatura-pluggy.ts";
import { bancoFalso } from "./helpers/banco-falso.mjs";

const faturas = [
  { bill_id: "b10", fechamento: "2026-10-13", vencimento: "2026-10-28" },
  { bill_id: "b11", fechamento: "2026-11-13", vencimento: "2026-11-28" },
  { bill_id: "b12", fechamento: "2026-12-15", vencimento: "2026-12-28" },
];
const tx = (o) => ({ id: 1, grupo_id: null, parcela_num: null, data: "2026-12-10", competencia: "2026-12-01", descricao: "Uber", categoria: "Transporte", ...o });

test("mês da fatura: vencimento; sem ele, fechamento", () => {
  assert.equal(compDaFatura({ vencimento: "2026-12-28", fechamento: "2026-12-15" }), "2026-12-01");
  assert.equal(compDaFatura({ vencimento: null, fechamento: "2026-12-15" }), "2026-12-01");
});

test("marca a última fatura fechada com a data real e corrige pela data", () => {
  const plano = planejarFaturaPluggy({
    faturas, hoje: "2026-12-16", compPorTx: new Map(),
    transacoes: [
      tx({ id: 1, data: "2026-12-14", competencia: "2027-01-01" }), // antes do fechamento real, estava na próxima: volta
      tx({ id: 2, data: "2026-12-15", competencia: "2026-12-01" }), // no dia do fechamento: vai para a próxima
      tx({ id: 3, data: "2026-12-10", competencia: "2026-12-01" }), // certo
      tx({ id: 4, data: "2026-11-10", competencia: "2027-01-01" }), // antes do fechamento anterior: não mexe
      tx({ id: 5, data: "2026-12-16", competencia: "2026-04-01" }), // mês escolhido longe: não mexe
      tx({ id: 6, data: "2026-12-14", competencia: "2027-01-01", parcela_num: 2, grupo_id: "g" }), // só a 1ª parcela decide
    ],
  });
  assert.deepEqual(plano.fechar, { competencia: "2026-12-01", fechada_em: "2026-12-15" });
  assert.deepEqual(plano.mudancas.map((m) => [m.id, m.de, m.para]), [[1, "2027-01-01", "2026-12-01"], [2, "2026-12-01", "2027-01-01"]]);
});

test("a fatura que o banco ligou à compra (billId) vale mais que a data", () => {
  const plano = planejarFaturaPluggy({
    faturas, hoje: "2026-12-16", compPorTx: new Map([[2, "2026-12-01"]]),
    transacoes: [tx({ id: 2, data: "2026-12-15", competencia: "2026-12-01" })],
  });
  assert.equal(plano.mudancas.length, 0); // compra no dia do fechamento que o banco pôs nesta fatura: fica
});

test("fatura com fechamento no futuro não conta", () => {
  const plano = planejarFaturaPluggy({ faturas: [{ bill_id: "x", fechamento: "2026-12-20", vencimento: "2026-12-28" }], hoje: "2026-12-16", compPorTx: new Map(), transacoes: [] });
  assert.equal(plano.fechar, null);
});

test("aplicar: marca a caixinha, move o parcelado inteiro e avisa no Telegram; na 2ª vez não faz nada", async () => {
  const enviadas = [];
  globalThis.fetch = async (_url, init) => { enviadas.push(JSON.parse(init.body)); return { ok: true, json: async () => ({}) }; };
  const banco = bancoFalso({
    menu_itens: [{ id: 7, user_id: "u1", nome: "Nubank", metodo_kind: "Crédito", banco: "Nubank" }],
    telegram_users: [{ chat_id: 99, user_id: "u1" }],
    faturas_fechadas: [],
    transacoes_importadas: [],
    transacoes: [
      { id: 1, user_id: "u1", metodo: "Crédito Nubank", grupo_id: "g", parcela_num: 1, data: "2026-12-14", competencia: "2027-01-01", descricao: "TV", categoria: null },
      { id: 2, user_id: "u1", metodo: "Crédito Nubank", grupo_id: "g", parcela_num: 2, data: "2027-01-14", competencia: "2027-02-01", descricao: "TV", categoria: null },
    ],
  });
  const conta = { id: 1, user_id: "u1", metodo_id: 7 };
  await aplicarFaturaPluggy(banco, "T", conta, faturas, "2026-12-16");
  const [f] = banco.tabelas.faturas_fechadas;
  assert.equal(f.fechada, true);
  assert.equal(f.competencia, "2026-12-01");
  assert.equal(f.fechada_em.slice(0, 10), "2026-12-15");
  assert.deepEqual(banco.tabelas.transacoes.map((t) => t.competencia), ["2026-12-01", "2027-01-01"]);
  assert.equal(enviadas.length, 1);
  assert.match(enviadas[0].text, /fechou em 15\/12/);
  assert.match(enviadas[0].text, /TV \(14\/12\): Jan\/2027 → Dez\/2026/);
  await aplicarFaturaPluggy(banco, "T", conta, faturas, "2026-12-17");
  assert.equal(enviadas.length, 1); // nada mudou: não avisa de novo
});

test("sem nada para mudar e caixinha já marcada: sem aviso", () => {
  assert.equal(textoAvisoFatura("Crédito Nubank", { fechar: { competencia: "2026-12-01", fechada_em: "2026-12-15" }, mudancas: [] }, false), null);
});
