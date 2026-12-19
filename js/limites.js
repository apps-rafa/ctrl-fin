/**
 * LIMITES (página): todos os limites mensais das categorias de despesa num lugar só, comparados com a receita prevista.
 * Segue o mês da barra do topo. Resumo: Receita prevista | Limites | Gasto | Livre (receita − o comprometido nos limites
 * − o gasto sem limite). Abaixo, uma linha por categoria (lista operacional: todas à vista), editável; "Salvar limites"
 * grava tudo de uma vez. O limite é um histórico (menu_itens.limites, ver limiteNoMes em js/menus-api.js): mudar vale
 * do mês em exibição em diante, e mês que já passou fica trancado com o que valia.
 * O gasto é o mesmo do limite em toda parte: pela data do lançamento (carregarGastoPorCategoriaAPI, js/api.js).
 * Sugestão: a mediana do gasto de cada categoria nos 6 meses anteriores (sugestaoLimite, js/menus-api.js); tocar nela
 * preenche o campo, e "Preencher" usa a sugestão em todas as categorias ainda sem limite.
 * "Quanto quer que sobre?": reparte a receita menos esse valor entre as categorias, proporcional à sugestão de cada uma
 * (proporLimites, js/menus-api.js), e avisa quando o corte é grande demais para ser cumprido.
 */
const _limEstado = {
    mes: null,        // 'YYYY-MM' em exibição
    itens: null,      // categorias de despesa (sem o Estorno), com o histórico de limites
    gasto: null,      // Map nome -> gasto do mês
    rascunho: {},     // id -> valor digitado (null = sem limite), ainda não salvo
    lancamentos: [],  // lançamentos com data no mês (o gasto vem deles; tocar no nome lista os da categoria)
    aberta: null,     // id da categoria com os lançamentos abertos
    mostrar: 5,       // quantos lançamentos dela aparecem ("Ver mais 5")
    historico: null,  // Map nome -> gasto de cada um dos meses anteriores (para a sugestão); null = sem sugestões
    meta: '',         // "Quanto quer que sobre?" digitado
    proposta: null,   // {html, cortes: Map id -> fração cortada} da última proposta (some ao mexer num limite)
    ordem: null,      // {com: [ids], sem: [ids]} da última ordenação: editando (limite, caixa do lançamento) as linhas não pulam; reordena ao abrir a página, trocar de mês e salvar
    passos: []        // pilha do "Desfazer": {rascunho, proposta, rotulo} de antes de propor e de cada etapa da folga; [] = nada a desfazer
};

const ICONE_DESFAZER = '<svg viewBox="0 0 24 24" width="1.05em" height="1.05em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';

const LIM_MESES_SUGESTAO = 6;

function _limEsc(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function _limNomeMes(mes) {
    const [a, m] = mes.split('-').map(Number);
    const nome = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });
    return a === new Date().getFullYear() ? nome : `${nome}/${a}`;
}

/** Mês em exibição já passou: os limites dele ficam como rodaram. */
function _limTrancado() {
    return _limEstado.mes < mesDoLimite(new Date());
}

/** Abrindo a página de novo (não recarregando a que está aberta): o que foi digitado e não salvo é descartado. */
function limitesDescartarRascunho() {
    _limEstado.rascunho = {};
    _limEstado.ordem = null; // entrou na página: ordena de novo
    _limEstado.proposta = null;
    _limEstado.passos = [];
    _limEstado.meta = null; // volta ao "quero que sobre" guardado
    _limEstado.aberta = null;
}

/** O "quero que sobre" guardado que vale no mês em exibição (0 sem meta). */
function _limMetaSalva() {
    return limiteNoMes(_limEstado.metas || [], _limEstado.mes) || 0;
}

/** O valor do campo "quero que sobre", em reais. */
function _limMetaNum() {
    const c = String(_limEstado.meta ?? '').replace(/\D/g, '');
    return c ? parseInt(c, 10) / 100 : 0;
}

/** Guarda o "quero que sobre" do mês em exibição (e dos seguintes), se mudou. Mês que já passou não muda. */
async function _limGuardarMeta(valor) {
    const mes = _limEstado.mes;
    if (_limTrancado() || Math.round((valor || 0) * 100) === Math.round(_limMetaSalva() * 100)) return false;
    await salvarMetaSobraAPI(mes, valor);
    _limEstado.metas = (_limEstado.metas || []).filter(m => m.desde !== mes).concat({ desde: mes, valor: valor > 0 ? valor : null });
    return true;
}

