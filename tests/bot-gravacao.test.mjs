// Gravação pelo bot contra um banco em memória que aplica os filtros de verdade (tests/helpers/banco-falso.mjs):
// toque duplo no ✅ Confirmar, falha ao gravar, data definida numa ocorrência "?/mês", "Atualizar" do e-mail sem
// nada para atualizar e o valor de referência das recorrências.
import test from "node:test";
import assert from "node:assert/strict";
import { bancoFalso, capturaTelegram } from "./helpers/banco-falso.mjs";
import { tratarRascunhoConfirmarOuCancelar } from "../supabase/functions/telegram-webhook/callbacks.ts";
import { confirmarRascunhoNoBanco } from "../supabase/functions/telegram-webhook/lancamentos.ts";
import { tratarDecisaoEmail } from "../supabase/functions/telegram-webhook/email.ts";
import { gerarOcorrenciasDoMes, manutencaoOcorrencias } from "../supabase/functions/_shared/ocorrencias.ts";

const rascunho = (o = {}) => ({
  id: 1, chat_id: 10, user_id: "u1", status: "pendente",
  dados: { tipo: "saidas", valor: 50, data: "2026-10-05", categoria: "Casa", descricao: "Luz", metodo: "PIX", metodoKind: "PIX", diaFechamento: null, parcelas: null, competencia: null },
  ...o,
});
const confirmar = (banco) => tratarRascunhoConfirmarOuCancelar({
  supabaseAdmin: banco, token: "T", cq: { id: "cb", message: { message_id: 7, text: "💸 Despesa" } }, chatId: 10, idStr: "1", acao: "nlconfirmar",
});
const respostas = (tg) => tg.filter((c) => c.metodo === "answerCallbackQuery").map((c) => c.corpo.text);

test("rascunho: dois toques no Confirmar ao mesmo tempo gravam UM lançamento", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [rascunho()] });
  await Promise.all([confirmar(banco), confirmar(banco)]);
  assert.equal(banco.tabelas.transacoes.length, 1);
  assert.equal(banco.tabelas.telegram_rascunhos.length, 0, "o rascunho lançado some");
  assert.deepEqual(respostas(tg).sort(), ["Esse rascunho já foi lançado", "Lançado ✅"]);
});

test("rascunho: parcelado em 10x com toque duplo grava 10 parcelas, não 20", async () => {
  capturaTelegram();
  const r = rascunho();
  r.dados = { ...r.dados, valor: 1000, metodo: "Crédito Nubank", metodoKind: "Crédito", diaFechamento: 13, parcelas: 10 };
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [r] });
  await Promise.all([confirmar(banco), confirmar(banco)]);
  assert.equal(banco.tabelas.transacoes.length, 10);
  assert.equal(banco.tabelas.transacoes.reduce((s, t) => s + t.valor, 0), 1000);
});

test("rascunho: se gravar falhar, ele volta a pendente (dá para tentar de novo)", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [rascunho()] },
    { falhar: { transacoes: ["insert"] } });
  await confirmar(banco);
  assert.equal(banco.tabelas.transacoes.length, 0);
  assert.equal(banco.tabelas.telegram_rascunhos[0].status, "pendente");
  assert.deepEqual(respostas(tg), ["Erro ao confirmar"]);
});

test("rascunho de outro chat não é confirmado", async () => {
  capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [rascunho({ chat_id: 99, user_id: "u2" })] });
  await confirmar(banco);
  assert.equal((banco.tabelas.transacoes ?? []).length, 0);
});

