// Lançamento do banco (Pluggy) aprende a categoria com o que você já lançou/corrigiu, de qualquer origem.
import test from "node:test";
import assert from "node:assert/strict";
import { chaveDescricaoBanco, mapaCategoriasAprendidas, categoriaAprendida } from "../supabase/functions/_shared/categorias-aprendidas.ts";

const cats = [
  { nome: "Outros", categoria_tipo: "saidas" },
  { nome: "Bebida alcoólica", categoria_tipo: "saidas" },
  { nome: "Mercado", categoria_tipo: "saidas" },
  { nome: "Salário", categoria_tipo: "entradas" },
];

test("chave ignora maiúsculas, acentos, números e pontuação", () => {
  assert.equal(chaveDescricaoBanco("MP*SEVERYNA 0123"), chaveDescricaoBanco("Mp*severyna"));
  assert.equal(chaveDescricaoBanco("Guanabara 4567"), "guanabara");
  assert.equal(chaveDescricaoBanco("ab1"), "");
});

test("correção feita num lançamento de SMS/bot vale para o banco; o mais recente ganha", () => {
  const mapa = mapaCategoriasAprendidas([
    { tipo: "saidas", categoria: "Bebida alcoólica", descricao: "Mp*severyna", dados_originais: null }, // SMS corrigido (mais novo)
    { tipo: "saidas", categoria: "Outros", descricao: "Mp*severyna", dados_originais: null },
    { tipo: "saidas", categoria: "Mercado", descricao: "Compras do mês", dados_originais: { descricao_banco: "GUANABARA 0099" } }, // do banco, descrição editada
  ]);
  assert.equal(categoriaAprendida(mapa, "MP *SEVERYNA", "saidas", cats), "Bebida alcoólica");
  assert.equal(categoriaAprendida(mapa, "GUANABARA 1234", "saidas", cats), "Mercado"); // pela descrição do banco
  assert.equal(categoriaAprendida(mapa, "compras do mes", "saidas", cats), "Mercado"); // e pela descrição gravada
  assert.equal(categoriaAprendida(mapa, "Loja nova", "saidas", cats), null);
});

test("tipo diferente ou categoria que não existe mais: não usa", () => {
  const mapa = mapaCategoriasAprendidas([
    { tipo: "entradas", categoria: "Salário", descricao: "Empresa X", dados_originais: null },
    { tipo: "saidas", categoria: "Apagada", descricao: "Padaria Pão", dados_originais: null },
  ]);
  assert.equal(categoriaAprendida(mapa, "Empresa X", "saidas", cats), null);
  assert.equal(categoriaAprendida(mapa, "Empresa X", "entradas", cats), "Salário");
  assert.equal(categoriaAprendida(mapa, "Padaria Pão", "saidas", cats), null);
});