/** Abre (ou recarrega) a página: busca as categorias e o gasto do mês da barra do topo. */
async function abrirLimites() {
    const sec = document.getElementById('limitesPagina');
    if (!sec) return;
    const data = estadoApp.mesAtual || new Date();
    const mes = mesDoLimite(data);
    if (_limEstado.mes !== mes) { _limEstado.rascunho = {}; _limEstado.itens = null; _limEstado.aberta = null; _limEstado.historico = null; _limEstado.meta = null; _limEstado.proposta = null; _limEstado.passos = []; _limEstado.ordem = null; }
    _limEstado.mes = mes;
    if (!_limEstado.itens) sec.innerHTML = _limHtmlTopo() + '<p class="menu-hint">Calculando os limites do mês</p>';
    const [menus, lancs, historico, metas] = await Promise.all([
        carregarMenusCompleto(),
        carregarLancamentosPorDataAPI(data.getMonth() + 1, data.getFullYear()),
        // mês que já passou não muda: sem sugestão
        _limTrancado() ? null : carregarGastoMesesAnterioresAPI(data.getMonth() + 1, data.getFullYear(), LIM_MESES_SUGESTAO),
        carregarMetasSobraAPI()
    ]);
    _limEstado.historico = historico;
    const gasto = somarGastoPorCategoria(lancs || []);
    _limEstado.lancamentos = lancs || [];
    if (_limEstado.mes !== mes || !menus) return; // trocou de mês no meio do caminho
    _limEstado.itens = menus.categoriasDespesa.filter(c => c.nome !== CATEGORIA_ESTORNO);
    _limEstado.gasto = gasto;
    _limEstado.metas = metas || [];
    if (_limEstado.meta == null) { const s = _limMetaSalva(); _limEstado.meta = s > 0 ? formatarValorParaCampo(s) : ''; }
    // veio de uma pílula do dashboard: abre os lançamentos dessa categoria e rola até ela
    const alvo = typeof limitesAbrirCategoria !== 'undefined' ? limitesAbrirCategoria : null;
    const itemAlvo = alvo && _limEstado.itens.find(i => i.nome === alvo);
    if (alvo) limitesAbrirCategoria = null;
    if (itemAlvo) { _limEstado.aberta = itemAlvo.linha; _limEstado.mostrar = 5; _transacoesExtra = _limEstado.lancamentos; }
    _limDesenhar();
    if (itemAlvo) {
        // rola até a linha, abaixo do topo preso da página; mede de novo algumas vezes, porque o resumo do dashboard encolhe (com animação) ao rolar.
        // Rolagem instantânea (o <html> tem scroll-behavior: smooth, e com "auto" a última medida saía com a rolagem ainda andando);
        // a linha do "Quero que sobre" fica acima das categorias: com a categoria no ponto final, ela já passou para baixo
        // da barra e a cópia dela está na barra. Por isso mede sempre com a cópia (medir sem ela fazia a primeira categoria
        // oscilar: o salto escondia a linha, a cópia aparecia e cobria a categoria).
        const rolar = () => {
            for (let i = 0; i < 4; i++) {
                const linha = document.querySelector(`#limitesPagina [data-lim-linha="${itemAlvo.linha}"]`);
                const presa = document.querySelector('#limites .pagina-topo');
                if (!linha) break;
                // a cópia do pedido na barra é absolute, pendurada embaixo do topo: não entra na altura dele, então soma à parte
                const copia = presa && presa.querySelector('.lim-meta-linha--barra');
                if (copia) presa.classList.add('lim-topo--meta');
                const fundo = presa ? presa.getBoundingClientRect().height + (parseFloat(getComputedStyle(presa).top) || 0) + (copia ? copia.offsetHeight : 0) : 0;
                const falta = linha.getBoundingClientRect().top - fundo - 8;
                if (Math.abs(falta) <= 2) break;
                window.scrollTo({ top: window.scrollY + falta, behavior: 'instant' });
            }
            _limChecarMetaFixa(); // confere a cópia na posição final (no fim da página a linha do pedido pode seguir à vista)
        };
        [50, 200, 400, 700, 1000].forEach(ms => setTimeout(rolar, ms)); // até a animação do resumo acabar
    }
}

/** Linhas do mês: {item, limite, gasto, pct, nivel}. Inativas só entram se tinham limite ou gasto nele. */
function _limLinhas() {
    // gasto pontual marcado "Não conta no limite", por categoria: fica de fora do gasto, mas aparece ao lado dele
    const fora = new Map();
    (_limEstado.lancamentos || []).forEach(t => {
        if (t.foraDoLimite && !t.aConfirmar && t.tipo === 'saidas' && t.categoria) fora.set(t.categoria, Math.round(((fora.get(t.categoria) || 0) + ((t.valorMes != null ? t.valorMes : t.valor) || 0)) * 100) / 100);
    });
    return (_limEstado.itens || []).map(item => {
        const salvo = limiteNoMes(item.limites, _limEstado.mes);
        const limite = item.linha in _limEstado.rascunho ? _limEstado.rascunho[item.linha] : salvo;
        const gasto = Math.max(0, _limEstado.gasto?.get(item.nome) || 0);
        const pct = limite > 0 ? Math.floor(gasto / limite * 100) : 0;
        const nivel = !(limite > 0) ? 'sem' : gasto >= limite ? 'passou' : pct >= 80 ? 'alerta' : 'ok';
        const sug = _limEstado.historico ? sugestaoLimite(_limEstado.historico.get(item.nome) || []) : null;
        return { item, salvo, limite, gasto, pct, nivel, sug, fora: fora.get(item.nome) || 0 };
    }).filter(l => l.item.status === 'Ativo' || l.salvo > 0 || l.gasto > 0);
}

/** Receitas do mês com "Abate de" (Racha, Reembolso...): já descontam o gasto da categoria, então não entram de novo
 *  como receita no Livre. Estorno no cartão não está na receita (abate a fatura), então fica de fora. */
function _limAbatidoDaReceita() {
    const credito = new Set(((estadoApp.menus && (estadoApp.menus.metodosTodos || estadoApp.menus.metodos)) || [])
        .filter(m => m.metodoKind === 'Crédito').map(m => rotuloMetodo(m)));
    const v = ((estadoApp.transacoes && estadoApp.transacoes.entradas) || [])
        .filter(t => t.categoriaAbatida && !credito.has(t.metodo))
        .reduce((s, t) => s + ((t.valorMes != null ? t.valorMes : t.valor) || 0), 0);
    return Math.round(v * 100) / 100;
}

/** Números do resumo. "Comprometido" de uma categoria com limite = o maior entre o limite e o que já gastou. */
function _limResumo(linhas) {
    const abatido = _limAbatidoDaReceita();
    const receita = Math.max(0, ((estadoApp.resumo && estadoApp.resumo.entradas) || 0) - abatido);
    const com = linhas.filter(l => l.limite > 0), sem = linhas.filter(l => !(l.limite > 0));
    const soma = f => Math.round(com.reduce((s, l) => s + f(l), 0) * 100) / 100;
    const limites = soma(l => l.limite);
    const gastoLim = soma(l => l.gasto);
    const dentro = soma(l => Math.min(l.gasto, l.limite));        // gasto que coube nos limites
    const cabe = soma(l => Math.max(0, l.limite - l.gasto));       // o que ainda cabe
    const excesso = soma(l => Math.max(0, l.gasto - l.limite));    // o que passou
    const semLimite = Math.round(sem.reduce((s, l) => s + l.gasto, 0) * 100) / 100;
    const livre = Math.round((receita - limites - excesso - semLimite) * 100) / 100;
    return { receita, abatido, limites, gastoLim, dentro, cabe, excesso, semLimite, livre };
}

/** Barra fixa do topo: título e, com os limites carregados num mês aberto, uma cópia compacta da linha "Quero que
 *  sobre" … Salvar, que só aparece quando a linha de verdade (depois do gráfico) some sob a barra ao rolar
 *  (_limChecarMetaFixa). Assim Salvar fica sempre à mão e não há botão de salvar no fim da página. */
