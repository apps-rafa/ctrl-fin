/**
 * Gmail -> Telegram: qualquer e-mail com o rótulo "Contas" (luz, gás, condomínio...) vira rascunho no bot.
 *
 * Instalar (uma vez só, ~2 minutos):
 *  1) script.google.com -> Novo projeto -> cole este arquivo.
 *  2) Logo abaixo, na linha "var SEGREDO" (e SÓ nela), troque o texto entre aspas pelo SEU segredo, gerado no app em Configurações > E-mails (a URL já está certa).
 *  3) Selecione a função "instalar" e clique em Executar. O Google pede autorização (Gmail e conexão externa): aceite.
 *     Isso guarda a configuração e cria sozinho o acionador que roda "processarContas" a cada 5 minutos.
 *  4) (opcional) Apague o segredo do código depois de rodar "instalar": ele já fica guardado nas propriedades do script.
 *
 * Não precisa de filtro por remetente além do que você já usa para aplicar o rótulo "Contas".
 * Cada e-mail com "Contas" e sem "Contas/enviado" é enviado uma vez ao bot e recebe "Contas/enviado". O bot liga o e-mail a uma
 * recorrência (pelos vínculos de ⚙️ Configurações > E-mails ou pelas palavras da descrição, ex.: "condomínio", "light", "naturgy"), lê valor e
 * vencimento do texto (sem valor, vale o do mês anterior) e manda o rascunho. Vários e-mails da mesma conta (lembretes de
 * vencimento) viram um rascunho só; só avisa de novo se o valor ou o vencimento mudarem.
 */
var URL_BOT = 'https://hhmuqgkabknquvhxafmf.supabase.co/functions/v1/telegram-webhook';
var SEGREDO = 'COLE_O_SEGREDO_AQUI';

/** Roda uma vez: guarda URL/segredo e cria o acionador de 5 em 5 minutos. */
function instalar() {
  var props = PropertiesService.getScriptProperties();
  // só a linha "var SEGREDO" leva o segredo; aqui não precisa mexer em nada
  if (SEGREDO && SEGREDO.length > 20) props.setProperty('SEGREDO', SEGREDO);
  props.setProperty('URL', URL_BOT);
  if (!props.getProperty('SEGREDO')) throw new Error('Cole o segredo na linha "var SEGREDO" e rode "instalar" de novo.');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processarContas') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processarContas').timeBased().everyMinutes(5).create();
  processarContas(); // já processa o que estiver esperando
}

/** O que o Gmail conferiu do remetente (SPF, DKIM e DMARC). Vale só o primeiro "Authentication-Results": é o que o Gmail
 *  põe no topo; um e-mail falso pode trazer outro mais abaixo, escrito por quem mandou. */
function autenticacaoDoGmail(original) {
  var cabecalho = original.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
  var achado = cabecalho.match(/^Authentication-Results:[ \t]*(.*)$/im);
  return achado ? achado[1].substring(0, 4000) : '';
}

function processarContas() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('URL');
  var segredo = props.getProperty('SEGREDO');
  if (!url || !segredo) throw new Error('Rode "instalar" primeiro.');

  if (!GmailApp.getUserLabelByName('Contas')) return; // rótulo ainda não existe
  var enviado = GmailApp.getUserLabelByName('Contas/enviado') || GmailApp.createLabel('Contas/enviado');

  // threads com "Contas" que ainda não têm "Contas/enviado" (no Gmail, o filho "Contas/enviado" vira "Contas-enviado" na busca)
  var threads = GmailApp.search('label:Contas -label:Contas-enviado newer_than:30d', 0, 30);
  // do mais antigo para o mais novo: a conta de setembro é tratada antes da de outubro
  threads.sort(function (a, b) { return a.getLastMessageDate() - b.getLastMessageDate(); });
  threads.forEach(function (thread) {
    var todosOk = true;
    thread.getMessages().forEach(function (m) {
      if (m.isInTrash()) return;
      var corpo = m.getPlainBody() || '';
      var resp = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-email-secret': segredo },
        muteHttpExceptions: true,
        payload: JSON.stringify({
          messageId: m.getId(),
          from: m.getFrom(),
          subject: m.getSubject(),
          data: Utilities.formatDate(m.getDate(), 'America/Sao_Paulo', 'yyyy-MM-dd'), // quando o e-mail chegou
          body: corpo.substring(0, 40000),
          autenticacao: autenticacaoDoGmail(m.getRawContent())
        })
      });
      if (resp.getResponseCode() >= 300) todosOk = false; // tenta de novo na próxima rodada
    });
    if (todosOk) thread.addLabel(enviado);
  });
}
