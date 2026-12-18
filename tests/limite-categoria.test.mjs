// Limite mensal por categoria: o gasto do mês (pela data, com "Abate de") no app (js/api.js) e no bot (lancamentos.ts) dão a mesma conta.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { somarGastoCategoria, textoUsoLimite, limiteNoMes as limiteNoMesBot } from "../supabase/functions/telegram-webhook/lancamentos.ts";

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
  { tipo: "saidas", valor: 450, categoria: "Mercado", fora_do_limite: true },                // gasto pontual "Não conta no limite"
  { tipo: "saidas", valor: 0, categoria: "Transporte app", tipo_recorrencia: "Semanal", semanas: ["2026-12-01", "2026-12-08", "2026-12-15"], valor_sessao: 10 },
];

test("bot: soma a categoria, desconta o Racha e ignora o que ainda está a confirmar e o que está fora do limite", () => {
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

test("histórico: aumentar em janeiro não muda dezembro; tirar o limite também fica no histórico", () => {
  const ctx = app();
  const r = JSON.parse(vm.runInContext(`(() => {
    let h = definirLimiteDesde([], "2026-12", 1000);
    h = definirLimiteDesde(h, "2027-01", 1500);
    const dez = limiteNoMes(h, "2026-12"), jan = limiteNoMes(h, "2027-01"), mar = limiteNoMes(h, "2027-03"), nov = limiteNoMes(h, "2026-11");
    const semMudanca = definirLimiteDesde(h, "2027-02", 1500).length;      // mesmo valor que já valia: não cria entrada
    const h2 = definirLimiteDesde(h, "2027-04", null);                     // sem limite de abril em diante
    const h3 = definirLimiteDesde(h2, "2027-01", 1200);                    // mexer em janeiro mantém a mudança de abril
    return JSON.stringify({ dez, jan, mar, nov, semMudanca, n: h.length, abr: limiteNoMes(h2, "2027-04"), mar2: limiteNoMes(h2, "2027-03"),
      jan3: limiteNoMes(h3, "2027-01"), abr3: limiteNoMes(h3, "2027-04"), dez3: limiteNoMes(h3, "2026-12"), h3 });
  })()`, ctx));
  assert.deepEqual([r.dez, r.jan, r.mar, r.nov], [1000, 1500, 1500, null]);
  assert.equal(r.semMudanca, r.n);
  assert.deepEqual([r.abr, r.mar2], [null, 1500]);
  assert.deepEqual([r.jan3, r.abr3, r.dez3], [1200, null, 1000]);
  // o bot lê o mesmo histórico do mesmo jeito
  for (const mes of ["2026-11", "2026-12", "2027-01", "2027-03", "2027-04", "2027-06"]) {
    assert.equal(limiteNoMesBot(r.h3, mes), JSON.parse(vm.runInContext(`JSON.stringify(limiteNoMes(${JSON.stringify(r.h3)}, "${mes}"))`, ctx)), mes);
  }
});

test("faixa do dashboard: passou primeiro, depois maior %, empate pelo gasto; sem limite e Estorno ficam de fora", () => {
  const ctx = app();
  const r = JSON.parse(vm.runInContext(`JSON.stringify(pilulasLimites({
    Mercado: [{ desde: "2026-12", valor: 1000 }],        // 50%
    Casa: [{ desde: "2026-12", valor: 2500 }],           // 104% (passou)
    Lazer: [{ desde: "2026-12", valor: 200 }],           // 50%, gastou menos que Mercado
    Saude: [{ desde: "2026-12", valor: 500 }],           // 90%
    Antigo: [{ desde: "2026-12", valor: null }],         // sem limite neste mês
    Futuro: [{ desde: "2027-01", valor: 300 }],          // só vale a partir de janeiro
    Estorno: [{ desde: "2026-12", valor: 100 }]
  }, new Map([["Mercado", 500], ["Casa", 2600], ["Lazer", 100], ["Saude", 450], ["Antigo", 900], ["Estorno", 50]]), "2026-12"))`, ctx));
  assert.deepEqual(r.map(p => p.nome), ["Casa", "Saude", "Mercado", "Lazer"]);
  assert.deepEqual(r.map(p => p.nivel), ["passou", "alerta", "ok", "ok"]);
  assert.equal(r[0].pct, 104);
});

test("sugestão de limite: mediana dos meses (o mês fora do padrão não puxa), arredonda para cima de 10 em 10", () => {
  const ctx = app();
  const s = (l) => JSON.parse(vm.runInContext(`JSON.stringify(sugestaoLimite(${JSON.stringify(l)}))`, ctx));
  // remédio comprado 1x por ano (2400) não muda a sugestão
  assert.deepEqual(s([180, 210, 2400, 195, 205, 190]), { valor: 200, base: 200, meses: 6 });
  // par: média dos dois do meio, para cima de 10 em 10
  assert.deepEqual(s([500, 520]), { valor: 510, base: 510, meses: 2 });
  assert.equal(s([300, 301]).valor, 310);
  // meses sem gasto contam como 0; mediana 0 = sem sugestão
  assert.equal(s([0, 0, 0, 500]), null);
  // meses antes do primeiro gasto ficam de fora (categoria nova); zeros depois dele contam
  assert.deepEqual(s([0, 0, 0, 50, 365, 300]), { valor: 300, base: 300, meses: 3 });
  assert.equal(s([0, 400, 420]).valor, 410);
  assert.equal(s([400, 0, 0, 420, 0]), null);
  assert.equal(s([0, 0, 0, 0, 0, 900]), null);
  // pouco histórico: sem sugestão
  assert.equal(s([800]), null);
  assert.equal(s([]), null);
  // abatimento maior que o gasto (negativo) conta como 0
  assert.equal(s([100, -50, 120]).valor, 100);
});

test("propor limites para sobrar um valor: corte proporcional, nunca abaixo do já gasto, aviso de corte difícil", () => {
  const ctx = app();
  const p = (itens, disp) => JSON.parse(vm.runInContext(
    `(() => { const r = proporLimites(${JSON.stringify(itens)}, ${disp}); if (r.limites) r.limites = Object.fromEntries(r.limites); return JSON.stringify(r); })()`, ctx));
  // cabe sem cortar: os limites são as sugestões, e sobra o resto
  let r = p([{ id: 1, base: 1000, gasto: 0 }, { id: 2, base: 500, gasto: 0 }], 2000);
  assert.deepEqual(r.limites, { 1: 1000, 2: 500 }); assert.equal(r.corte, 0); assert.equal(r.sobra, 500);
  // cabe sem cortar, mas uma categoria já gastou mais que a sugestão: o limite fica no gasto (de 10 em 10) e a sobra desconta isso
  r = p([{ id: 1, base: 1000, gasto: 0 }, { id: 2, base: 500, gasto: 712.4 }], 2000);
  assert.deepEqual(r.limites, { 1: 1000, 2: 720 }); assert.equal(r.corte, 0); assert.equal(r.sobra, 280);
  // corte de 10%, proporcional
  r = p([{ id: 1, base: 1000, gasto: 0 }, { id: 2, base: 500, gasto: 0 }], 1350);
  assert.deepEqual(r.limites, { 1: 900, 2: 450 }); assert.deepEqual(r.avisos, []);
  // categoria que já gastou acima da parte dela fica no que gastou (de 10 em 10); o corte vai para as outras
  r = p([{ id: 1, base: 1000, gasto: 0 }, { id: 2, base: 500, gasto: 495 }], 1300);
  assert.deepEqual(r.limites, { 1: 800, 2: 500 });
  assert.equal(r.avisos.length, 0);
  // corte de 40%: avisa
  r = p([{ id: 1, base: 1000, gasto: 0 }, { id: 2, base: 1000, gasto: 0 }], 1200);
  assert.deepEqual(r.limites, { 1: 600, 2: 600 });
  assert.deepEqual(r.avisos.map(a => [a.id, Math.round(a.corte * 100)]), [[1, 40], [2, 40]]);
  // nem o já gasto cabe; receita não cobre o pedido
  assert.deepEqual(p([{ id: 1, base: 1000, gasto: 900 }], 800), { ok: false, motivo: 'gasto', minimo: 900 });
  assert.deepEqual(p([{ id: 1, base: 1000, gasto: 0 }], 0), { ok: false, motivo: 'receita' });
  // soma nunca passa do disponível
  r = p([{ id: 1, base: 333, gasto: 0 }, { id: 2, base: 667, gasto: 0 }, { id: 3, base: 129, gasto: 0 }], 777);
  assert.ok(Object.values(r.limites).reduce((s, v) => s + v, 0) <= 777);
});

test("propor limites: a sobra do arredondamento volta para as categorias pequenas", () => {
  const ctx = app();
  const r = JSON.parse(vm.runInContext(`(() => { const r = proporLimites([{id:1,base:1000,gasto:0},{id:2,base:30,gasto:0},{id:3,base:60,gasto:0}], 670); r.limites = Object.fromEntries(r.limites); return JSON.stringify(r); })()`, ctx));
  // 670/1090 = 0,615: 615 · 18 · 37 → 610 · 20 · 40 (soma 670, sem passar)
  assert.deepEqual(r.limites, { 1: 610, 2: 20, 3: 40 });
});

test("distribuir folga: sobe os limites de 10 em 10, proporcional ao peso, até sobrar o pedido", () => {
  const ctx = app();
  const d = (itens, folga) => JSON.parse(vm.runInContext(`JSON.stringify(Object.fromEntries(distribuirFolga(${JSON.stringify(itens)}, ${folga})))`, ctx));
  // 300 de folga, pesos 1000 e 500: +200 e +100
  assert.deepEqual(d([{ id: 1, limite: 1000, gasto: 0, peso: 1000 }, { id: 2, limite: 500, gasto: 0, peso: 500 }], 300), { 1: 1200, 2: 600 });
  // quem já passou do limite parte do gasto (de 10 em 10); o arredondamento sai da folga; sem limite não entra
  assert.deepEqual(d([{ id: 1, limite: 1000, gasto: 0, peso: 1000 }, { id: 2, limite: 500, gasto: 712.4, peso: 500 }, { id: 3, limite: 0, gasto: 50, peso: 0 }], 307.6),
    { 1: 1200, 2: 820 });
  // a soma do que subiu nunca passa da folga
  const r = d([{ id: 1, limite: 333, gasto: 0, peso: 333 }, { id: 2, limite: 667, gasto: 0, peso: 667 }, { id: 3, limite: 129, gasto: 0, peso: 129 }], 777);
  assert.ok(r[1] - 333 + r[2] - 667 + r[3] - 129 <= 777);
  // folga menor que 10: nada muda
  assert.deepEqual(d([{ id: 1, limite: 1000, gasto: 0, peso: 1000 }], 9.99), {});
});

test('distribuir folga em etapas: alvos do histórico (2º maior e maior) e subida até eles sem passar da folga', () => {
  const ctx = app();
  const run = c => JSON.parse(vm.runInContext(c, ctx));
  // meses antes do 1º gasto saem; 2º maior e maior, de 10 em 10 para cima
  assert.deepEqual(run('JSON.stringify(alvosDoHistorico([0, 300, 512.3, 280, 401]))'), { seguranca: 410, maximo: 520 });
  assert.equal(run('JSON.stringify(alvosDoHistorico([0, 0, 300]))'), null);
  const sobe = (itens, folga) => run('JSON.stringify(Object.fromEntries(subirAteAlvos(' + JSON.stringify(itens) + ', ' + folga + ')))');
  // folga sobra: todos chegam ao alvo; quem já está acima do alvo ou sem limite não muda
  assert.deepEqual(sobe([{ id: 1, limite: 1000, gasto: 0, alvo: 1200 }, { id: 2, limite: 500, gasto: 0, alvo: 400 }, { id: 3, limite: 0, gasto: 0, alvo: 900 }], 1000), { 1: 1200 });
  // folga curta: reparte proporcional ao que falta (200 e 100 → 100 de folga: +70 e +30)
  assert.deepEqual(sobe([{ id: 1, limite: 1000, gasto: 0, alvo: 1200 }, { id: 2, limite: 500, gasto: 0, alvo: 600 }], 100), { 1: 1070, 2: 530 });
  // parte do já gasto (de 10 em 10) e o arredondamento sai da folga
  assert.deepEqual(sobe([{ id: 1, limite: 500, gasto: 712.4, alvo: 800 }], 1000), { 1: 800 });
  // sem folga: nada
  assert.deepEqual(sobe([{ id: 1, limite: 1000, gasto: 0, alvo: 1200 }], 5), {});
});
