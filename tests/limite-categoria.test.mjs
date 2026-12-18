// Limite mensal por categoria: o gasto do mês (pela data, com "Abate de") no app (js/api.js) e no bot (lancamentos.ts) dão a mesma conta.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { somarGastoCategoria, textoUsoLimite } from "../supabase/functions/telegram-webhook/lancamentos.ts";

function app() {
  const ctx = vm.createContext({ console, document: { getElementById: () => null, querySelector: () => null }, window: { supabase: { createClient: () => ({ from: () => ({}) }) } } });
  for (const f of ["config", "state", "menus-api", "api"]) {
    vm.runInContext(fs.readFileSync(new URL(`../js/${f}.js`, import.meta.url), "utf8"), ctx, { filename: `${f}.js` });
  }
  vm.runInContext('hojeISO = () => "2026-12-10";', ctx); // o Semanal lê "hoje" (js/utils.js)
  return ctx;
}

const linhas = [
  { tipo: "saidas", valor: 300, categoria: "Transporte app" },
  { tipo: "saidas", valor: 120.5, categoria: "Transporte app" },
  { tipo: "saidas", valor: 50, categoria: "Mercado" },
  { tipo: "entradas", valor: 60, categoria: "Racha", categoria_abatida: "Transporte app" },   // Racha abate
  { tipo: "entradas", valor: 1000, categoria: "Salário", categoria_abatida: null },           // receita comum não mexe
  { tipo: "saidas", valor: 999, categoria: "Transporte app", a_confirmar: true },             // a confirmar não conta
  { tipo: "saidas", valor: 0, categoria: "Transporte app", tipo_recorrencia: "Semanal", semanas: ["2026-12-01", "2026-12-08", "2026-12-15"], valor_sessao: 10 },
];

test("bot: soma a categoria, desconta o Racha e ignora o que ainda está a confirmar", () => {
  assert.equal(somarGastoCategoria(linhas, "Transporte app"), 300 + 120.5 - 60 + 30);
  assert.equal(somarGastoCategoria(linhas, "Mercado"), 50);
  assert.equal(somarGastoCategoria(linhas, "Lazer"), 0);
});

test("app: somarGastoPorCategoria dá a mesma conta do bot", () => {
  const ctx = app();
  ctx.__linhas = linhas.map((l, i) => ({ id: i + 1, data: "2026-12-10", ...l }));
  const r = JSON.parse(vm.runInContext(
    "JSON.stringify([...somarGastoPorCategoria(__linhas.map(r => ({ ...mapearTransacao(r), tipo: r.tipo })))])", ctx));
  const mapa = Object.fromEntries(r);
  assert.equal(mapa["Transporte app"], somarGastoCategoria(linhas, "Transporte app"));
  assert.equal(mapa["Mercado"], 50);
  assert.equal(mapa["Racha"], undefined, "a receita em si não vira gasto");
});

test("bot: linha do limite com nível e o quanto passou", () => {
  assert.match(textoUsoLimite("Mercado", 500, 1000, "2026-12-01"), /^🟢 Mercado em dez: R\$\s?500,00 de R\$\s?1\.000,00 \(50%\)$/);
  assert.match(textoUsoLimite("Mercado", 850, 1000, "2026-12-01"), /^🟡 .*\(85%\)$/);
  assert.match(textoUsoLimite("Mercado", 1000, 1000, "2026-12-01"), /^🔴 .*\(100%\)$/);
  assert.match(textoUsoLimite("Mercado", 1250, 1000, "2026-12-01"), /^🔴 .*\(125%\) — passou R\$\s?250,00$/);
  assert.match(textoUsoLimite("Mercado", -40, 1000, "2026-12-01"), /R\$\s?0,00 de .*\(0%\)$/, "abatimento maior que o gasto não fica negativo");
});