test("ocorrência '?/mês' confirmada pelo bot com data escolhida deixa de ser sem data; sem escolher, segue '?'", async () => {
  const oc = { id: 5, user_id: "u1", a_confirmar: true, data_indefinida: true, data: "2026-10-31", valor: 90, tipo: "saidas" };
  const d = { tipo: "saidas", valor: 90, data: "2026-10-15", categoria: "Casa", descricao: "Gás", metodo: "PIX", metodoKind: "PIX", diaFechamento: null, parcelas: null, competencia: "2026-10-01", ocorrenciaId: 5 };
  let banco = bancoFalso({ transacoes: [{ ...oc }] });
  assert.equal((await confirmarRascunhoNoBanco(banco, "u1", { ...d, dataIndefinida: false })).erro, null);
  assert.deepEqual([banco.tabelas.transacoes[0].data, banco.tabelas.transacoes[0].data_indefinida, banco.tabelas.transacoes[0].a_confirmar], ["2026-10-15", false, false]);
  banco = bancoFalso({ transacoes: [{ ...oc }] });
  await confirmarRascunhoNoBanco(banco, "u1", { ...d, data: "2026-10-31", dataIndefinida: true });
  assert.equal(banco.tabelas.transacoes[0].data_indefinida, true);
});

test("ocorrência já confirmada no app não é sobrescrita pelo bot", async () => {
  const banco = bancoFalso({ transacoes: [{ id: 5, user_id: "u1", a_confirmar: false, valor: 90 }] });
  const { erro } = await confirmarRascunhoNoBanco(banco, "u1", { tipo: "saidas", valor: 999, data: "2026-10-15", categoria: "Casa", descricao: "", metodo: "PIX", metodoKind: "PIX", diaFechamento: null, parcelas: null, competencia: null, ocorrenciaId: 5 });
  assert.match(String(erro?.message), /já foi confirmada/);
  assert.equal(banco.tabelas.transacoes[0].valor, 90);
});

test("e-mail: 'Atualizar' sem valor nem vencimento responde que não conseguiu e não marca como atualizado", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({
    telegram_users: [{ chat_id: 10, user_id: "u1" }],
    emails_processados: [{ seq: 3, user_id: "u1", status: "aguardando", recorrencia_id: 1, pendente: { valor: null, vencimento: null, similares: [8] } }],
    transacoes: [{ id: 8, user_id: "u1", valor: 120, data: "2026-10-10" }],
  });
  await tratarDecisaoEmail(banco, "T", { id: "cb", message: { message_id: 7, text: "📧 Luz" } }, 10, "emat", 3);
  assert.deepEqual(respostas(tg), ["Não consegui atualizar"]);
  assert.equal(banco.tabelas.emails_processados[0].status, "aguardando");
  assert.equal(banco.tabelas.transacoes[0].valor, 120);
});

test("e-mail: 'Atualizar' com valor novo muda o lançamento parecido e marca como atualizado", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({
    telegram_users: [{ chat_id: 10, user_id: "u1" }],
    emails_processados: [{ seq: 3, user_id: "u1", status: "aguardando", recorrencia_id: 1, pendente: { valor: 135.5, vencimento: null, similares: [8] } }],
    transacoes: [{ id: 8, user_id: "u1", valor: 120, data: "2026-10-10" }],
  });
  await tratarDecisaoEmail(banco, "T", { id: "cb", message: { message_id: 7, text: "📧 Luz" } }, 10, "emat", 3);
  assert.deepEqual(respostas(tg), ["Atualizado"]);
  assert.equal(banco.tabelas.transacoes[0].valor, 135.5);
  assert.equal(banco.tabelas.emails_processados[0].status, "atualizado");
});

test("recorrência: o último valor confirmado vira a referência do mês seguinte, mesmo depois de solto", async () => {
  const banco = bancoFalso({
    recorrencias: [{ id: 1, user_id: "u1", tipo: "saidas", frequencia: "mensal", dia_semana: null, dia_mes: 10, valor: 100, meses: null,
      metodo: "PIX", categoria: "Casa", descricao: "Luz", inicio: "2026-09-10", status: "ativa", gerado_ate: null, competencia_offset: 0 }],
  });
  await gerarOcorrenciasDoMes(banco, "u1", "2026-09", "2026-09-05");
  const set = banco.tabelas.transacoes.find((t) => t.data === "2026-09-10");
  assert.ok(set, "ocorrência de setembro gerada");
  assert.equal(set.a_confirmar, true);
  Object.assign(set, { a_confirmar: false, valor: 150 }); // usuário confirma setembro com 150
  await manutencaoOcorrencias(banco, "2026-09-20"); // setembro já passou: é solto da recorrência
  assert.equal(set.recorrencia_id, null);
  assert.equal(set.recorrencia_origem_id, 1, "a origem nunca é apagada");
  assert.equal(banco.tabelas.recorrencias[0].valor_referencia, 150);
  await gerarOcorrenciasDoMes(banco, "u1", "2026-11", "2026-10-01");
  const nov = banco.tabelas.transacoes.find((t) => t.data === "2026-11-10");
  assert.equal(nov?.valor, 150, "novembro nasce com o último valor confirmado");
});

