import test from "node:test";
import assert from "node:assert/strict";
import { datasDaRecorrencia, ocorrenciasDoMes, ocorrenciasQueFaltam, fimDoMes, somarMesesNoDia, fimDaRecorrencia } from "../supabase/functions/_shared/ocorrencias.ts";

const base = { id: 1, user_id: "u", tipo: "saidas", valor: 100, metodo: "PIX", categoria: "Casa", descricao: "X", status: "ativa", gerado_ate: null };

test("mensal: um por mês no dia escolhido, limitado ao último dia do mês", () => {
  const r = { ...base, frequencia: "mensal", dia_semana: null, dia_mes: 31, inicio: "2026-01-31", meses: null };
  assert.deepEqual(datasDaRecorrencia(r, "2026-04-30"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
});

test("mensal: dia já passado no mês do início começa no mês seguinte", () => {
  const r = { ...base, frequencia: "mensal", dia_semana: null, dia_mes: 5, inicio: "2026-10-12", meses: null };
  assert.deepEqual(datasDaRecorrencia(r, "2026-12-31"), ["2026-11-05", "2026-12-05"]);
});

test("mensal com duração: para antes de inicio + meses", () => {
  const r = { ...base, frequencia: "mensal", dia_semana: null, dia_mes: 2, inicio: "2026-10-02", meses: 3 };
  assert.deepEqual(datasDaRecorrencia(r, "2027-12-31"), ["2026-10-02", "2026-11-02", "2026-12-02"]);
  assert.equal(fimDaRecorrencia(r), "2027-01-02");
});

test("semanal com dia fixo: a cada 7 dias a partir do primeiro dia da semana escolhido (TER)", () => {
  const r = { ...base, frequencia: "semanal", dia_semana: 2, dia_mes: null, inicio: "2026-10-02", meses: null }; // sexta
  assert.deepEqual(datasDaRecorrencia(r, "2026-10-27"), ["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27"]);
});

test("semanal variável: de 7 em 7 dias a partir do início", () => {
  const r = { ...base, frequencia: "semanal", dia_semana: null, dia_mes: null, inicio: "2026-10-02", meses: null };
  assert.deepEqual(datasDaRecorrencia(r, "2026-10-23"), ["2026-10-02", "2026-10-09", "2026-10-16", "2026-10-23"]);
});

test("semanal por 3 meses às terças = 13 ocorrências (igual ao total estimado da tela)", () => {
  const r = { ...base, frequencia: "semanal", dia_semana: 2, dia_mes: null, inicio: "2026-10-02", meses: 3 };
  assert.equal(datasDaRecorrencia(r, "2030-01-01").length, 13);
});

test("fim do mês (inclusive fevereiro e dezembro)", () => {
  assert.equal(fimDoMes("2026-11"), "2026-11-30");
  assert.equal(fimDoMes("2027-02"), "2027-02-28");
  assert.equal(fimDoMes("2026-12"), "2026-12-31");
});

test("ocorrências do mês: só as do mês escolhido, respeitando início e duração", () => {
  const r = { ...base, frequencia: "mensal", dia_semana: null, dia_mes: 2, inicio: "2026-10-02", meses: 3 };
  assert.deepEqual(ocorrenciasDoMes(r, "2026-11").map((o) => o.data), ["2026-11-02"]);
  assert.deepEqual(ocorrenciasDoMes(r, "2026-09"), []); // antes do início
  assert.deepEqual(ocorrenciasDoMes(r, "2027-01"), []); // depois da duração
});

test("ocorrências do mês: dia 31 pago no dia útil seguinte continua sendo do mês", () => {
  const r = { ...base, frequencia: "mensal", dia_semana: null, dia_mes: 31, inicio: "2026-09-01", meses: null };
  const aj = (d) => (d === "2026-10-31" ? "2026-11-03" : d);
  assert.deepEqual(ocorrenciasDoMes(r, "2026-10", aj), [{ data: "2026-11-03", nominal: "2026-10-31" }]);
  assert.equal(ocorrenciasDoMes(r, "2026-11", aj)[0].nominal, "2026-11-30");
});

test("o que falta: semanal pela data; mensal pela data ou por qualquer lançamento no mês", () => {
  const sem = [{ data: "2026-11-02", nominal: "2026-11-02" }, { data: "2026-11-09", nominal: "2026-11-09" }];
  assert.deepEqual(ocorrenciasQueFaltam("semanal", sem, ["2026-11-02"]).map((o) => o.data), ["2026-11-09"]);
  const men = [{ data: "2026-11-10", nominal: "2026-11-10" }];
  assert.deepEqual(ocorrenciasQueFaltam("mensal", men, ["2026-11-14"]), []); // data mudada à mão
  assert.deepEqual(ocorrenciasQueFaltam("mensal", men, ["2026-10-10"]).length, 1);
  const virada = [{ data: "2026-11-03", nominal: "2026-10-31" }];
  assert.deepEqual(ocorrenciasQueFaltam("mensal", virada, ["2026-11-03"]), []);
});

test("somarMesesNoDia atravessa o ano", () => assert.equal(somarMesesNoDia("2026-11-15", 3, 15), "2027-02-15"));

// ---- dia útil (mensal cai em fim de semana/feriado -> próximo dia útil) ----
import { criarEhFeriado, proximoDiaUtil, feriadosNacionaisDoAno } from "../supabase/functions/_shared/diautil.ts";
import { ocorrenciasDaRecorrencia, competenciaDaOcorrencia } from "../supabase/functions/_shared/ocorrencias.ts";

test("feriados nacionais do ano (fixos + Páscoa)", () => {
  const f = feriadosNacionaisDoAno(2026);
  assert.ok(f.includes("2026-11-02") && f.includes("2026-12-25"));
  assert.ok(f.includes("2026-04-03")); // Sexta-feira Santa 2026
  assert.ok(f.includes("2026-02-17")); // Carnaval (terça) 2026
});
test("próximo dia útil: sábado/domingo/feriado avançam", () => {
  const ehF = criarEhFeriado([]);
  assert.equal(proximoDiaUtil("2026-10-03", ehF), "2026-10-05"); // sábado -> segunda
  assert.equal(proximoDiaUtil("2026-11-02", ehF), "2026-11-03"); // Finados (segunda) -> terça
  assert.equal(proximoDiaUtil("2026-10-05", ehF), "2026-10-05"); // já é útil
});
test("feriado desativado pelo usuário não conta; feriado do usuário conta", () => {
  const ehF = criarEhFeriado([{ data: "2026-11-02", origem: "nacional", ativo: false }, { data: "2026-10-06", origem: "municipal", ativo: true }]);
  assert.equal(proximoDiaUtil("2026-11-02", ehF), "2026-11-02");
  assert.equal(proximoDiaUtil("2026-10-06", ehF), "2026-10-07");
});
test("recorrência mensal aplica o dia útil; semanal não", () => {
  const ehF = criarEhFeriado([]);
  const aj = (d) => proximoDiaUtil(d, ehF);
  const m = { frequencia: "mensal", dia_semana: null, dia_mes: 2, inicio: "2026-10-02", meses: null };
  assert.deepEqual(datasDaRecorrencia(m, "2026-12-31", aj), ["2026-10-02", "2026-11-03", "2026-12-02"]);
  assert.deepEqual(datasDaRecorrencia(m, "2026-12-31"), ["2026-10-02", "2026-11-02", "2026-12-02"]);
});

test("semanal às segundas: 4 ou 5 por mês conforme o mês", () => {
  const r = { ...base, frequencia: "semanal", dia_semana: 1, dia_mes: null, inicio: "2026-10-01", meses: null };
  assert.deepEqual(ocorrenciasDoMes(r, "2026-10").map((o) => o.data), ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"]);
  assert.equal(ocorrenciasDoMes(r, "2026-11").length, 5); // novembro/2026 tem 5 segundas
});

test("competência da ocorrência: salário de outubro pago no último dia de setembro (dia 31, mês seguinte)", () => {
  const r = { frequencia: "mensal", dia_semana: null, dia_mes: 31, inicio: "2026-09-01", meses: null };
  const ds = datasDaRecorrencia(r, "2026-11-30");
  assert.deepEqual(ds, ["2026-09-30", "2026-10-31", "2026-11-30"]); // mês sem o dia 31 usa o último dia
  assert.deepEqual(ds.map((d) => competenciaDaOcorrencia(d, null, 1)), ["2026-10-01", "2026-11-01", "2026-12-01"]);
});
test("competência: mesmo mês, anterior, virada de ano e cartão (fatura) + deslocamento", () => {
  assert.equal(competenciaDaOcorrencia("2026-10-05", null, 0), "2026-10-01");
  assert.equal(competenciaDaOcorrencia("2026-10-05", null, undefined), "2026-10-01");
  assert.equal(competenciaDaOcorrencia("2026-10-05", null, -1), "2026-09-01");
  assert.equal(competenciaDaOcorrencia("2026-12-31", null, 1), "2027-01-01");
  assert.equal(competenciaDaOcorrencia("2026-01-10", null, -1), "2025-12-01");
  assert.equal(competenciaDaOcorrencia("2026-10-20", 10, 0), "2026-10-01"); // dia de fechamento cadastrado não vira mais o mês
  assert.equal(competenciaDaOcorrencia("2026-10-20", 10, 1), "2026-11-01");
});

test("dia útil não muda a competência: salário do dia 31/10 pago em 03/11 segue sendo de outubro", () => {
  const ehF = criarEhFeriado([]);
  const aj = (d) => proximoDiaUtil(d, ehF);
  const r = { frequencia: "mensal", dia_semana: null, dia_mes: 31, inicio: "2026-10-03", meses: null };
  const os = ocorrenciasDaRecorrencia(r, "2026-11-30", aj);
  assert.deepEqual(os, [{ data: "2026-11-03", nominal: "2026-10-31" }, { data: "2026-11-30", nominal: "2026-11-30" }]);
  assert.deepEqual(os.map((o) => competenciaDaOcorrencia(o.nominal, null, 0)), ["2026-10-01", "2026-11-01"]);
  assert.deepEqual(os.map((o) => competenciaDaOcorrencia(o.nominal, null, -1)), ["2026-09-01", "2026-10-01"]);
});