function _limHtmlTopo(comMeta = false) {
    const mes = _limEstado.mes ? _limNomeMes(_limEstado.mes) : '';
    const titulo = `<div class="busca-ampla-resumo lim-topo-titulo"><b>${ICONE_LIMITE} Limites de ${_limEsc(mes)}</b><span>${_limTrancado() ? '🔒 mês encerrado' : ''}</span><button type="button" class="form-fechar pagina-fechar" data-fechar-pagina aria-label="Fechar" title="Fechar">✕</button></div>`;
    return `<div class="pagina-topo lim-topo">${titulo}${comMeta && !_limTrancado() ? _limHtmlMetaLinha(true) : ''}</div>`;
}

/** Mostra a cópia da linha do pedido na barra fixa quando a de verdade passou para baixo da barra. */
function _limChecarMetaFixa() {
    const topo = document.querySelector('#limitesPagina .lim-topo');
    const linha = document.querySelector('#limitesPagina .lim-meta .lim-meta-linha');
    if (!topo || !linha || !topo.offsetParent) return;
    const titulo = topo.querySelector('.lim-topo-titulo');
    topo.classList.toggle('lim-topo--meta', linha.getBoundingClientRect().bottom < (titulo || topo).getBoundingClientRect().bottom);
}

const ICONE_PROPOR = '<svg viewBox="0 0 24 24" width="1.05em" height="1.05em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5"/></svg>';
const ICONE_FOLGA = '<svg viewBox="0 0 24 24" width="1.05em" height="1.05em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.17-2.87L3 3M15 9l6-6"/></svg>';

function _limHtmlResumo(r) {
    const pct = (a, b) => b > 0 ? Math.round(a / b * 100) : 0;
    const livreNeg = r.livre < 0;
    const base = Math.max(r.receita, r.limites + r.excesso + r.semLimite, 1);
    const w = v => `${Math.max(0, v / base * 100).toFixed(2)}%`;
    return `
        <div class="lim-cards">
            <div class="lim-card"><span class="lim-card-k">Receita prevista</span><b>${formatarMoeda(r.receita)}</b><span class="lim-card-s">${r.abatido ? `sem ${formatarMoeda(r.abatido)} de abatimentos` : 'recebida + a receber'}</span></div>
            <div class="lim-card"><span class="lim-card-k">Limites</span><b>${formatarMoeda(r.limites)}</b><span class="lim-card-s">${r.receita > 0 ? `${pct(r.limites, r.receita)}% da receita` : 'sem receita no mês'}</span></div>
            <div class="lim-card"><span class="lim-card-k">Gasto</span><b>${formatarMoeda(r.gastoLim)}</b><span class="lim-card-s">${r.limites > 0 ? `${pct(r.gastoLim, r.limites)}% dos limites` : 'nas categorias com limite'}</span></div>
            <div class="lim-card lim-card--livre${livreNeg ? ' lim-card--neg' : ''}"><span class="lim-card-k">${livreNeg ? 'Faltam' : 'Livre'}</span><b>${formatarMoeda(Math.abs(r.livre))}</b><span class="lim-card-s">${livreNeg ? 'acima da receita' : 'sobra da receita'}</span></div>
        </div>
        <div class="lim-barra" role="img" aria-label="Divisão da receita do mês entre limites, gasto sem limite e o que sobra">
            <span class="lim-seg lim-seg--gasto" style="width:${w(r.dentro)}"></span><span class="lim-seg lim-seg--cabe" style="width:${w(r.cabe)}"></span><span class="lim-seg lim-seg--passou" style="width:${w(r.excesso)}"></span><span class="lim-seg lim-seg--sem" style="width:${w(r.semLimite)}"></span>
        </div>
        <div class="lim-legenda">
            <span><i class="lim-seg--gasto"></i>gasto nos limites</span><span><i class="lim-seg--cabe"></i>ainda cabe</span>${r.excesso ? '<span><i class="lim-seg--passou"></i>passou do limite</span>' : ''}<span><i class="lim-seg--sem"></i>sem limite</span><span><i class="lim-seg--livre"></i>${livreNeg ? 'falta' : 'livre'}</span>
        </div>
        <p class="lim-base">O gasto conta pela data da compra; o Balanço conta o crédito pela fatura. Por isso o Livre pode não bater com o Balanço.</p>`;
}

function _limHtmlUso(l) {
    // colunas fixas (gasto | % | barra | quanto passou): os chips de % de todas as linhas ficam alinhados
    // "R$ 0 +290 fora do limite": colado ao gasto e sem repetir o R$ (a caixa da categoria fica da altura das outras)
    const fora = l.fora > 0 ? `<span class="lim-fora-nota" title="Lançamentos marcados &quot;Não conta no limite&quot;: estão no balanço e na despesa, mas não neste limite">+${formatarMoeda(l.fora).replace(/^R\$\s*/, '')} fora<span class="lim-fora-longo"> do limite</span></span>` : '';
    if (!(l.limite > 0)) return `<span class="lim-gasto${fora ? ' lim-gasto--fora' : ''}">${formatarMoeda(l.gasto)}${fora ? ` ${fora}` : ''}</span>`;
    const passou = l.gasto > l.limite ? `<span class="lim-passou" title="Passou do limite">+${formatarMoeda(l.gasto - l.limite)}</span>` : '';
    return `<span class="lim-gasto">${formatarMoeda(l.gasto)}</span>${_limHtmlPct(l)}<div class="cat-uso-barra cat-uso--${l.nivel}"><span style="width:${Math.min(100, l.pct)}%"></span></div>${passou}${fora}`;
}

function _limHtmlPct(l) {
    return l.limite > 0 ? `<span class="cat-uso-mini cat-uso--${l.nivel}">${l.pct}%</span>` : '';
}

/** Quanto quer que sobre: campo, Propor, Distribuir folga, Desfazer e Salvar. A de verdade fica depois do gráfico; a
 *  cópia (naBarra) fica na barra fixa do topo, compacta: no celular o rótulo vira "Sobra" e os botões ficam só com o
 *  ícone, tudo numa linha. Os dois campos andam juntos (_limEstado.meta). */