test("recorrência: confirmar um mês atrasado não passa por cima de uma referência mais nova", async () => {
  const banco = bancoFalso({
    recorrencias: [{ id: 1, user_id: "u1", tipo: "saidas", frequencia: "mensal", dia_mes: 10, valor: 100, inicio: "2026-08-10", status: "ativa",
      gerado_ate: "2026-11-10", metodo: "PIX", categoria: "Casa", descricao: "Luz", valor_referencia: 170, valor_referencia_data: "2026-10-10" }],
    transacoes: [{ id: 9, user_id: "u1", recorrencia_id: 1, a_confirmar: false, data: "2026-08-10", valor: 130 }],
  });
  await manutencaoOcorrencias(banco, "2026-10-20");
  assert.equal(banco.tabelas.recorrencias[0].valor_referencia, 170);
});

test("Gerar recorrências: só o mês escolhido; de novo, só o que falta (apagado volta; o que existe, mesmo solto, não duplica)", async () => {
  const banco = bancoFalso({
    recorrencias: [
      { id: 1, user_id: "u1", tipo: "saidas", frequencia: "mensal", dia_semana: null, dia_mes: 10, valor: 100, meses: null,
        metodo: "PIX", categoria: "Casa", descricao: "Luz", inicio: "2026-09-10", status: "ativa", competencia_offset: 0 },
      { id: 2, user_id: "u1", tipo: "saidas", frequencia: "semanal", dia_semana: 1, dia_mes: null, valor: 50, meses: null,
        metodo: "PIX", categoria: "Saúde", descricao: "Personal", inicio: "2026-09-01", status: "ativa", competencia_offset: 0 },
      { id: 3, user_id: "outro", tipo: "saidas", frequencia: "mensal", dia_semana: null, dia_mes: 10, valor: 1, meses: null,
        metodo: "PIX", categoria: "Casa", descricao: "De outro usuário", inicio: "2026-09-10", status: "ativa", competencia_offset: 0 },
    ],
    // outubro já tem a Luz (confirmada e solta, com a data mudada à mão para 12/10)
    transacoes: [{ id: 50, user_id: "u1", recorrencia_id: null, recorrencia_origem_id: 1, a_confirmar: false, data: "2026-10-12", valor: 120 }],
  });
  let r = await gerarOcorrenciasDoMes(banco, "u1", "2026-11", "2026-11-03");
  assert.equal(r.esperadas, 1 + 5); // Luz + 5 segundas de novembro/2026
  assert.equal(r.criadas.length, 6);
  assert.ok(banco.tabelas.transacoes.filter((t) => t.data.startsWith("2026-11")).every((t) => t.a_confirmar && t.user_id === "u1"));
  r = await gerarOcorrenciasDoMes(banco, "u1", "2026-11", "2026-11-03");
  assert.equal(r.criadas.length, 0, "segunda vez: nenhum");
  // apaga uma segunda-feira e gera de novo: só ela volta
  banco.tabelas.transacoes = banco.tabelas.transacoes.filter((t) => t.data !== "2026-11-16");
  r = await gerarOcorrenciasDoMes(banco, "u1", "2026-11", "2026-11-03");
  assert.deepEqual(r.criadas.map((c) => [c.descricao, c.data]), [["Personal", "2026-11-16"]]);
  // outubro (passado): a Luz já existe (solta, em outra data do mês) -> só as segundas
  r = await gerarOcorrenciasDoMes(banco, "u1", "2026-10", "2026-11-03");
  assert.equal(r.esperadas, 1 + 4);
  assert.ok(r.criadas.every((c) => c.descricao === "Personal"));
  assert.equal(r.criadas.length, 4);
});

