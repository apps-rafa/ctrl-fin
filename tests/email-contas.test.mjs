// E-mail de conta -> recorrência: valor/vencimento do texto, vínculo pelo remetente e escolha da ocorrência.
import test from "node:test";
import assert from "node:assert/strict";
import { extrairDadosConta, recorrenciaDoEmail, recorrenciaPorPalavras, escolherOcorrencia, vinculoDoEmail, dadosAvulsoDoEmail, ehOTitular } from "../supabase/functions/telegram-webhook/email.ts";

const HOJE = "2026-10-04";

test("valor logo depois de 'valor total' / 'total a pagar' e vencimento", () => {
  const d = extrairDadosConta("Sua fatura de outubro. Valor total: R$ 1.234,56  Vencimento: 15/10/2026. Juros após o vencimento R$ 12,00", HOJE);
  assert.equal(d.valor, 1234.56);
  assert.equal(d.vencimento, "2026-10-15");
});
test("rótulo mais específico vence ('total a pagar' antes de 'valor')", () => {
  const d = extrairDadosConta("Valor do consumo R$ 100,00 Taxa R$ 5,00 Total a pagar R$ 105,00 vence em 20/10", HOJE);
  assert.equal(d.valor, 105);
  assert.equal(d.vencimento, "2026-10-20"); // sem ano: ano de hoje
});
test("um único R$ no texto vale como o valor", () => {
  assert.equal(extrairDadosConta("Olá! Sua conta chegou: R$ 99,90. Pague até 10/11/26.", HOJE).valor, 99.9);
  assert.equal(extrairDadosConta("Olá! Sua conta chegou: R$ 99,90. Pague até 10/11/26.", HOJE).vencimento, null); // sem a palavra "vencimento"
});
test("sem valor no texto (só PDF): null — o chamador mantém o valor do mês anterior", () => {
  const d = extrairDadosConta("Sua fatura está disponível em anexo. Vencimento 05/11/2026", HOJE);
  assert.equal(d.valor, null);
  assert.equal(d.vencimento, "2026-11-05");
});
test("vários valores sem rótulo: não chuta", () => {
  assert.equal(extrairDadosConta("Item A R$ 10,00 e item B R$ 20,00", HOJE).valor, null);
});

const recs = [
  { id: 3, descricao: "Condomínio", categoria: "Casa" },
  { id: 4, descricao: "Internet Predial", categoria: "Casa" },
  { id: 6, descricao: "Gás Naturgy", categoria: "Casa" },
  { id: 12, descricao: "Luz Light", categoria: "Casa" },
];
const vincs = [
  { remetente: "gestaoacpl@paulolucio.com.br", palavra: "", recorrencia_id: 3 },
  { remetente: "fatura@faturapredialnet.com.br", palavra: "", recorrencia_id: 4 },
  { remetente: "conta.inteligente@naturgy.com", palavra: "", recorrencia_id: 6 },
  { remetente: "", palavra: "naturgy", recorrencia_id: 6 },
  { remetente: "faturadigital@lightvirtual.com.br", palavra: "", recorrencia_id: 12 },
  { remetente: "", palavra: "recorrencia inativa", recorrencia_id: 99 },
];
test("vínculo pelo remetente (com nome na frente, caixa e acento ignorados)", () => {
  assert.equal(recorrenciaDoEmail(recs, vincs, "ACPL <GestaoACPL@paulolucio.com.br> via sendgrid.net", "Boleto").id, 3);
  assert.equal(recorrenciaDoEmail(recs, vincs, "Light <faturadigital@lightvirtual.com.br>", "Sua fatura Light").id, 12);
  assert.equal(recorrenciaDoEmail(recs, vincs, "x@y.com", "Sua conta NATURGY chegou").id, 6); // palavra no assunto
  assert.equal(recorrenciaDoEmail(recs, vincs, "promo@loja.com", "Oferta"), null);
  assert.equal(recorrenciaDoEmail(recs, vincs, "a@b.com", "Recorrência inativa"), null); // recorrência fora da lista
});
test("remetente + palavra: precisam casar os dois e ganham do vínculo só de remetente", () => {
  const v = [
    { remetente: "cobranca@banco.com", palavra: "", recorrencia_id: 3 },
    { remetente: "cobranca@banco.com", palavra: "internet", recorrencia_id: 4 },
  ];
  assert.equal(recorrenciaDoEmail(recs, v, "cobranca@banco.com", "Fatura Internet outubro").id, 4);
  assert.equal(recorrenciaDoEmail(recs, v, "cobranca@banco.com", "Boleto condomínio").id, 3);
  assert.equal(recorrenciaDoEmail(recs, [v[1]], "outro@x.com", "Fatura Internet"), null);
});