function _limHtmlMetaLinha(naBarra = false) {
    const id = naBarra ? 'limMetaTopo' : 'limMeta';
    return `
        <div class="lim-meta-linha${naBarra ? ' lim-meta-linha--barra' : ''}">
            <label for="${id}" title="Quanto você quer que sobre da receita no mês"><span class="lim-txt-longo">Quero que sobre</span><span class="lim-txt-curto">Sobra</span></label>
            <div class="lim-campo"><span aria-hidden="true">R$</span><input type="text" id="${id}" inputmode="numeric" autocomplete="off" data-lim-meta value="${_limEsc(_limEstado.meta)}" placeholder="0,00"></div>
            <button type="button" class="lim-propor" data-lim-propor title="Propor limites" aria-label="Propor limites">${ICONE_PROPOR}<span class="lim-btn-txt">Propor limites</span></button>
            <div class="lim-meta-botoes">
                ${_limHtmlBotaoFolga()}
                <button type="button" class="lim-desfazer" data-lim-desfazer title="${_limEsc(_limEstado.passos.at(-1)?.rotulo || 'Desfazer')}" aria-label="Desfazer" ${_limEstado.passos.length ? '' : 'disabled'}>${ICONE_DESFAZER}<span class="lim-btn-txt">Desfazer</span></button>
                <button type="button" class="lim-salvar-topo" data-lim-salvar title="Salvar limites" aria-label="Salvar limites">${ICONE_DISQUETE}<span class="lim-btn-txt">Salvar</span></button>
            </div>
        </div>`;
}

/** Depois do gráfico do resumo: a linha do pedido e o resultado da proposta. */
function _limHtmlMeta() {
    return `<div class="lim-meta">${_limHtmlMetaLinha()}<div id="limMetaRes">${_limHtmlMetaRes()}</div></div>`;
}

/** Quanto sobra além do que você quer, depois de propor (0 sem proposta). */
function _limFolga(r) {
    const p = _limEstado.proposta;
    if (!p || !p.desejado) return 0;
    return Math.round(((r || _limResumo(_limLinhas())).livre - p.desejado) * 100) / 100;
}

const LIM_ETAPAS_FOLGA = 3;

/** Botão "Distribuir folga"; depois do 1º toque, "Distribuir folga N/3" (no celular "Folga N/3"), N = a etapa feita. Apagado sem folga (menos de R$ 10 além do pedido) ou depois da 3ª. */
function _limHtmlBotaoFolga(r) {
    const etapa = _limEstado.proposta?.etapa || 0;
    const ativo = etapa < LIM_ETAPAS_FOLGA && _limFolga(r) >= 10;
    const prox = Math.min(etapa + 1, LIM_ETAPAS_FOLGA);
    const dica = ['Etapa 1: cada categoria sobe até o 2º maior gasto dos últimos meses (uma margem de segurança)',
        'Etapa 2: cada categoria sobe até o maior gasto dos últimos meses',
        'Etapa 3: o resto da folga se reparte pela sugestão, até sobrar exatamente o que você quer'][prox - 1];
    // na barra fixa do celular só o ícone (e a etapa "2/3", depois do 1º toque); na linha de baixo do celular, "Folga 2/3"
    return `<button type="button" class="lim-folga" data-lim-folga title="${dica}" aria-label="Distribuir folga" ${ativo ? '' : 'disabled'}>${ICONE_FOLGA}<span class="lim-btn-txt"><span class="lim-folga-longo">Distribuir folga</span><span class="lim-folga-curto">Folga</span></span>${etapa ? `<span class="lim-folga-etapa">${etapa}/${LIM_ETAPAS_FOLGA}</span>` : ''}</button>`;
}

/** "Distribuir folga", em etapas pelo histórico: 1 = até o 2º maior gasto dos últimos meses, 2 = até o maior,
 *  3 = o resto, pela sugestão, até sobrar exatamente o pedido. Etapa sem nada a subir é pulada; cada uma vira um passo do Desfazer. */
function _limDistribuirFolga() {
    const p = _limEstado.proposta;
    if (!p || !p.desejado) return;
    const linhas = _limLinhas();
    const folga = _limFolga(_limResumo(linhas));
    let etapa = p.etapa || 0, novos = new Map();
    while (!novos.size && etapa < LIM_ETAPAS_FOLGA) {
        etapa++;
        if (etapa < LIM_ETAPAS_FOLGA) {
            novos = subirAteAlvos(linhas.map(l => {
                const alvos = _limEstado.historico ? alvosDoHistorico(_limEstado.historico.get(l.item.nome) || []) : null;
                return { id: l.item.linha, limite: l.limite, gasto: l.gasto, alvo: alvos ? (etapa === 1 ? alvos.seguranca : alvos.maximo) : 0 };
            }), folga);
        } else {
            novos = distribuirFolga(linhas.map(l => ({ id: l.item.linha, limite: l.limite, gasto: l.gasto, peso: l.sug ? l.sug.valor : l.limite })), folga);
        }
    }
    if (!novos.size) { mostrarNotificacao('Não há folga para distribuir', 'info'); return; }
    _limEstado.passos.push({
        rascunho: { ..._limEstado.rascunho }, proposta: { ...p, cortes: new Map(p.cortes), voltou: false },
        rotulo: p.etapa ? `Voltar para a etapa ${p.etapa}` : 'Voltar para a proposta, sem a folga distribuída',
    });
    novos.forEach((v, id) => { _limEstado.rascunho[id] = v; });
    Object.assign(p, { etapa, editada: false, voltou: false, cortes: new Map() });
    _limDesenhar();
}