// ---- /atualizar: número da lista (atltx:<n>) ----
import { tratarUltimaPluggy } from "../supabase/functions/telegram-webhook/callbacks.ts";

const itemUlt = { pid: "tx-1", data: "2026-10-09", valor: 190, tipo: "saidas", descricao: "Pix enviado Alejandra", conta_id: 3, metodo_id: 50, conta: "Mercado Pago" };
const baseUlt = (extra = {}) => ({
  telegram_users: [{ chat_id: 10, user_id: "u1" }],
  telegram_ultimas: [{ chat_id: 10, user_id: "u1", itens: [itemUlt] }],
  menu_itens: [
    { id: 50, user_id: "u1", tipo: "Método", nome: "PIX", metodo_kind: "PIX", banco: "Mercado Pago", dia_fechamento: null, status: "Ativo" },
    { id: 60, user_id: "u1", tipo: "Categoria", nome: "Casa", categoria_tipo: "saidas", status: "Ativo" },
  ],
  ...extra,
});
const tocar = (banco, n = "1") => tratarUltimaPluggy({ supabaseAdmin: banco, token: "T", cq: { id: "cb", message: { message_id: 7, text: "lista" } }, chatId: 10, idStr: n, acao: "atltx" });

test("/atualizar: número de transação ainda não lançada vira rascunho com a forma da conta", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso(baseUlt());
  await tocar(banco);
  const r = banco.tabelas.telegram_rascunhos[0];
  assert.equal(r.dados.valor, 190);
  assert.equal(r.dados.metodo, "PIX Mercado Pago");
  assert.equal(r.dados.pluggyTransactionId, "tx-1");
  const msg = tg.find((c) => c.metodo === "sendMessage");
  assert.match(msg.corpo.text, /🏦 Da conta Mercado Pago/);
  assert.deepEqual(msg.corpo.reply_markup.inline_keyboard[0].map((b) => b.text), ["✅ Confirmar", "✏️ Editar", "❌ Cancelar"]);
});

test("/atualizar: confirmar o rascunho tira a transação da fila de revisão do app (não importa de novo)", async () => {
  capturaTelegram();
  const banco = bancoFalso(baseUlt({ transacoes_importadas: [{ id: 9, user_id: "u1", pluggy_transaction_id: "tx-1", status: "pendente", transacao_id: null }] }));
  await tocar(banco);
  const r = banco.tabelas.telegram_rascunhos[0];
  await tratarRascunhoConfirmarOuCancelar({ supabaseAdmin: banco, token: "T", cq: { id: "cb2", message: { message_id: 8, text: "r" } }, chatId: 10, idStr: String(r.id), acao: "nlconfirmar" });
  const t = banco.tabelas.transacoes[0];
  assert.equal(t.origem, "pluggy");
  assert.deepEqual([banco.tabelas.transacoes_importadas[0].status, banco.tabelas.transacoes_importadas[0].transacao_id], ["confirmada", t.id]);
});

test("/atualizar: número de transação já lançada abre a edição do lançamento existente", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso(baseUlt({
    transacoes_importadas: [{ id: 9, user_id: "u1", pluggy_transaction_id: "tx-1", status: "confirmada", transacao_id: 77 }],
    transacoes: [{ id: 77, user_id: "u1", tipo: "saidas", valor: 190, data: "2026-10-09", categoria: "Casa", descricao: "Alejandra", metodo: "PIX Mercado Pago", competencia: "2026-10-01" }],
  }));
  await tocar(banco);
  assert.equal((banco.tabelas.telegram_rascunhos ?? []).length, 0, "não cria rascunho");
  const msg = tg.find((c) => c.metodo === "sendMessage");
  assert.equal(msg.corpo.reply_markup.keyboard[0][0].text, "✏️ Editar");
});

test("/atualizar: número que não está mais na lista avisa para mandar /atualizar de novo", async () => {
  const tg = capturaTelegram();
  await tocar(bancoFalso(baseUlt()), "4");
  assert.match(tg.find((c) => c.metodo === "answerCallbackQuery").corpo.text, /mande \/atualizar de novo/);
});