const oc = (id, data) => ({ id, data, valor: 100 });
test("escolhe a ocorrência mais próxima do vencimento (até 25 dias)", () => {
  const ocs = [oc(1, "2026-10-05"), oc(2, "2026-11-05"), oc(3, "2026-12-05")];
  assert.equal(escolherOcorrencia(ocs, "2026-11-08", HOJE).id, 2);
  assert.equal(escolherOcorrencia(ocs, "2027-03-01", HOJE), null);
});
test("sem vencimento: a primeira de hoje (ou até 10 dias atrás) em diante", () => {
  const ocs = [oc(1, "2026-09-01"), oc(2, "2026-09-28"), oc(3, "2026-10-05"), oc(4, "2026-11-05")];
  assert.equal(escolherOcorrencia(ocs, null, HOJE).id, 2); // 28/09 está dentro dos 10 dias
  assert.equal(escolherOcorrencia([oc(1, "2026-08-01")], null, HOJE), null);
});

test("sem remetente cadastrado: acha a recorrência pelas palavras da descrição", () => {
  const semRem = recs;
  assert.equal(recorrenciaPorPalavras(semRem, "Condomínio Central <avisos@x.com>", "Lembrete: vencimento do condomínio", "").id, 3);
  assert.equal(recorrenciaPorPalavras(semRem, "faturadigital@lightvirtual.com.br", "Sua fatura", "Light Serviços de Eletricidade").id, 12);
  assert.equal(recorrenciaPorPalavras(semRem, "promo@loja.com", "Oferta imperdível", ""), null);
  // palavra só no corpo (1 ponto) não basta
  assert.equal(recorrenciaPorPalavras(semRem, "x@y.com", "Aviso", "condominio"), null);
});

// Vínculo "Sem recorrência" (recorrencia_id nulo): o e-mail vira lançamento avulso.
test("vínculo sem recorrência casa como avulso; o mais específico ganha", () => {
  const recs = [{ id: 1, descricao: "Luz", categoria: "Casa" }];
  const vinc = [
    { remetente: "mercadopago", palavra: "", recorrencia_id: null },
    { remetente: "mercadopago", palavra: "fatura", recorrencia_id: 1 },
  ];
  assert.deepEqual(vinculoDoEmail(recs, vinc, "Mercado Pago <info@mercadopago.com>", "Pix enviado"), { avulso: true });
  assert.equal(vinculoDoEmail(recs, vinc, "Mercado Pago <info@mercadopago.com>", "Sua fatura chegou").rec.id, 1);
  assert.equal(recorrenciaDoEmail(recs, vinc, "info@mercadopago.com", "Pix enviado"), null);
  assert.equal(vinculoDoEmail(recs, vinc, "outro@x.com", "Pix enviado"), null);
});
test("dados do e-mail avulso: valor, despesa e nome de quem recebeu", () => {
  const d = dadosAvulsoDoEmail("Pix enviado", "Olá, Rafael\nVocê enviou um Pix de R$ 52,30 para JOÃO DA SILVA SANTOS.\nSaldo disponível: R$ 1.000,00");
  assert.equal(d.valor, 52.3);
  assert.equal(d.tipo, "saidas");
  assert.equal(d.descricao, "João da Silva Santos");
  assert.match(d.texto, /Pix enviado/);
});
test("dados do e-mail avulso: Pix recebido vira receita; sem nome, a descrição é o assunto", () => {
  const d = dadosAvulsoDoEmail("Você recebeu um Pix", "Chegou R$ 200,00 na sua conta.");
  assert.equal(d.valor, 200);
  assert.equal(d.tipo, "entradas");
  assert.equal(d.descricao, "Você recebeu um Pix");
  assert.equal(dadosAvulsoDoEmail("Pix enviado", "Sem valor aqui").valor, null);
});
test("Pix para você mesmo (Seu nome completo) é reconhecido; outra pessoa ou só o primeiro nome, não", () => {
  const d = dadosAvulsoDoEmail("Pix enviado", "Você enviou um Pix de R$ 500,00 para RAFAEL BRAZ.");
  assert.equal(d.pessoa, "RAFAEL BRAZ");
  assert.equal(ehOTitular(d.pessoa, "Rafael da Silva Braz"), true);
  assert.equal(ehOTitular("Rafael Brás", "Rafael Braz"), false);
  assert.equal(ehOTitular("Rafael", "Rafael Braz"), false);
  assert.equal(ehOTitular("Maria Braz", "Rafael Braz"), false);
  assert.equal(ehOTitular("Rafael Braz", ""), false);
  assert.equal(ehOTitular(null, "Rafael Braz"), false);
  assert.equal(dadosAvulsoDoEmail("Você recebeu um Pix", "Chegou R$ 50,00 de RAFAEL DA SILVA BRAZ.").pessoa, "RAFAEL DA SILVA BRAZ");
});