/** O texto embaixo de "Propor limites". A sobra vem do resumo de agora (é o Livre do card), então acompanha os ajustes feitos à mão. */
function _limHtmlMetaRes(r) {
    const p = _limEstado.proposta;
    if (!p) return _limHtmlMetaPrevisao(r);
    if (!p.desejado) return p.html; // erro: não houve proposta
    const livre = (r || _limResumo(_limLinhas())).livre;
    const fmt = v => formatarMoeda(v);
    const msg = (classe, txt) => `<p class="lim-meta-msg lim-meta-msg--${classe}">${txt}</p>`;
    if (p.editada) {
        return livre >= p.desejado
            ? msg('ok', `Com os seus ajustes, sobram ${fmt(livre)} (você quer ${fmt(p.desejado)}). Confira e toque em Salvar limites.`)
            : msg('alerta', `Com os seus ajustes, sobram ${fmt(livre)}: faltam ${fmt(p.desejado - livre)} para os ${fmt(p.desejado)} que você quer.`);
    }
    const voltou = p.voltou ? (p.etapa ? `Voltou para a etapa ${p.etapa}. ` : 'Voltou para a proposta. ') : '';
    const sobra = livre - p.desejado >= 10
        ? `sobram ${fmt(livre)}, ${fmt(livre - p.desejado)} além do que você quer`
        : `sobram ${fmt(livre)} (você quer ${fmt(p.desejado)})`;
    if (p.etapa) {
        const oque = ['Margem de segurança: cada categoria subiu até o 2º maior gasto dos últimos meses',
            'Até o máximo: cada categoria subiu até o maior gasto dos últimos meses',
            'Folga distribuída: os limites passaram do seu histórico'][p.etapa - 1];
        return msg('ok', `${voltou}${oque}; ${sobra}. Confira e toque em Salvar limites.`);
    }
    if (p.cabe) return msg('ok', `${voltou}Cabe sem cortar: com as sugestões, ${sobra}. Confira e toque em Salvar limites.`);
    return p.html;
}

/** Sem proposta em andamento (inclusive depois de salvar): a meta e quanto sobra com os limites de agora, sempre à vista. */
function _limHtmlMetaPrevisao(r) {
    const desejado = _limMetaNum();
    if (!(desejado > 0)) return '';
    const livre = (r || _limResumo(_limLinhas())).livre;
    const fmt = v => formatarMoeda(v);
    const dif = Math.round((livre - desejado) * 100) / 100;
    const comoFica = Math.abs(dif) < 1 ? 'bem na meta' : dif > 0 ? `${fmt(dif)} acima da meta` : `faltam ${fmt(-dif)}`;
    return `<p class="lim-meta-msg lim-meta-msg--${dif > -1 ? 'ok' : 'alerta'}">Meta: sobrar ${fmt(desejado)} · com os limites de agora sobram ${fmt(livre)} (${comoFica}).</p>`;
}

/** Mexeu num limite depois de propor: os avisos de corte saem e o texto passa a mostrar quanto sobra com os ajustes. */
function _limPropostaEditada() {
    const p = _limEstado.proposta;
    if (!p || !p.desejado) { _limEstado.proposta = null; return; }
    p.editada = true;
    p.cortes = new Map();
    document.querySelectorAll('#limitesPagina .lim-corte').forEach(el => el.remove());
}

/** Propõe os limites para sobrar o valor digitado: base = a sugestão (ou o limite atual, se não há sugestão). */
function _limPropor() {
    const input = document.getElementById('limMeta');
    const desejado = input ? valorCampoParaNumero(input) : 0;
    if (!(desejado > 0)) { mostrarNotificacao('Digite quanto quer que sobre no mês', 'info'); input?.focus(); return; }
    const linhas = _limLinhas();
    const receita = _limResumo(linhas).receita;
    const itens = linhas.map(l => ({ id: l.item.linha, nome: l.item.nome, base: l.sug ? l.sug.valor : (l.limite > 0 ? l.limite : 0), gasto: l.gasto }));
    const semBase = Math.round(itens.filter(i => !(i.base > 0)).reduce((s, i) => s + i.gasto, 0) * 100) / 100;
    const res = proporLimites(itens, receita - desejado - semBase);
    const nome = id => itens.find(i => i.id === id)?.nome || '';
    const pct = f => `${Math.round(f * 100)}%`;
    const msg = (classe, txt) => `<p class="lim-meta-msg lim-meta-msg--${classe}">${txt}</p>`;
    const fmt = v => formatarMoeda(v);
    const semHist = semBase > 0 ? ` As categorias sem histórico já gastaram ${fmt(semBase)} neste mês.` : '';
    let html, cortes = new Map(), cabe = false;
    if (!res.ok && !(receita > 0)) {
        html = msg('erro', `Não há receita prevista em ${_limEsc(_limNomeMes(_limEstado.mes))}. Lance as receitas do mês para propor os limites.`);
    } else if (!res.ok && res.motivo === 'receita') {
        html = msg('erro', `A receita prevista (${fmt(receita)}) não deixa sobrar ${fmt(desejado)}.${semHist}`);
    } else if (!res.ok) {
        html = msg('erro', `Não dá para sobrar ${fmt(desejado)}: só o que já foi gasto neste mês soma ${fmt(res.minimo + semBase)}. O máximo que pode sobrar é ${fmt(Math.max(0, receita - semBase - res.minimo))}.`);
    } else {
        // propor de novo: o Desfazer volta ao de antes da 1ª proposta
        _limEstado.passos = _limEstado.passos.length ? [_limEstado.passos[0]] : [{ rascunho: { ..._limEstado.rascunho }, proposta: null, rotulo: 'Desfazer a proposta: os limites voltam ao que estavam' }];
        res.limites.forEach((v, id) => { _limEstado.rascunho[id] = v; });
        res.avisos.forEach(a => cortes.set(a.id, a.corte));
        if (res.corte <= 0) {
            cabe = true;
            html = msg('ok', `Cabe sem cortar: com as sugestões, sobram ${fmt(desejado + res.sobra)}. Confira e toque em Salvar limites.`);
        } else if (!res.avisos.length) {
            html = msg('ok', `Limites propostos com corte de ${pct(res.corte)} sobre o que você costuma gastar. Confira e toque em Salvar limites.`);
        } else {
            const lista = res.avisos.map(a => `${_limEsc(nome(a.id))} −${pct(a.corte)}`).join(', ');
            html = msg('alerta', `⚠️ Corte de ${pct(res.corte)} sobre o que você costuma gastar. Em ${res.avisos.length === 1 ? 'uma categoria' : `${res.avisos.length} categorias`} o corte passa de ${pct(CORTE_DIFICIL)} (${lista}): esses limites correm o risco de estourar.`);
        }
    }
    _limEstado.meta = input.value;
    _limEstado.proposta = { html, cortes, cabe, desejado: res.ok ? desejado : 0 };
    // propôs: o "quero que sobre" fica guardado (volta preenchido na próxima visita, no celular e no PC)
    if (res.ok) _limGuardarMeta(desejado).catch(e => { console.error('Erro ao guardar o "quero que sobre":', e); mostrarNotificacao('Não deu para guardar o "quero que sobre"', 'erro'); });
    _limDesenhar();
}

