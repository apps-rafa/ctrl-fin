// "Abate de" pelo bot: num Racha/Reembolso/Estorno, a despesa citada no texto (nome ou palavra-chave) vira a
// categoria abatida do rascunho, aparece na mensagem, vai para o ✏️ Editar e é gravada em categoria_abatida.
import test from "node:test";
import assert from "node:assert/strict";
import { sugerirCategoriaAbatida, aplicarRespostaAoRascunho, categoriaPodeAbater } from "../supabase/functions/telegram-webhook/parser.ts";
import { confirmarRascunhoNoBanco, textoLancamento, urlMiniApp } from "../supabase/functions/telegram-webhook/lancamentos.ts";
import { bancoFalso } from "./helpers/banco-falso.mjs";
import { comPalavras } from "./helpers/palavras-padrao.mjs";

const D = (n) => comPalavras(n, "saidas");
const R = (n) => comPalavras(n, "entradas");
const cats = [D("Transporte app"), D("Transporte"), D("Mercado"), D("Saúde"), D("Estorno"), D("Outros"), R("Racha"), R("Reembolso"), R("Salário")];
const base = { valor: 18, data: "2026-12-19", descricao: "Uber", metodo: "PIX", metodoKind: "PIX", diaFechamento: null, parcelas: null, competencia: null };

test("só Racha, Reembolso (receita) e Estorno (despesa) abatem", () => {
  assert.ok(categoriaPodeAbater("entradas", "Racha"));
  assert.ok(categoriaPodeAbater("entradas", "reembolso"));
  assert.ok(categoriaPodeAbater("saidas", "Estorno"));
  assert.ok(!categoriaPodeAbater("entradas", "Salário"));
  assert.ok(!categoriaPodeAbater("saidas", "Mercado"));
});

test("'recebi 18 racha uber no pix' -> Abate de: Transporte app (palavra-chave)", () => {
  assert.deepEqual(sugerirCategoriaAbatida("recebi 18 racha uber no pix", "entradas", "Racha", cats), { nome: "Transporte app", palavras: [] });
});

test("pelo nome vale a categoria mais específica ('transporte app', não 'Transporte')", () => {
  assert.equal(sugerirCategoriaAbatida("recebi 30 racha transporte app", "entradas", "Racha", cats).nome, "Transporte app");
});

test("estorno e reembolso também; sem despesa no texto ou em outra categoria, nada", () => {
  assert.equal(sugerirCategoriaAbatida("estorno 50 uber", "saidas", "Estorno", cats).nome, "Transporte app");
  assert.equal(sugerirCategoriaAbatida("370 reembolso saúde", "entradas", "Reembolso", cats).nome, "Saúde");
  assert.equal(sugerirCategoriaAbatida("recebi 18 racha", "entradas", "Racha", cats), null);
  assert.equal(sugerirCategoriaAbatida("recebi 18 salário uber", "entradas", "Salário", cats), null);
});

test("resposta ao rascunho: 'mercado' troca o Abate de; mudar para Salário o limpa", () => {
  const r = { ...base, tipo: "entradas", categoria: "Racha", categoriaAbatida: "Transporte app" };
  const n1 = aplicarRespostaAoRascunho(r, "mercado", cats, []);
  assert.equal(n1.categoria, "Racha");
  assert.equal(n1.categoriaAbatida, "Mercado");
  const n2 = aplicarRespostaAoRascunho(r, "salário", cats, []);
  assert.equal(n2.categoria, "Salário");
  assert.equal(n2.categoriaAbatida, null);
});

test("mensagem mostra 'Abate de' e 'Não conta no limite'; o ✏️ Editar recebe os dois", () => {
  const r = { ...base, tipo: "entradas", categoria: "Racha", categoriaAbatida: "Transporte app" };
  assert.match(textoLancamento(r), /Categoria: Racha\nAbate de: Transporte app/);
  const d = { ...base, tipo: "saidas", categoria: "Mercado", foraDoLimite: true };
  assert.match(textoLancamento(d), /Não conta no limite/);
  const listas = { catsR: ["Racha"], catsD: ["Transporte app"], catsInfo: [], metodos: [] };
  const q = new URL(urlMiniApp(1, { ...r, foraDoLimite: true }, listas)).searchParams;
  assert.equal(q.get("ab"), "Transporte app");
  assert.equal(q.get("fl"), "1");
});

test("gravação: categoria_abatida e fora_do_limite vão para transacoes (só onde valem)", async () => {
  const banco = bancoFalso({});
  await confirmarRascunhoNoBanco(banco, "u1", { ...base, tipo: "entradas", categoria: "Racha", categoriaAbatida: "Transporte app", foraDoLimite: true });
  await confirmarRascunhoNoBanco(banco, "u1", { ...base, tipo: "saidas", categoria: "Mercado", categoriaAbatida: "Saúde", foraDoLimite: true });
  const [racha, mercado] = banco.tabelas.transacoes;
  assert.equal(racha.categoria_abatida, "Transporte app");
  assert.equal(racha.fora_do_limite, false, "receita não tem 'Não conta no limite'");
  assert.equal(mercado.categoria_abatida, null, "Mercado não abate nada");
  assert.equal(mercado.fora_do_limite, true);
});