// Pix enviado que paga uma conta já lançada (ex.: Terapia de hoje, "a pagar")
import { contasPagasPeloPix, mensagemPixConta } from "../supabase/functions/telegram-webhook/email.ts";

test("palavra do assunto: todas as palavras, em qualquer ordem", () => {
  const v = [{ remetente: "no-reply@mercadopago.com.br", palavra: "pix enviado", recorrencia_id: null }];
  assert.deepEqual(vinculoDoEmail([], v, "Mercado Pago <no-reply@mercadopago.com.br>", "Seu Pix foi enviado"), { avulso: true });
  assert.equal(vinculoDoEmail([], v, "Mercado Pago <no-reply@mercadopago.com.br>", "Seu Pix foi recebido"), null); // falta "enviado"
});

test("Pix casa com conta 'a pagar' do mesmo valor, até 1 dia de distância, fora do crédito e de 'A confirmar'", () => {
  const linhas = [
    { id: 1, data: "2026-12-18", valor: "190.00", descricao: "Terapia", categoria: "Saúde", metodo: "PIX", a_confirmar: false, agendado: true },
    { id: 2, data: "2026-12-18", valor: "190.00", descricao: "Já paga", categoria: "Saúde", metodo: "PIX", a_confirmar: false, agendado: false },
    { id: 3, data: "2026-12-18", valor: "190.00", descricao: "Rascunho", categoria: "Saúde", metodo: "PIX", a_confirmar: true, agendado: true },
    { id: 4, data: "2026-12-18", valor: "190.00", descricao: "No cartão", categoria: "Casa", metodo: "Crédito Bradesco", a_confirmar: false, agendado: true },
    { id: 5, data: "2026-12-21", valor: "190.00", descricao: "Longe", categoria: "Casa", metodo: "PIX", a_confirmar: false, agendado: true },
    { id: 6, data: "2026-12-18", valor: "190.01", descricao: "Centavo", categoria: "Casa", metodo: "PIX", a_confirmar: false, agendado: true },
    { id: 7, data: "2026-12-19", valor: 190, descricao: "Amanhã", categoria: "Casa", metodo: "Boleto", a_confirmar: false, agendado: true },
  ];
  assert.deepEqual(contasPagasPeloPix(linhas, 190, "2026-12-18", new Set(["Crédito Bradesco"])).map((c) => c.id), [1, 7]);
});

test("pergunta do Pix: um botão por conta e, embaixo, 'É outro gasto' e Cancelar", () => {
  const m = mensagemPixConta("Seu Pix foi enviado", 190, "Fulana", [{ id: 1, data: "2026-12-18", valor: 190, descricao: "Terapia", categoria: "Saúde", metodo: "PIX" }], 77);
  assert.match(m.text, /Pix de R\$\s?190,00 para Fulana/);
  assert.match(m.text, /É o pagamento de Terapia \(18\/12\)\?/);
  assert.equal(m.reply_markup.inline_keyboard[0][0].callback_data, "pgmarcar:1");
  assert.match(m.reply_markup.inline_keyboard[0][0].text, /Marcar como pago: Terapia/);
  assert.deepEqual(m.reply_markup.inline_keyboard[1].map((b) => b.callback_data), ["pixnovo:77", "cancelar"]);
});

test("valor com R$ sem centavos (Mercado Pago: 'Seu Pix de R$ 15 foi enviado')", () => {
  const d = dadosAvulsoDoEmail("Seu Pix foi enviado", "Confira o comprovante e os dados de quem recebeu o Pix. Seu Pix de R$ 15 foi enviado Sábado, 19 de dezembro de 2026, às 00:18:38. Giselle da Silva Soares CPF/CNPJ: ***.686.627-**");
  assert.equal(d.valor, 15);
  assert.equal(dadosAvulsoDoEmail("Seu Pix foi enviado", "Seu Pix de R$ 1.500 foi enviado").valor, 1500);
  assert.equal(dadosAvulsoDoEmail("Seu Pix foi enviado", "Seu Pix de R$ 290,00 foi enviado").valor, 290);
  assert.equal(extrairDadosConta("Total a pagar R$ 80 vence 10/11", HOJE).valor, 80);
});