/** "Desfazer", um passo de cada vez: da etapa 3 volta à 2, depois à 1, à proposta e, por fim, ao que estava antes de propor
 *  (o que estava digitado e não salvo também volta). */
function _limDesfazerProposta() {
    const passo = _limEstado.passos.pop();
    if (!passo) return;
    _limEstado.rascunho = passo.rascunho;
    _limEstado.proposta = passo.proposta;
    if (passo.proposta) passo.proposta.voltou = true;
    _limDesenhar();
    mostrarNotificacao(passo.proposta ? (passo.proposta.etapa ? `De volta à etapa ${passo.proposta.etapa}` : 'De volta à proposta') : 'Proposta desfeita', 'info');
}

/** "sugestão: R$ X" embaixo do nome (some quando o limite já é esse). O title mostra o gasto de cada mês usado. */
function _limHtmlSugestao(l) {
    const corte = _limEstado.proposta?.cortes.get(l.item.linha);
    const aviso = corte ? `<span class="lim-corte" title="Corte sobre o que a categoria costuma gastar">corte de ${Math.round(corte * 100)}%: pode estourar</span>` : '';
    if (!l.sug || l.sug.valor === l.limite) return aviso ? `<span class="lim-sug-col">${aviso}</span>` : '';
    const meses = (_limEstado.historico.get(l.item.nome) || []).map(v => formatarMoeda(Math.max(0, v))).join(' · ');
    const titulo = `Mediana do gasto nos últimos ${l.sug.meses} meses (${meses}). Um mês fora do padrão não puxa o valor. Toque para usar.`;
    // à direita da coluna do nome, colada ao campo do limite
    return `<span class="lim-sug-col"><button type="button" class="lim-sug" data-lim-sug="${l.item.linha}" title="${_limEsc(titulo)}">sugestão: ${formatarMoeda(l.sug.valor)}</button>${aviso}</span>`;
}

function _limHtmlLinha(l, trancado) {
    const id = l.item.linha;
    const valor = l.limite > 0 ? formatarValorParaCampo(l.limite) : '';
    return `
        <div class="lim-linha${l.item.status !== 'Ativo' ? ' lim-linha--inativa' : ''}${l.limite > 0 ? '' : ' lim-linha--sem'}" data-lim-linha="${id}" style="--cor-lim:${corDoItemMenu(l.item)}">
            <div class="lim-nome-col"><button type="button" class="lim-nome" data-lim-abrir="${id}" aria-expanded="${_limEstado.aberta === id}" title="Ver os lançamentos de ${_limEsc(l.item.nome)} no mês"><span class="lim-seta" aria-hidden="true">${_limEstado.aberta === id ? '▾' : '▸'}</span> ${_limEsc(l.item.nome)}${l.item.status !== 'Ativo' ? ' <small>(inativa)</small>' : ''}</button>${trancado ? '' : _limHtmlSugestao(l)}</div>
            <div class="lim-campo"><span aria-hidden="true">R$</span><input type="text" inputmode="numeric" autocomplete="off" data-lim-id="${id}" value="${valor}" placeholder="sem limite" aria-label="Limite de ${_limEsc(l.item.nome)}" ${trancado ? 'disabled' : ''}></div>
            <div class="lim-uso" id="limUso-${id}">${_limHtmlUso(l)}</div>
        </div>${_limEstado.aberta === id ? _limHtmlLancamentos(l.item.nome) : ''}`;
}

/** "Tirar do limite" / "Voltar ao limite" num lançamento: grava fora_do_limite e refaz as contas (o lançamento segue no balanço). */
async function _limAlternarFora(id, btn) {
    const t = _limEstado.lancamentos.find(x => x.id === id);
    if (!t) return;
    const novo = btn ? !btn.checked : !t.foraDoLimite; // caixa marcada = conta no limite
    if (btn) btn.disabled = true;
    const { error } = await marcarForaDoLimiteAPI(id, novo);
    if (error) {
        console.error('Erro ao marcar fora do limite:', error);
        mostrarNotificacao('Erro ao mudar o lançamento', 'erro');
        if (btn) { btn.disabled = false; btn.checked = !t.foraDoLimite; }
        return;
    }
    t.foraDoLimite = novo;
    _limEstado.gasto = somarGastoPorCategoria(_limEstado.lancamentos);
    _limDesenhar();
    mostrarNotificacao(novo ? 'Fora do limite: segue no balanço e na despesa' : 'Voltou a contar no limite', 'sucesso');
    recarregarDados().then(atualizarUI); // a faixa do dashboard e o formulário de edição veem a mudança
}

/** Lançamentos da categoria no mês, pela data (mais recentes primeiro), 5 de cada vez: as despesas dela e as receitas
 *  com "Abate de" nela (Racha, Reembolso, Estorno). "A confirmar" ainda não conta no limite, então não entra. */
function _limLancamentosDe(nome) {
    return _limEstado.lancamentos
        .filter(t => !t.aConfirmar && ((t.tipo === 'saidas' && t.categoria === nome) || (t.tipo === 'entradas' && t.categoriaAbatida === nome)))
        .sort((a, b) => String(b.data).localeCompare(String(a.data)) || b.id - a.id);
}

function _limHtmlLancamentos(nome) {
    const lista = _limLancamentosDe(nome);
    if (!lista.length) return '<div class="lim-lancs"><p class="menu-hint">Nenhum lançamento nesta categoria no mês.</p></div>';
    const resto = lista.length - _limEstado.mostrar;
    return `<div class="lim-lancs transacoes-lista">
        ${lista.slice(0, _limEstado.mostrar).map(t => {
            // a categoria já é a da linha aberta: o chip dela some (o do "Abate de" também, na receita)
            const fora = t.tipo === 'saidas' && t.foraDoLimite;
            const card = gerarHTMLTransacao(t, t.tipo === 'entradas' ? 'entrada' : 'saida', {
                semCategoriaChip: t.tipo === 'saidas',
                semChipAbate: true,
                seloExtra: fora ? '<span class="lim-fora-chip">fora do limite</span>' : ''
            });
            // despesa: a caixa marcada conta no limite; desmarcada, é gasto pontual (segue no balanço e na despesa)
            const caixa = t.tipo === 'saidas'
                ? `<label class="pago-check lim-fora-check" title="${fora ? 'Fora do limite: marque para voltar a contar' : 'Conta no limite: desmarque se é gasto pontual (obra, conserto)'}"><input type="checkbox" data-lim-fora="${t.id}"${fora ? '' : ' checked'}${_limTrancado() ? ' disabled' : ''} aria-label="Conta no limite"></label>`
                : '<span class="lim-fora-check" aria-hidden="true"></span>';
            return `<div class="lim-lanc${fora ? ' lim-lanc--fora' : ''}">${caixa}${card}</div>`;
        }).join('')}
        ${resto > 0 ? `<button type="button" class="busca-ampla-btn" data-lim-mais>Carregar mais ${Math.min(5, resto)}</button>` : ''}
    </div>`;
}