// ---- Resposta padrão depois de lançar + ✏️ Corrigir (editar / apagar / restaurar) ----
import { tratarCorrigir, tratarApagarLancamento, tratarRestaurarLancamento } from "../supabase/functions/telegram-webhook/callbacks.ts";
import { tratarFormularioMiniApp } from "../supabase/functions/telegram-webhook/comandos.ts";

const ctx = (banco, acao, idStr, texto = "💸 Despesa\nValor: R$ 50,00") => ({ supabaseAdmin: banco, token: "T", cq: { id: "cb", message: { message_id: 7, text: texto } }, chatId: 10, idStr: String(idStr), acao });
const edicoes = (tg, metodo) => tg.filter((c) => c.metodo === metodo);

test("confirmar rascunho: resposta no padrão (sem 'Confirma?', ✅ Lançado, gasto diário) com o botão ✏️ Corrigir", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [rascunho()] });
  await tratarRascunhoConfirmarOuCancelar({ ...ctx(banco, "nlconfirmar", 1, "💸 Despesa\nValor: R$ 50,00\n\nConfirma?") });
  const ed = edicoes(tg, "editMessageText")[0].corpo;
  assert.doesNotMatch(ed.text, /Confirma\?/);
  assert.match(ed.text, /✅ Lançado/);
  assert.match(ed.text, /Gasto diário/);
  assert.deepEqual(ed.reply_markup.inline_keyboard, [[{ text: "✏️ Corrigir", callback_data: `corrigir:${banco.tabelas.transacoes[0].id}` }]]);
});

test("formulário (✏️ Editar → salvar): o próprio rascunho vira a resposta padrão com ✏️ Corrigir e o teclado some", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({
    telegram_users: [{ chat_id: 10, user_id: "u1" }], telegram_rascunhos: [rascunho({ mensagem_id: 321 })],
    menu_itens: [{ id: 1, user_id: "u1", tipo: "Categoria", nome: "Casa", categoria_tipo: "saidas", status: "Ativo" }, { id: 2, user_id: "u1", tipo: "Método", nome: "PIX", metodo_kind: "PIX", banco: null, dia_fechamento: null, status: "Ativo" }],
  });
  const form = { id: 1, tipo: "saidas", valor: "50", data: "2026-10-05", categoria: "Casa", descricao: "Luz", metodo: "PIX" };
  await tratarFormularioMiniApp({ supabaseAdmin: banco, token: "T", update: { message: { chat: { id: 10 }, web_app_data: { data: JSON.stringify(form) } } } });
  const ed = edicoes(tg, "editMessageText").find((c) => c.corpo.message_id === 321)?.corpo;
  assert.ok(ed, "editou a mensagem do rascunho");
  assert.match(ed.text, /Descrição: Luz[\s\S]*✅ Lançado/);
  assert.equal(ed.reply_markup.inline_keyboard[0][0].text, "✏️ Corrigir");
  assert.ok(tg.some((c) => c.metodo === "sendMessage" && c.corpo.reply_markup?.remove_keyboard), "tira o teclado do ✏️ Editar");
  assert.ok(!tg.some((c) => c.metodo === "sendMessage" && /Lançado!/.test(c.corpo.text ?? "")), "não manda mais o '✅ Lançado!' solto");
});

test("✏️ Corrigir abre Editar · Apagar · Cancelar; Cancelar volta ao Corrigir", async () => {
  const tg = capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], transacoes: [{ id: 5, user_id: "u1", valor: 50 }] });
  await tratarCorrigir(ctx(banco, "corrigir", 5));
  assert.deepEqual(edicoes(tg, "editMessageReplyMarkup")[0].corpo.reply_markup.inline_keyboard[0].map((b) => b.callback_data), ["ultedit:5", "apagartx:5", "corrigirvoltar:5"]);
  await tratarCorrigir(ctx(banco, "corrigirvoltar", 5));
  assert.deepEqual(edicoes(tg, "editMessageReplyMarkup")[1].corpo.reply_markup, { inline_keyboard: [[{ text: "✏️ Corrigir", callback_data: "corrigir:5" }]] });
});