/** Linhas em duas listas, com e sem limite. Com limite: primeiro as que passaram, depois as mais perto do limite (empate:
 *  quem gastou mais); sem limite: por gasto. A ordem fica guardada até salvar (ou reabrir a página): mexer num limite ou
 *  tirar um lançamento do limite não faz a linha pular de lugar no meio da edição. */
function _limOrdenar(linhas) {
    if (!_limEstado.ordem) {
        const com = linhas.filter(l => l.limite > 0).sort((a, b) =>
            (b.nivel === 'passou') - (a.nivel === 'passou') || (b.gasto / b.limite) - (a.gasto / a.limite) || b.gasto - a.gasto);
        const sem = linhas.filter(l => !(l.limite > 0)).sort((a, b) => b.gasto - a.gasto || String(a.item.nome).localeCompare(String(b.item.nome), 'pt-BR'));
        _limEstado.ordem = { com: com.map(l => l.item.linha), sem: sem.map(l => l.item.linha) };
        return { com, sem };
    }
    const { com: oc, sem: os } = _limEstado.ordem;
    const pos = l => { const i = oc.indexOf(l.item.linha); return i >= 0 ? i : 1e6; };
    const posSem = l => { const i = os.indexOf(l.item.linha); return i >= 0 ? i : 1e6; };
    // cada linha fica na lista e no lugar em que estava; uma que não existia entra no fim, pela regra de hoje
    const com = linhas.filter(l => oc.includes(l.item.linha) || (!os.includes(l.item.linha) && l.limite > 0)).sort((a, b) => pos(a) - pos(b));
    const sem = linhas.filter(l => !com.includes(l)).sort((a, b) => posSem(a) - posSem(b));
    return { com, sem };
}

function _limDesenhar() {
    const sec = document.getElementById('limitesPagina');
    if (!sec || !_limEstado.itens) return;
    const trancado = _limTrancado();
    const linhas = _limLinhas();
    const { com, sem } = _limOrdenar(linhas);
    const r = _limResumo(linhas);
    const mesNome = _limNomeMes(_limEstado.mes);
    const semSug = sem.filter(l => !(l.limite > 0) && l.sug).length; // na lista "sem limite" pode haver uma que ganhou limite (a ordem só muda ao salvar)
    sec.innerHTML = `
        ${_limHtmlTopo(true)}
        <div class="lim-pagina">
            <div id="limResumo">${_limHtmlResumo(r)}</div>
            ${trancado ? '' : _limHtmlMeta()}
            ${trancado ? `<p class="lim-aviso">🔒 ${_limEsc(mesNome.charAt(0).toUpperCase() + mesNome.slice(1))} já passou: os limites ficam como estavam. Para mudar, vá para este mês ou um próximo.</p>` : ''}
            <div class="lim-lista">
                ${com.length ? com.map(l => _limHtmlLinha(l, trancado)).join('') : '<p class="menu-hint">Nenhuma categoria com limite neste mês. Digite um valor abaixo para começar.</p>'}
                ${sem.length ? `<div class="lim-sem-cab"><p class="cat-subtitulo">Sem limite · <span id="limSemTotal">${formatarMoeda(r.semLimite)}</span> gasto</p>${trancado || !semSug ? '' : `<button type="button" class="lim-usar-sug" data-lim-usar-sug>Preencher ${semSug === 1 ? 'a categoria' : `as ${semSug}`} com a sugestão</button>`}</div>${sem.map(l => _limHtmlLinha(l, trancado)).join('')}` : ''}
            </div>
            <p class="lim-nota">${trancado ? '' : `Mudar um limite vale de ${_limEsc(mesNome)} em diante; os meses anteriores não mudam. A sugestão é a mediana do gasto nos últimos ${LIM_MESES_SUGESTAO} meses: um mês fora do padrão (uma obra, a compra do ano) não puxa o valor.`}</p>
        </div>`;
    _limChecarMetaFixa(); // redesenhou já rolada: a cópia da barra fixa aparece (ou não) na hora
}

/** Digitando num limite: atualiza a linha e o resumo, sem redesenhar a lista (o foco fica no campo). */
function _limDigitou(input) {
    mascaraValorMoeda(input);
    const id = Number(input.dataset.limId);
    _limEstado.rascunho[id] = valorCampoParaNumero(input) || null;
    if (_limEstado.passos.length) { // mexeu num limite à mão: o Desfazer não apaga o que você digitou
        _limEstado.passos = [];
        document.querySelectorAll('#limitesPagina [data-lim-desfazer]').forEach(b => { b.disabled = true; }); // o de baixo e o da barra fixa
    }
    if (_limEstado.proposta) _limPropostaEditada();
    const linhas = _limLinhas();
    const l = linhas.find(x => x.item.linha === id);
    if (l) {
        const uso = document.getElementById(`limUso-${id}`); if (uso) uso.innerHTML = _limHtmlUso(l);
        input.closest('.lim-linha')?.classList.toggle('lim-linha--sem', !(l.limite > 0)); // digitou um valor: volta ao layout com a barra
    }
    const r = _limResumo(linhas);
    const res = document.getElementById('limResumo'); if (res) res.innerHTML = _limHtmlResumo(r);
    const semTot = document.getElementById('limSemTotal'); if (semTot) semTot.textContent = formatarMoeda(r.semLimite);
    const metaRes = document.getElementById('limMetaRes'); if (metaRes) metaRes.innerHTML = _limHtmlMetaRes(r);
    document.querySelectorAll('#limitesPagina [data-lim-folga]').forEach(b => { b.outerHTML = _limHtmlBotaoFolga(r); });
}