test("🗑️ Apagar manda para a Lixeira (parcelado inteiro) e ♻️ Restaurar devolve tudo", async () => {
  const tg = capturaTelegram();
  const parc = (n) => ({ id: 20 + n, user_id: "u1", valor: 100, grupo_id: "g1", tipo_recorrencia: "Parcelada", parcela_num: n, parcelas_total: 3, criado_em: "2026-10-01" });
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], transacoes: [parc(1), parc(2), parc(3), { id: 99, user_id: "u1", valor: 7 }] });
  await tratarApagarLancamento(ctx(banco, "apagartx", 21));
  assert.deepEqual(banco.tabelas.transacoes.map((t) => t.id), [99], "as 3 parcelas saem, o resto fica");
  assert.equal(banco.tabelas.lixeira.length, 3);
  const apagado = edicoes(tg, "editMessageText")[0].corpo;
  assert.match(apagado.text, /🗑️ Apagado — está na Lixeira/);
  const restaurar = apagado.reply_markup.inline_keyboard[0][0];
  assert.equal(restaurar.text, "♻️ Restaurar");
  await tratarRestaurarLancamento(ctx(banco, "restaurartx", restaurar.callback_data.split(":")[1], apagado.text));
  assert.equal(banco.tabelas.transacoes.length, 4, "as 3 parcelas voltam");
  assert.equal(banco.tabelas.lixeira.length, 0);
  const volta = edicoes(tg, "editMessageText")[1].corpo;
  assert.doesNotMatch(volta.text, /Apagado/);
  assert.match(volta.reply_markup.inline_keyboard[0][0].callback_data, /^corrigir:\d+$/);
});

test("Corrigir/Apagar de lançamento de outra pessoa não faz nada", async () => {
  capturaTelegram();
  const banco = bancoFalso({ telegram_users: [{ chat_id: 10, user_id: "u1" }], transacoes: [{ id: 5, user_id: "u2", valor: 50 }] });
  await tratarApagarLancamento(ctx(banco, "apagartx", 5));
  assert.equal(banco.tabelas.transacoes.length, 1);
  assert.equal((banco.tabelas.lixeira ?? []).length, 0);
});

test("fatura já fechada: rascunho mostra e grava o mês da fatura seguinte (bot respeita a caixinha 'Fatura fechada')", async () => {
  const tg = capturaTelegram();
  const { enviarRascunho } = await import("../supabase/functions/telegram-webhook/lancamentos.ts");
  const dados = { tipo: "saidas", valor: 80, data: "2026-12-17", categoria: "Casa", descricao: "Mercado", metodo: "Crédito Nubank", metodoKind: "Crédito", diaFechamento: 10, parcelas: null, competencia: null };
  const banco = bancoFalso({
    telegram_users: [{ chat_id: 10, user_id: "u1" }],
    telegram_rascunhos: [{ id: 1, chat_id: 10, user_id: "u1", status: "pendente", dados: { ...dados } }],
    faturas_fechadas: [{ user_id: "u1", metodo: "Crédito Nubank", competencia: "2026-12-01", fechada: true, fechada_em: "2026-12-10T12:00:00-03:00" }],
  });
  await enviarRascunho("T", 10, 1, { ...dados }, banco, "u1");
  const msg = tg.find((c) => c.metodo === "sendMessage").corpo.text;
  assert.match(msg, /Mês da fatura: Jan\/2027/);
  await confirmar(banco);
  assert.equal(banco.tabelas.transacoes[0].competencia, "2027-01-01");
});

test("fatura fechada depois da compra: compra anterior ao fechamento fica na fatura do mês", async () => {
  capturaTelegram();
  const d = { tipo: "saidas", valor: 80, data: "2026-12-05", categoria: "Casa", descricao: "Mercado", metodo: "Crédito Nubank", metodoKind: "Crédito", diaFechamento: 10, parcelas: null, competencia: null };
  const banco = bancoFalso({ faturas_fechadas: [{ user_id: "u1", metodo: "Crédito Nubank", competencia: "2026-12-01", fechada: true, fechada_em: "2026-12-10T12:00:00-03:00" }] });
  await confirmarRascunhoNoBanco(banco, "u1", d);
  assert.equal(banco.tabelas.transacoes[0].competencia, "2026-12-01");
});