async function _limSalvar() {
    const mes = _limEstado.mes;
    const mudancas = (_limEstado.itens || []).filter(item => item.linha in _limEstado.rascunho
        && (_limEstado.rascunho[item.linha] || null) !== limiteNoMes(item.limites, mes));
    const metaMudou = !_limTrancado() && Math.round(_limMetaNum() * 100) !== Math.round(_limMetaSalva() * 100);
    if (!mudancas.length && !metaMudou) { mostrarNotificacao('Nenhum limite mudou', 'info'); return; }
    const btns = document.querySelectorAll('#limitesPagina [data-lim-salvar]'); // o da barra fixa do topo
    btns.forEach(b => { b.disabled = true; });
    if (!mudancas.length) { // só o "quero que sobre" mudou
        try {
            await _limGuardarMeta(_limMetaNum());
            mostrarNotificacao(_limMetaNum() > 0 ? '"Quero que sobre" guardado' : '"Quero que sobre" apagado', 'sucesso');
            _limEstado.proposta = null;
            _limDesenhar();
        } catch (error) {
            console.error('Erro ao guardar o "quero que sobre":', error);
            mostrarNotificacao('Erro ao guardar o "quero que sobre"', 'erro');
        }
        btns.forEach(b => { b.disabled = false; });
        return;
    }
    try {
        if (metaMudou) await _limGuardarMeta(_limMetaNum());
        for (const item of mudancas) {
            const limites = definirLimiteDesde(item.limites, mes, _limEstado.rascunho[item.linha]);
            const { error } = await sb.from('menu_itens').update({ limites }).eq('id', item.linha);
            if (error) throw error;
        }
        mostrarNotificacao(mudancas.length === 1 ? 'Limite salvo' : `${mudancas.length} limites salvos`, 'sucesso');
        _limEstado.rascunho = {};
        _limEstado.proposta = null;
        _limEstado.passos = [];
        _limEstado.ordem = null; // salvou: agora ordena pelos limites novos
        if (typeof menusAtual !== 'undefined') menusAtual = null; // Configurações recarrega com os limites novos
        await carregarMenus();   // a faixa do dashboard e o resto do app passam a ver os limites novos
        atualizarUI();           // redesenha a faixa e, com esta página aberta, a própria página (abrirLimites)
    } catch (error) {
        console.error('Erro ao salvar limites:', error);
        mostrarNotificacao('Erro ao salvar os limites', 'erro');
        btns.forEach(b => { b.disabled = false; });
    }
}

let _limLigado = false;
function iniciarLimites() {
    if (_limLigado) return;
    _limLigado = true;
    const sec = document.getElementById('limitesPagina');
    sec.addEventListener('input', e => {
        if (e.target.dataset.limId) _limDigitou(e.target);
        else if ('limMeta' in e.target.dataset) {
            mascaraValorMoeda(e.target); _limEstado.meta = e.target.value;
            sec.querySelectorAll('[data-lim-meta]').forEach(i => { if (i !== e.target) i.value = e.target.value; }); // o da barra fixa e o de baixo
            if (!_limEstado.proposta) { const res = document.getElementById('limMetaRes'); if (res) res.innerHTML = _limHtmlMetaRes(); } // a previsão acompanha o que se digita
        }
    });
    // ao rolar o topo do app encolhe (com transição) e a barra fixa desce junto: confere de novo no fim
    let tm = 0;
    const checar = () => { requestAnimationFrame(_limChecarMetaFixa); clearTimeout(tm); tm = setTimeout(_limChecarMetaFixa, 350); };
    window.addEventListener('scroll', checar, { passive: true });
    window.addEventListener('resize', checar, { passive: true });
    sec.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        if (e.target.dataset.limId) { e.preventDefault(); _limSalvar(); }
        else if ('limMeta' in e.target.dataset) { e.preventDefault(); _limPropor(); }
    });
    sec.addEventListener('click', e => {
        if (e.target.closest('[data-lim-salvar]')) return _limSalvar();
        if (e.target.closest('[data-lim-propor]')) return _limPropor();
        if (e.target.closest('[data-lim-desfazer]')) return _limDesfazerProposta();
        if (e.target.closest('[data-lim-folga]')) return _limDistribuirFolga();
        const sug = e.target.closest('[data-lim-sug]');
        if (sug) {
            const l = _limLinhas().find(x => x.item.linha === Number(sug.dataset.limSug));
            const input = sec.querySelector(`[data-lim-id="${sug.dataset.limSug}"]`);
            if (l?.sug && input) { input.value = formatarValorParaCampo(l.sug.valor); _limDigitou(input); sug.remove(); }
            return;
        }
        if (e.target.closest('[data-lim-usar-sug]')) {
            _limLinhas().filter(l => !(l.limite > 0) && l.sug).forEach(l => { _limEstado.rascunho[l.item.linha] = l.sug.valor; }); _limEstado.passos = []; // mudança à mão: o Desfazer não a apaga
            if (_limEstado.proposta) _limPropostaEditada();
            return _limDesenhar();
        }
        // a linha toda abre/fecha os lançamentos (menos o campo do limite e a sugestão)
        const linhaEl = e.target.closest('[data-lim-linha]');
        const abrir = e.target.closest('[data-lim-abrir]') || (linhaEl && !e.target.closest('.lim-campo') ? linhaEl : null);
        if (abrir) {
            const id = Number(abrir.dataset.limAbrir ?? abrir.dataset.limLinha);
            _limEstado.aberta = _limEstado.aberta === id ? null : id;
            _limEstado.mostrar = 5;
            _transacoesExtra = _limEstado.lancamentos; // editar/excluir (js/ui.js) acham o lançamento mesmo de outra fatura
            return _limDesenhar();
        }
        if (e.target.closest('[data-lim-mais]')) { _limEstado.mostrar += 5; return _limDesenhar(); }
        const fora = e.target.closest('input[data-lim-fora]');
        if (fora) return _limAlternarFora(Number(fora.dataset.limFora), fora);
        if (e.target.closest('.lim-fora-check')) return; // o rótulo da caixa não abre nada
        if (e.target.closest('.lim-lancs')) onListaTransacaoClick(e);
    });
}
