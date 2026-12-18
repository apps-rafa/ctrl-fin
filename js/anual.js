/**
 * VISÃO ANUAL — página própria (#anual, botão 📈 do cabeçalho) pra comparar e
 * acompanhar mês a mês os gastos (ou receitas) do ano, por categoria ou por
 * forma de pagamento. Ao abrir, esconde o resto do app (classe body.modo-anual);
 * clicar no botão de novo volta ao normal.
 *
 * - O gráfico é a primeira linha da própria tabela (barras empilhadas, uma cor
 *   por categoria/forma), então cada barra fica exatamente sobre o seu mês.
 * - Meses passados sem nenhum lançamento não aparecem.
 * - Filtro por uma categoria/forma, comparação entre DOIS MESES e foco num mês
 *   (tocar no nome do mês destaca aquele mês nos cartões, no gráfico e na tabela).
 * Mesma regra do dashboard: receita com forma "Crédito" é estorno/reembolso e
 * abate a despesa desse cartão.
 * (A comparação ano x ano existiu na 1ª versão — PR #248 — e foi tirada da tela.)
 */

const MESES_ANUAL = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MESES_ANUAL_LONGO = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const estadoAnual = {
    ano: new Date().getFullYear(),
    agrupar: 'categoria', // 'categoria' | 'metodo'
    filtro: '',           // nome de uma linha (categoria/forma) ou '' = todas
    filtroTipo: '',       // 'saidas' | 'entradas': de qual lado é o filtro (despesa e receita têm menus separados)
    cmp: { ativo: false, a: null, b: null }, // comparação de dois meses (0-11)
    porAno: {},           // ano -> transações
    foco: null,           // mês (0-11) em foco ao tocar no cabeçalho; null = ano todo
    carregando: false,
    rolarPara: null,      // rolagem a devolver depois de editar um lançamento daqui
    zoomH: 1,             // zoom do gráfico horizontal (ver ZOOM_GRAFICO_H)
    secAberta: { saidas: false, entradas: false }, // blocos DESPESAS/RECEITAS da tabela: nascem recolhidos (o total e a variação ficam sempre à vista)
};

/** Transações do ano (ver transacoesDoAnoAPI em api.js), SEM as ocorrências "a confirmar": a Visão anual só conta o que foi confirmado. */
const _buscarTransacoesDoAno = ano => transacoesDoAnoAPI(ano).then(linhas => linhas.filter(t => !t.a_confirmar));

const _brl0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const _brl2 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const _anualOculto = () => typeof valoresOcultos !== 'undefined' && valoresOcultos;
const _fmtCel = v => (_anualOculto() ? '••' : _brl0.format(Math.round(v)));
const _fmtMoeda = v => (_anualOculto() ? 'R$ ••••' : _brl2.format(v));
const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "PIX Mercado pago" e "PIX" são a mesma forma (tudo é PIX). */
function _chaveMetodoAnual(m) {
    const s = String(m || '').trim();
    if (!s) return '(sem forma)';
    return /^pix(\s|$)/i.test(s) ? 'PIX' : s;
}

/** {linhas:[{nome, meses:[12], total}], temEstorno} do ano, com o tipo/agrupamento atuais. */
function _calcularAno(linhas, tipo) {
    const { agrupar } = estadoAnual;
    const metodos = (estadoApp.menus && estadoApp.menus.metodos) || [];
    const rotulosCredito = new Set(metodos
        .filter(m => m.metodoKind === 'Crédito')
        .map(m => (rotuloMetodo(m))));
    const mapa = new Map();
    const somar = (nome, mes, valor) => {
        if (!mapa.has(nome)) mapa.set(nome, Array(12).fill(0));
        mapa.get(nome)[mes] += valor;
    };
    let temEstorno = false;
    for (const t of linhas || []) {
        const mes = parseInt(String(t.competencia).slice(5, 7), 10) - 1;
        if (!(mes >= 0 && mes < 12)) continue;
        const valor = Number(t.valor) || 0;
        const estorno = t.tipo === 'entradas' && rotulosCredito.has(t.metodo);
        const nomeLinha = agrupar === 'categoria' ? (t.categoria || '(sem categoria)') : _chaveMetodoAnual(t.metodo);
        // Por categoria, Racha/Reembolso/Estorno com "Abate de" descontam da despesa escolhida (valor líquido) e saem
        // das receitas: o saldo do mês não muda. Por forma de pagamento, nada muda (o dinheiro entrou por aquela forma).
        const abatida = agrupar === 'categoria' && t.tipo === 'entradas' && t.categoria_abatida;
        if (abatida) {
            if (tipo === 'saidas') somar(abatida, mes, -valor);
            continue;
        }
        if (tipo === 'saidas') {
            if (t.tipo === 'saidas') somar(nomeLinha, mes, valor);
            else if (estorno) {
                temEstorno = true;
                // Estorno abate a fatura do cartão (por forma) ou vira uma linha própria (por categoria)
                somar(agrupar === 'categoria' ? '(−) Estornos no cartão' : _chaveMetodoAnual(t.metodo), mes, -valor);
            }
        } else if (t.tipo === 'entradas' && !estorno) {
            somar(nomeLinha, mes, valor);
        }
    }
    const lista = [...mapa.entries()].map(([nome, meses]) => ({ nome, meses, total: meses.reduce((a, b) => a + b, 0) }))
        .filter(l => l.meses.some(v => Math.abs(v) > 0.004))
        .sort((a, b) => (a.nome.startsWith('(−)') ? 1 : 0) - (b.nome.startsWith('(−)') ? 1 : 0) || b.total - a.total);
    return { linhas: lista, temEstorno };
}

/** Aplica o filtro (uma linha só) e soma os totais mensais. */
function _visao(ano, tipo) {
    const base = _calcularAno(estadoAnual.porAno[ano], tipo);
    // Com filtro, só o lado dele (despesa ou receita) aparece
    let linhas = !estadoAnual.filtro ? base.linhas : (estadoAnual.filtroTipo === tipo ? base.linhas.filter(l => l.nome === estadoAnual.filtro) : []);
    // Ordem: maior total do ano primeiro; com um mês em foco, o maior valor daquele mês primeiro
    const foco = estadoAnual.foco;
    if (foco !== null && foco !== undefined) {
        linhas = [...linhas].sort((a, b) => (a.nome.startsWith('(−)') ? 1 : 0) - (b.nome.startsWith('(−)') ? 1 : 0) || b.meses[foco] - a.meses[foco] || b.total - a.total);
    }
    const totais = Array(12).fill(0);
    linhas.forEach(l => l.meses.forEach((v, i) => { totais[i] += v; }));
    return { todas: base.linhas, linhas, totais, temEstorno: base.temEstorno };
}

/** Lançamentos individuais (não agregados) que batem com o filtro atual —
 *  vira o "extrato" mostrado abaixo da tabela: com um mês em foco, só os
 *  daquele mês; sem foco, o ano inteiro. Mesma regra de estorno do
 *  _calcularAno: não entra na lista (ele abate a fatura do cartão, não é
 *  um lançamento "da forma/categoria" em si). */
function _transacoesDoFiltro(ano) {
    if (!estadoAnual.filtro) return [];
    const { agrupar, foco } = estadoAnual;
    const metodos = (estadoApp.menus && estadoApp.menus.metodos) || [];
    const rotulosCredito = new Set(metodos
        .filter(m => m.metodoKind === 'Crédito')
        .map(m => (rotuloMetodo(m))));
    const itens = [];
    for (const t of estadoAnual.porAno[ano] || []) {
        const mes = parseInt(String(t.competencia).slice(5, 7), 10) - 1;
        if (!(mes >= 0 && mes < 12)) continue;
        if (foco !== null && foco !== undefined && mes !== foco) continue;
        const nomeLinha = agrupar === 'categoria' ? (t.categoria || '(sem categoria)') : _chaveMetodoAnual(t.metodo);
        // por categoria: o que tem "Abate de" aparece no extrato da despesa abatida (com +), não no da receita
        if (agrupar === 'categoria' && t.tipo === 'entradas' && t.categoria_abatida) {
            if (estadoAnual.filtroTipo === 'saidas' && t.categoria_abatida === estadoAnual.filtro)
                itens.push({ ...t, categoriaAbatida: t.categoria_abatida, tipoUI: 'entrada', comChipCategoria: true }); // chips "Reembolso" + "Saúde"
            continue;
        }
        if (nomeLinha !== estadoAnual.filtro) continue;
        if (t.tipo !== estadoAnual.filtroTipo) continue;
        const estorno = t.tipo === 'entradas' && rotulosCredito.has(t.metodo);
        if (estorno) continue;
        itens.push({ ...t, tipoUI: t.tipo === 'entradas' ? 'entrada' : 'saida' });
    }
    return itens.sort((a, b) => String(b.data).localeCompare(String(a.data)));
}

/** Extrato (grupo colapsável, igual aos das outras abas) com os lançamentos
 *  individuais do filtro escolhido — só aparece com um filtro ativo. O
 *  chip da própria dimensão do filtro (categoria ou forma) some de cada
 *  linha, já que é igual em todo mundo aqui (mesma ideia do "sem chip
 *  redundante" das outras listas). Total sem máscara do "olho": gerarHTMLTransacao
 *  (dos itens abaixo) nunca mascara valor nenhum, igual em toda lista do
 *  app fora do dashboard — misturar um total mascarado com linhas
 *  reveladas embaixo dele seria pior que não mascarar nada aqui. */
function _renderExtratoFiltro(ano) {
    if (!estadoAnual.filtro || typeof gerarHTMLTransacao !== 'function') return '';
    const itens = _transacoesDoFiltro(ano);
    if (!itens.length) return '';
    const tipoUI = estadoAnual.filtroTipo === 'entradas' ? 'entrada' : 'saida';
    const { foco, agrupar } = estadoAnual;
    const periodo = foco !== null && foco !== undefined ? MESES_ANUAL_LONGO[foco] : String(ano);
    // Somas com sinal: no extrato de uma despesa, o que tem "Abate de" (receita) desconta — bate com a tabela
    const valorSinal = t => (estadoAnual.filtroTipo === 'saidas' && t.tipo === 'entradas' ? -1 : 1) * Math.abs(Number(t.valor) || 0);
    const totalAbs = itens.reduce((a, t) => a + valorSinal(t), 0);
    const cor = _corDoNomeAnual(estadoAnual.filtro, estadoAnual.filtroTipo);
    const opts = agrupar === 'categoria' ? { semCategoriaChip: true } : { semMetodoChip: true };
    _transacoesExtra = itens; // editar/excluir (js/ui.js) procuram o lançamento aqui, pois ele pode ser de qualquer mês
    // Um subgrupo por mês (mais recente primeiro), cada um com o funil de sempre (forma de pagamento ao ver por categoria,
    // categoria ao ver por forma — só quando há mais de uma opção) e 5 itens por vez ("Carregar mais N").
    // Aberto/fechado de cada mês (e dos subgrupos de dentro) sobrevive ao redesenho.
    const abertos = {}, abertosSub = {};
    document.querySelectorAll('#anualConteudo .anual-extrato details[data-mes]').forEach(d => {
        abertos[d.dataset.mes] = d.open;
        abertosSub[d.dataset.mes] = {};
        d.querySelectorAll('details.subgrupo').forEach(x => { abertosSub[d.dataset.mes][x.dataset.nome] = x.open; });
    });
    const grupoAberto = document.querySelector('#anualConteudo .anual-extrato');
    const porMes = new Map();
    itens.forEach(t => { const m = parseInt(String(t.competencia).slice(5, 7), 10) - 1; if (!porMes.has(m)) porMes.set(m, []); porMes.get(m).push(t); });
    const mesesOrdem = [...porMes.keys()].sort((a, b) => b - a);
    const corpo = mesesOrdem.map(m => {
        const lista = porMes.get(m);
        const tot = lista.reduce((a, t) => a + valorSinal(t), 0);
        const chave = `${ano}|${estadoAnual.filtro}|${m}`;
        const aberto = !!abertos[m]; // nenhum grupo nasce aberto
        return `
        <details class="subgrupo" data-mes="${m}" data-nome="mes-${m}" style="--cor-rec:${cor}" ${aberto ? 'open' : ''}>
          <summary class="subgrupo-cab">
            <span class="subgrupo-nome">${MESES_ANUAL_LONGO[m]}</span>
            <span class="subgrupo-espaco"></span>
            <span class="subgrupo-contagem">${lista.length}</span>
            <span class="subgrupo-total"><span class="tot-valor">${formatarMoeda(tot)}</span></span>
          </summary>
          ${_barraGrupo(_renderOrganizadorInline(tipoUI, agrupar, chave, tipoUI === 'saida', lista))}
          ${_corpoGrupoComSubmodo(lista, tipoUI, agrupar, chave, tipoUI === 'saida', abertosSub[m] || {}, opts)}
        </details>`;
    }).join('');
    return `
    <details class="rec-grupo anual-extrato" data-nome="extrato" style="--cor-rec:${cor}" ${grupoAberto && grupoAberto.open ? 'open' : ''}>
      <summary>
        <span class="rec-grupo-nome">${_esc(estadoAnual.filtro)} — ${_esc(periodo)}</span>
        <span class="rec-grupo-espaco"></span>
        <span class="rec-grupo-contagem">${itens.length}</span>
        <span class="rec-grupo-total"><span class="tot-valor">${formatarMoeda(totalAbs)}</span></span>
      </summary>
      <div class="rec-grupo-itens">${corpo}</div>
    </details>`;
}

function _corDoNomeAnual(nome, tipo) {
    if (estadoAnual.agrupar === 'categoria') return corDaCategoria(nome, tipo);
    const cores = (estadoApp.menus && estadoApp.menus.cores) || {};
    const mapa = estadoAnual.agrupar === 'categoria' ? cores.categoria : cores.metodo;
    return (mapa && mapa[nome]) || (corPadraoChip(nome));
}

function _pct(atual, anterior) {
    return anterior ? ((atual - anterior) / Math.abs(anterior)) * 100 : null;
}
const _fmtPct = p => (p === null ? '–' : `${p > 0 ? '+' : ''}${p.toFixed(0)}%`);

/** Meses que aparecem: os que têm lançamento + os de hoje em diante (planejamento). */
function _mesesVisiveis(conjuntos, ano) {
    const hoje = new Date();
    const futuroDesde = ano > hoje.getFullYear() ? 0 : (ano === hoje.getFullYear() ? hoje.getMonth() : 12);
    return MESES_ANUAL.map((_, i) => i).filter(i => i >= futuroDesde || conjuntos.some(c => c.some(l => Math.abs(l.meses[i]) > 0.004)));
}

/** Trecho do BALANÇO num gráfico: sem cor, contorno pontilhado, completando a barra menor até a maior (sobra no fim da
 *  despesa; déficit no fim da receita). O tamanho é a diferença entre as barras; o valor e o % são os do Balanço real
 *  (receitas − despesas, estornos inclusos), com o % sobre a receita do mês. Com filtro ativo não aparece (só há um lado).
 *  `largura` = % da barra que o trecho ocupa (decide se cabe o texto, como nos outros trechos); 0 = sem texto. */
function _segBalanco(i, extra, balanco, receita, comTexto) {
    if (estadoAnual.filtro || extra < 0.005) return '';
    const pct = receita > 0 ? balanco / receita * 100 : null;
    const pctTxt = pct === null ? '' : `${pct < 0 ? '−' : ''}${Math.abs(Math.round(pct))}%`;
    const valor = `${balanco > 0 ? '+' : ''}${_fmtMoeda(balanco)}`;
    const titulo = `Balanço de ${MESES_ANUAL_LONGO[i]}: ${valor}${pct === null ? '' : ` (${pctTxt} da receita)`}`;
    const txt = comTexto ? _textosSeg(pctTxt, `Balanço ${pctTxt}`, `Balanço ${pctTxt} · ${valor}`) : '';
    return `<span class="seg seg-balanco" style="flex:${extra}" title="${titulo}">${txt}</span>`;
}

/** Três versões do texto de um trecho do gráfico horizontal; o CSS (container query na largura do próprio trecho)
 *  mostra a que cabe: nada → "50%" → "Casa 50%" → "Casa 50% · R$ 1.312". Assim, ao dar zoom, os textos aparecem sozinhos. */
function _textosSeg(curto, medio, longo) {
    return `<span class="seg-txt t1">${curto}</span><span class="seg-txt t2">${medio}</span><span class="seg-txt t3">${longo}</span>`;
}

/** Zoom do gráfico horizontal: 1 = cabe na largura; acima disso as barras crescem dentro de uma faixa com rolagem. */
const ZOOM_GRAFICO_H = [1, 1.5, 2, 3, 4, 6, 8];

/** Linha do gráfico (1ª linha da tabela): DUAS barras por mês — receita (esquerda) e despesa
 *  (direita) — cada uma empilhada com uma cor por categoria/forma, na mesma escala. */
function _linhaGrafico(linhasR, linhasD, meses, mesAtual, dim = () => '') {
    const soma = (linhas, i) => linhas.filter(l => !l.nome.startsWith('(−)')).reduce((a, l) => a + Math.max(0, l.meses[i]), 0);
    const max = Math.max(...meses.flatMap(i => [soma(linhasR, i), soma(linhasD, i)]), 1);
    const ALTURA = 130;
    const totalReal = (linhas, i) => linhas.reduce((a, l) => a + l.meses[i], 0); // com estornos (linhas "(−)")
    const barra = (linhas, i, classe, rotulo) => {
        const positivos = linhas.filter(l => !l.nome.startsWith('(−)') && l.meses[i] > 0.004)
            .sort((a, b) => b.meses[i] - a.meses[i]); // maior valor do mês na base da barra
        const total = soma(linhas, i);
        // Balanço: a barra menor ganha o trecho pontilhado até a altura da maior (fica no topo dela)
        const outro = classe === 'rec' ? soma(linhasD, i) : soma(linhasR, i);
        const extra = outro > total ? outro - total : 0;
        const h = total + extra > 0 ? Math.max(4, ((total + extra) / max) * ALTURA) : 0;
        const segs = positivos.map(l => `<span class="seg" style="flex:${l.meses[i]};background:${_corDoNomeAnual(l.nome, classe === 'rec' ? 'entradas' : 'saidas')}" title="${rotulo} · ${_esc(l.nome)} · ${MESES_ANUAL_LONGO[i]}: ${_fmtMoeda(l.meses[i])} (${Math.round(l.meses[i] / total * 100)}%)"></span>`).join('')
            + _segBalanco(i, extra, totalReal(linhasR, i) - totalReal(linhasD, i), totalReal(linhasR, i), 0);
        return `<div class="barra ${classe}" style="height:${h.toFixed(0)}px" title="${rotulo} de ${MESES_ANUAL_LONGO[i]}: ${_fmtMoeda(total)}">${segs}</div>`;
    };
    const cels = meses.map(i => `<td class="grafico-cel${i === mesAtual ? ' atual' : ''}${dim(i)}"><div class="par">${barra(linhasR, i, 'rec', 'Receita')}${barra(linhasD, i, 'desp', 'Despesa')}</div></td>`).join('');
    return `<tr class="grafico-linha"><th class="anual-nome grafico-rot"></th>${cels}<td class="grafico-cel"></td></tr>`;
}

/** Gráfico HORIZONTAL (mês em foco ou comparação de 2 meses): uma barra por mês e tipo (receita / despesa), na mesma escala, ocupando a largura toda;
 *  cada barra é empilhada por categoria/forma (maior primeiro), com o % escrito nos trechos largos. */
function _graficoHorizontal(vR, vD, mesesSel) {
    const positivos = (v, i) => v.linhas.filter(l => !l.nome.startsWith('(−)') && l.meses[i] > 0.004).sort((a, b) => b.meses[i] - a.meses[i]);
    const barras = [];
    // Agrupado por tipo: primeiro as receitas de cada mês, depois as despesas (e não receita/despesa/receita/despesa)
    mesesSel.forEach(i => barras.push({ i, tipo: 'entradas', classe: 'rec', rot: 'Receita', linhas: positivos(vR, i) }));
    mesesSel.forEach(i => barras.push({ i, tipo: 'saidas', classe: 'desp', rot: 'Despesa', linhas: positivos(vD, i) }));
    barras.forEach(b => { b.total = b.linhas.reduce((a, l) => a + l.meses[b.i], 0); });
    // Balanço: a barra menor do mês ganha o trecho pontilhado até o tamanho da maior
    barras.forEach(b => { const par = barras.find(x => x.i === b.i && x !== b); b.extra = par && par.total > b.total ? par.total - b.total : 0; });
    const totalReal = (v, i) => v.linhas.reduce((a, l) => a + l.meses[i], 0); // com estornos (linhas "(−)")
    const max = Math.max(...barras.map(b => b.total + b.extra), 1);
    const varios = mesesSel.length > 1;
    // Três colunas: nomes (fixos) | trilhos das barras (rolam juntos quando há zoom) | totais (fixos)
    const rots = [], trilhos = [], totais = [];
    barras.forEach(b => {
        const segs = b.linhas.map(l => {
            const pct = b.total ? l.meses[b.i] / b.total * 100 : 0;
            const p = `${Math.round(pct)}%`;
            const txt = _textosSeg(p, `${_esc(abreviarCategoria(l.nome))} ${p}`, `${_esc(l.nome)} ${p} · ${_fmtMoeda(l.meses[b.i])}`);
            return `<span class="seg" style="flex:${l.meses[b.i]};background:${_corDoNomeAnual(l.nome, b.tipo)}" title="${b.rot} · ${_esc(l.nome)} · ${MESES_ANUAL_LONGO[b.i]}: ${_fmtMoeda(l.meses[b.i])} (${p})">${txt}</span>`;
        }).join('') + _segBalanco(b.i, b.extra, totalReal(vR, b.i) - totalReal(vD, b.i), totalReal(vR, b.i), true);
        const larg = b.total + b.extra > 0 ? Math.max(2, (b.total + b.extra) / max * 100) : 0;
        rots.push(`<span class="gh-rot ${b.classe}">${varios ? `<b>${MESES_ANUAL[b.i]}</b> ` : ''}${b.rot}</span>`);
        trilhos.push(`<div class="gh-trilho ${b.classe}"><div class="gh-barra" style="width:${larg.toFixed(1)}%">${segs}</div></div>`);
        totais.push(`<span class="gh-total ${b.classe}">${_fmtMoeda(b.total)}</span>`);
    });
    const z = estadoAnual.zoomH || 1;
    const nivel = ZOOM_GRAFICO_H.indexOf(z);
    const controles = `
        <div class="gh-zoom" role="group" aria-label="Tamanho do gráfico">
            <button type="button" class="anual-toggle" data-anual-zoom="-1" title="Diminuir" aria-label="Diminuir o gráfico"${nivel <= 0 ? ' disabled' : ''}>−</button>
            <button type="button" class="anual-toggle" data-anual-zoom="1" title="Aumentar" aria-label="Aumentar o gráfico"${nivel >= ZOOM_GRAFICO_H.length - 1 ? ' disabled' : ''}>+</button>
            <button type="button" class="anual-toggle" data-anual-zoom="0" title="Tamanho original" aria-label="Voltar ao tamanho original"${z === 1 ? ' disabled' : ''}>↺</button>
        </div>`;
    return `<div class="anual-bloco anual-grafico-h">${controles}
        <div class="gh-corpo" role="img" aria-label="Gráfico de receitas e despesas">
            <div class="gh-col">${rots.join('')}</div>
            <div class="gh-rolagem"><div class="gh-pista" style="width:${z * 100}%">${trilhos.join('')}</div></div>
            <div class="gh-col">${totais.join('')}</div>
        </div></div>`;
}

/** + / − / ↺ do gráfico horizontal: muda só a largura da faixa das barras (a página não é redesenhada) e mantém
 *  no meio da tela o ponto que estava no meio. */
function _zoomGraficoH(passo) {
    const atual = estadoAnual.zoomH || 1;
    const i = ZOOM_GRAFICO_H.indexOf(atual);
    const novo = passo === 0 ? 1 : ZOOM_GRAFICO_H[Math.min(ZOOM_GRAFICO_H.length - 1, Math.max(0, i + passo))];
    if (novo === atual) return;
    estadoAnual.zoomH = novo;
    document.querySelectorAll('#anual .anual-grafico-h').forEach(g => {
        const rol = g.querySelector('.gh-rolagem'), pista = g.querySelector('.gh-pista');
        if (!rol || !pista) return;
        const meio = (rol.scrollLeft + rol.clientWidth / 2) / (rol.scrollWidth || 1);
        pista.style.width = `${novo * 100}%`;
        rol.scrollLeft = Math.max(0, meio * rol.scrollWidth - rol.clientWidth / 2);
        const nivel = ZOOM_GRAFICO_H.indexOf(novo);
        g.querySelector('[data-anual-zoom="-1"]').disabled = nivel <= 0;
        g.querySelector('[data-anual-zoom="1"]').disabled = nivel >= ZOOM_GRAFICO_H.length - 1;
        g.querySelector('[data-anual-zoom="0"]').disabled = novo === 1;
    });
}

/** Nome de categoria/forma: inteiro no desktop, abreviado no celular (nunca termina em "…"). */
function _nomeCurto(nome) {
    const curto = abreviarCategoria(nome);
    if (curto === nome || String(nome).length <= 12) return _esc(nome);
    return `<span class="nm-full">${_esc(nome)}</span><span class="nm-curto">${_esc(curto)}</span>`;
}

const _ehNeg = nome => nome.startsWith('(−)');

/** Seção da tabela (Despesas ou Receitas), colapsável: a linha do título já traz o total de cada mês e, logo abaixo,
 *  a variação com o mês anterior (as duas sempre à vista); as linhas de categoria/forma só aparecem com o bloco aberto.
 *  Nasce recolhida; com um filtro desse lado ativo, fica aberta (senão a linha filtrada sumiria). */
function _secaoTabela({ rotulo, tipo, v, meses, mesAtual, ultimoMes, dim }) {
    const { linhas, totais } = v;
    if (!linhas.length) return { html: '', totais };
    const maxCel = Math.max(1, ...linhas.flatMap(l => l.meses.map(x => Math.abs(x))));
    const corHeat = tipo === 'entradas' ? 'var(--receita-text)' : 'var(--despesa-text)';
    const totalAno = totais.reduce((a, b) => a + b, 0);
    const corpo = linhas.map(l => {
        const neg = _ehNeg(l.nome);
        const cel = meses.map(i => {
            const x = l.meses[i];
            if (Math.abs(x) < 0.005) return `<td class="vazio${dim(i)}">–</td>`;
            const forca = Math.round(8 + 42 * Math.min(1, Math.abs(x) / maxCel));
            return `<td class="cel${i === mesAtual ? ' atual' : ''}${dim(i)}" style="background:color-mix(in srgb, ${neg ? 'var(--receita-text)' : corHeat} ${forca}%, transparent)" title="${_esc(l.nome)} · ${MESES_ANUAL_LONGO[i]}: ${_fmtMoeda(x)}">${_fmtCel(x)}</td>`;
        }).join('');
        const ponto = neg ? '' : `<i class="anual-ponto" style="background:${_corDoNomeAnual(l.nome, tipo)}"></i>`;
        const alvo = neg ? '' : ` data-anual-tipo="${tipo}" data-anual-linha="${_esc(l.nome)}" title="Filtrar só ${_esc(l.nome)}"`;
        return `<tr><th scope="row" class="anual-nome${neg ? '' : ' clicavel'}"${alvo}>${ponto}<span>${_nomeCurto(l.nome)}</span></th>${cel}<td class="total">${_fmtCel(l.total)}</td></tr>`;
    }).join('');
    const deltas = meses.map(i => {
        if (i === 0 || !totais[i - 1] || (ultimoMes >= 0 && i > ultimoMes)) return `<td class="vazio${dim(i)}">–</td>`;
        const p = _pctTipo(tipo, totais[i], totais[i - 1]);
        return `<td class="delta ${p.classe}${dim(i)}">${_fmtPct(p.valor)}</td>`;
    }).join('');
    const aberta = estadoAnual.secAberta[tipo] || estadoAnual.filtroTipo === tipo;
    const html = `
        <tr class="sec ${tipo === 'entradas' ? 'rec' : 'desp'}"><th scope="row" class="anual-nome sec-tit"><button type="button" class="sec-toggle" data-anual-sec="${tipo}" aria-expanded="${aberta}" title="${aberta ? 'Recolher' : 'Mostrar'} ${rotulo.toLowerCase()} por ${estadoAnual.agrupar === 'categoria' ? 'categoria' : 'forma de pagamento'}"><span class="sec-seta" aria-hidden="true">${aberta ? '▾' : '▸'}</span>${rotulo}</button></th>${meses.map(i => `<td class="${i === mesAtual ? 'atual' : ''}${dim(i)}">${totais[i] ? _fmtCel(totais[i]) : '–'}</td>`).join('')}<td class="total">${_fmtCel(totalAno)}</td></tr>
        <tr class="var"><th scope="row" class="anual-nome">vs. mês anterior</th>${deltas}<td></td></tr>
        ${aberta ? corpo : ''}`;
    return { html, totais };
}

/** Variação % + classe (bom/ruim) considerando o tipo: despesa subir é ruim, receita subir é bom. */
function _pctTipo(tipo, atual, anterior) {
    const valor = _pct(atual, anterior);
    if (valor === null || Math.abs(valor) < 0.5) return { valor, classe: '' };
    const bom = tipo === 'entradas' ? valor > 0 : valor < 0;
    return { valor, classe: bom ? 'bom' : 'ruim' };
}

function _renderComparacaoMeses(vD, vR, ref) {
    const c = estadoAnual.cmp;
    if (!c.ativo) return '';
    // Só entram na lista os meses que têm algum lançamento no ano
    const comLancamento = MESES_ANUAL_LONGO.map((_, i) => i).filter(i => [...vD.todas, ...vR.todas].some(l => Math.abs(l.meses[i]) > 0.004));
    const lista = comLancamento.length ? comLancamento : [ref];
    const maisPerto = (alvo, fora = -1) => lista.filter(i => i !== fora).sort((x, y) => Math.abs(x - alvo) - Math.abs(y - alvo) || y - x)[0];
    if (c.a === null || !lista.includes(c.a)) c.a = maisPerto(ref);
    if (c.b === null || !lista.includes(c.b)) c.b = maisPerto(c.a > 0 ? c.a - 1 : c.a + 1, c.a) ?? c.a;
    // o mês escolhido em um dropdown aparece, mas desativado, no outro (não dá para comparar um mês com ele mesmo)
    const opcoes = (sel, outro) => lista.map(i => `<option value="${i}"${i === sel ? ' selected' : ''}${i === outro && lista.length > 1 ? ' disabled' : ''}>${MESES_ANUAL_LONGO[i]}</option>`).join('');
    const bloco = (rotulo, tipo, v) => {
        const ls = v.linhas.map(l => ({ nome: l.nome, a: l.meses[c.a], b: l.meses[c.b] }))
            .filter(l => Math.abs(l.a) > 0.004 || Math.abs(l.b) > 0.004)
            .map(l => ({ ...l, d: l.a - l.b, p: _pctTipo(tipo, l.a, l.b) }))
            .sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
        if (!ls.length) return '';
        const tA = ls.reduce((a, l) => a + l.a, 0), tB = ls.reduce((a, l) => a + l.b, 0);
        const pT = _pctTipo(tipo, tA, tB);
        const linhas = ls.map(l => `<tr><th scope="row" class="anual-nome"><i class="anual-ponto" style="background:${_corDoNomeAnual(l.nome, tipo)}"></i><span>${_nomeCurto(l.nome)}</span></th>
            <td>${l.a ? _fmtCel(l.a) : '–'}</td><td>${l.b ? _fmtCel(l.b) : '–'}</td>
            <td class="delta ${l.p.classe || (l.p.valor === null ? _pctTipo(tipo, l.d, 0).classe : '')}">${l.d > 0 ? '+' : ''}${_fmtCel(l.d)}</td>
            <td class="delta ${l.p.classe}">${_fmtPct(l.p.valor)}</td></tr>`).join('');
        return `<tr class="sec ${tipo === 'entradas' ? 'rec' : 'desp'}"><th class="anual-nome sec-tit">${rotulo}</th><td colspan="4"></td></tr>${linhas}
            <tr class="tot"><th scope="row" class="anual-nome">Total ${rotulo.toLowerCase()}</th><td>${_fmtCel(tA)}</td><td>${_fmtCel(tB)}</td><td class="delta ${pT.classe}">${tA - tB > 0 ? '+' : ''}${_fmtCel(tA - tB)}</td><td class="delta ${pT.classe}">${_fmtPct(pT.valor)}</td></tr>`;
    };
    const corpo = bloco('Despesas', 'saidas', vD) + bloco('Receitas', 'entradas', vR);
    return `<div class="anual-bloco anual-cmp">
        <div class="anual-cmp-topo">
            <b>Comparar meses</b>
            <select id="anualCmpA" aria-label="Mês A">${opcoes(c.a, c.b)}</select>
            <span>com</span>
            <select id="anualCmpB" aria-label="Mês B">${opcoes(c.b, c.a)}</select>
            <button type="button" class="anual-toggle" data-anual-cmp-inverter title="Trocar A e B">⇅</button>
        </div>
        ${_graficoHorizontal(vR, vD, [c.a, c.b])}
        ${corpo ? `<div class="anual-tabela-wrap"><table class="anual-tabela anual-tabela-cmp">
            <thead><tr><th class="anual-nome">${estadoAnual.agrupar === 'categoria' ? 'Categoria' : 'Forma de pagamento'}</th><th>${MESES_ANUAL[c.a]}</th><th>${MESES_ANUAL[c.b]}</th><th>Diferença</th><th>%</th></tr></thead>
            <tbody>${corpo}</tbody>
        </table></div>` : '<p class="empty-message">Nada lançado nesses meses.</p>'}
    </div>`;
}

function _renderVisaoAnual() {
    const cont = document.getElementById('anualConteudo');
    if (!cont) return;
    const { ano, agrupar } = estadoAnual;
    const vD = _visao(ano, 'saidas');
    const vR = _visao(ano, 'entradas');
    const hoje = new Date();
    const mesAtual = hoje.getFullYear() === ano ? hoje.getMonth() : -1;
    const ultimoMes = hoje.getFullYear() === ano ? hoje.getMonth() : (ano < hoje.getFullYear() ? 11 : -1);
    const meses = _mesesVisiveis([vD.todas, vR.todas], ano);
    const foco = estadoAnual.foco;
    const dim = i => (foco !== null && i !== foco ? ' dim' : '') + (foco === i ? ' foco' : '');
    const ref = Math.max(0, ultimoMes);
    // Os cartões do topo mostram sempre o ano/mês inteiro, sem o filtro (que vale para a tabela, o gráfico e o extrato)
    const totaisCheios = v => (estadoAnual.filtro ? v.todas.reduce((acc, l) => acc.map((x, i) => x + l.meses[i]), Array(12).fill(0)) : v.totais);
    const tD = totaisCheios(vD), tR = totaisCheios(vR);
    const sD = tD.reduce((a, b) => a + b, 0), sR = tR.reduce((a, b) => a + b, 0);
    const saldos = tR.map((r, i) => r - tD[i]);
    const fmtVar = p => (p === null ? '—' : `${p > 0 ? '▲' : p < 0 ? '▼' : ''} ${Math.abs(p).toFixed(0)}%`);
    const sinal = x => (x > 0 ? '+' : '');

    // Cartões: ano todo, ou o mês em foco
    let cartoes;
    if (foco === null) {
        const dec = ultimoMes + 1;
        const mediaD = dec ? tD.slice(0, dec).reduce((a, b) => a + b, 0) / dec : 0;
        cartoes = `
            <div class="anual-card"><span>Receitas no ano</span><b class="bom">${_fmtMoeda(sR)}</b></div>
            <div class="anual-card"><span>Despesas no ano</span><b class="ruim">${_fmtMoeda(sD)}</b></div>
            <div class="anual-card"><span>Saldo do ano</span><b class="${sR - sD >= 0 ? 'bom' : 'ruim'}">${sinal(sR - sD)}${_fmtMoeda(sR - sD)}</b></div>
            <div class="anual-card"><span>Despesa média por mês</span><b>${_fmtMoeda(mediaD)}</b></div>`;
    } else {
        const pD = foco > 0 ? _pctTipo('saidas', tD[foco], tD[foco - 1]) : { valor: null, classe: '' };
        cartoes = `
            <div class="anual-card foco"><span>Receitas em ${MESES_ANUAL_LONGO[foco]}</span><b class="bom">${_fmtMoeda(tR[foco])}</b></div>
            <div class="anual-card foco"><span>Despesas em ${MESES_ANUAL_LONGO[foco]}</span><b class="ruim">${_fmtMoeda(tD[foco])}</b></div>
            <div class="anual-card foco"><span>Saldo do mês</span><b class="${saldos[foco] >= 0 ? 'bom' : 'ruim'}">${sinal(saldos[foco])}${_fmtMoeda(saldos[foco])}</b></div>
            <div class="anual-card foco"><span>Despesa vs. ${foco > 0 ? MESES_ANUAL_LONGO[foco - 1] : 'mês anterior'}</span><b class="${pD.classe}">${fmtVar(pD.valor)}</b></div>`;
    }

    // Filtros separados: um menu para despesas e outro para receitas (só aparecem com opções)
    const menuFiltro = (v, tipo, id, rotulo) => {
        const nomes = v.todas.filter(l => !_ehNeg(l.nome)).sort((a, b) => b.total - a.total).map(l => l.nome);
        if (!nomes.length) return '';
        const ativo = estadoAnual.filtroTipo === tipo;
        const todas = agrupar === 'categoria' ? 'todas as categorias' : 'todas as formas';
        return `<select id="${id}" aria-label="Filtrar ${rotulo.toLowerCase()}"><option value="">${rotulo}: ${todas}</option>${nomes.map(n => `<option value="${_esc(n)}"${ativo && n === estadoAnual.filtro ? ' selected' : ''}>${_esc(n)}</option>`).join('')}</select>`;
    };
    const menusFiltro = menuFiltro(vD, 'saidas', 'anualFiltroD', 'Despesas') + menuFiltro(vR, 'entradas', 'anualFiltroR', 'Receitas');

    const secD = _secaoTabela({ rotulo: 'Despesas', tipo: 'saidas', v: vD, meses, mesAtual, ultimoMes, dim });
    const secR = _secaoTabela({ rotulo: 'Receitas', tipo: 'entradas', v: vR, meses, mesAtual, ultimoMes, dim });
    const temDados = !!(secD.html || secR.html);
    const saldoLinha = `<tr class="saldo"><th scope="row" class="anual-nome" title="Receitas − despesas do mês">Balanço</th>${meses.map(i => `<td class="${saldos[i] >= 0 ? 'bom' : 'ruim'}${i === mesAtual ? ' atual' : ''}${dim(i)}">${(vR.totais[i] || vD.totais[i]) ? sinal(saldos[i]) + _fmtCel(saldos[i]) : '–'}</td>`).join('')}<td class="total ${sR - sD >= 0 ? 'bom' : 'ruim'}">${sinal(sR - sD)}${_fmtCel(sR - sD)}</td></tr>`;
    // Sempre antes da nota "Valores em R$..." — ela deve ficar por último na página.
    const extrato = _renderExtratoFiltro(ano);

    cont.innerHTML = `
        <div class="anual-filtros">
            ${menusFiltro}
            <button type="button" class="anual-toggle${estadoAnual.cmp.ativo ? ' active' : ''}" data-anual-cmp title="Comparar dois meses">⇄ Comparar meses</button>
            ${foco !== null ? `<button type="button" class="anual-toggle active" data-foco-limpar title="Voltar a ver o ano todo">${MESES_ANUAL_LONGO[foco]} ✕</button>` : ''}
            <button type="button" class="anual-toggle anual-olho" data-anual-olho title="${_anualOculto() ? 'Mostrar valores' : 'Esconder valores'}">${_anualOculto() ? OLHO_FECHADO_SVG : OLHO_ABERTO_SVG}</button>
        </div>
        <div class="anual-cards">${cartoes}</div>
        ${_renderComparacaoMeses(vD, vR, ref)}
        ${temDados && foco !== null && !estadoAnual.cmp.ativo ? _graficoHorizontal(vR, vD, [foco]) : ''}
        ${temDados ? `
        <div class="anual-tabela-wrap anual-bloco">
            <table class="anual-tabela">
                <thead>
                    ${foco === null && !estadoAnual.cmp.ativo ? _linhaGrafico(vR.linhas, vD.linhas, meses, mesAtual, dim) : ''}
                    <tr><th class="anual-nome">${agrupar === 'categoria' ? 'Categoria' : 'Forma de pagamento'}</th>
                    ${meses.map(i => `<th class="mes${i === mesAtual ? ' atual' : ''}${dim(i)}"><button type="button" data-foco-mes="${i}" title="Focar em ${MESES_ANUAL_LONGO[i]}">${MESES_ANUAL[i]}</button></th>`).join('')}
                    <th class="total">Total</th></tr>
                </thead>
                <tbody>${estadoAnual.filtro ? '' : saldoLinha}${secD.html}${secR.html}</tbody>
            </table>
        </div>
        ${extrato}
        <p class="menu-hint anual-nota">Valores em R$ (sem centavos), pelo mês da competência${(vD.temEstorno) ? '; estornos/reembolsos no cartão abatem a despesa' : ''}. No gráfico, a barra da esquerda é a receita e a da direita a despesa do mês, coloridas pela proporção de cada ${agrupar === 'categoria' ? 'categoria' : 'forma de pagamento'}. Meses passados sem lançamento não aparecem. Toque no nome de um mês para focar nele (toque de novo para voltar ao ano) e no nome de uma ${agrupar === 'categoria' ? 'categoria' : 'forma'} para filtrá-la.</p>`
        : `<p class="empty-message">Nada lançado em ${ano}${estadoAnual.filtro ? ` para “${_esc(estadoAnual.filtro)}”` : ''}.</p>${extrato}`}`;
    cont.querySelectorAll('.subgrupo-organizador').forEach(_ajustarLabelsFiltro); // rótulos do funil cabem na largura
    if (estadoAnual.rolarPara !== null) { // voltou de uma edição: a página volta ao ponto em que estava
        const y = estadoAnual.rolarPara; estadoAnual.rolarPara = null;
        requestAnimationFrame(() => window.scrollTo(0, y));
    }
}

/** Abre a página, carrega o ano e desenha. */
async function carregarVisaoAnual(forcar = false) {
    const cont = document.getElementById('anualConteudo');
    if (!cont || estadoAnual.carregando) return;
    document.getElementById('anualAno').textContent = estadoAnual.ano;
    document.querySelectorAll('#anual [data-anual-agrupar]').forEach(b => b.classList.toggle('active', b.dataset.anualAgrupar === estadoAnual.agrupar));
    if (forcar || !estadoAnual.porAno[estadoAnual.ano]) {
        estadoAnual.carregando = true;
        if (!estadoAnual.porAno[estadoAnual.ano]) cont.innerHTML = '<p class="loading">Carregando...</p>'; // já tem a tela desenhada: atualiza por cima, sem piscar
        try {
            estadoAnual.porAno[estadoAnual.ano] = await _buscarTransacoesDoAno(estadoAnual.ano);
        } catch (e) {
            console.error(e);
            cont.innerHTML = '<p class="empty-message">Erro ao carregar o ano</p>';
            return;
        } finally {
            estadoAnual.carregando = false;
        }
    }
    _renderVisaoAnual();
}

function _limparFiltroAnual() { estadoAnual.filtro = ''; estadoAnual.filtroTipo = ''; }

function iniciarVisaoAnual() {
    const aba = document.getElementById('anual');
    if (!aba) return;
    aba.addEventListener('click', async e => {
        // Funil do mês (forma de pagamento / categoria) e botão que tira o filtro: mesma lógica das outras listas
        const subBtn = e.target.closest('[data-submodo]');
        const subIcone = e.target.closest('[data-submodo-icone]');
        if (subBtn || subIcone) {
            e.preventDefault(); // está dentro do <summary>: sem isto o clique também abre/fecha o mês
            const org = (subBtn || subIcone).closest('[data-grupo-chave]');
            const tipoUI = estadoAnual.filtroTipo === 'entradas' ? 'entrada' : 'saida';
            const atual = _subModoGrupoDe(tipoUI, estadoAnual.agrupar, org.dataset.grupoChave);
            _setSubModoGrupo(tipoUI, estadoAnual.agrupar, org.dataset.grupoChave, subBtn && subBtn.dataset.submodo !== atual ? subBtn.dataset.submodo : 'cronologica');
            const mes = org.closest('details'); if (mes) mes.open = true;
            estadoAnual.rolarPara = window.scrollY;
            _renderVisaoAnual();
            return;
        }
        // Editar/excluir/marcar pago nos lançamentos do extrato: mesma lógica das outras listas
        if (e.target.closest('[data-act]')) { onListaTransacaoClick(e); return; }
        if (e.target.closest('[data-anual-olho]')) { alternarValoresOcultos(); return; }
        const btnZoom = e.target.closest('[data-anual-zoom]'); // + / − / ↺ do gráfico horizontal
        if (btnZoom) { _zoomGraficoH(Number(btnZoom.dataset.anualZoom)); return; }
        const btnSec = e.target.closest('[data-anual-sec]'); // abre/recolhe o bloco DESPESAS ou RECEITAS da tabela
        if (btnSec) { const t = btnSec.dataset.anualSec; estadoAnual.secAberta[t] = !(estadoAnual.secAberta[t] || estadoAnual.filtroTipo === t); if (!estadoAnual.secAberta[t] && estadoAnual.filtroTipo === t) _limparFiltroAnual(); estadoAnual.rolarPara = window.scrollY; _renderVisaoAnual(); return; }
        const btnAgr = e.target.closest('[data-anual-agrupar]');
        const btnAno = e.target.closest('[data-anual-ano]');
        const btnMes = e.target.closest('[data-foco-mes]');
        const linha = e.target.closest('[data-anual-linha]');
        if (btnAgr) { estadoAnual.agrupar = btnAgr.dataset.anualAgrupar; _limparFiltroAnual(); carregarVisaoAnual(); }
        else if (btnAno) { estadoAnual.ano += Number(btnAno.dataset.anualAno); _limparFiltroAnual(); estadoAnual.foco = null; estadoAnual.cmp.a = estadoAnual.cmp.b = null; carregarVisaoAnual(); }
        else if (e.target.closest('[data-anual-cmp]')) { estadoAnual.cmp.ativo = !estadoAnual.cmp.ativo; _renderVisaoAnual(); }
        else if (e.target.closest('[data-anual-cmp-inverter]')) { const c = estadoAnual.cmp; [c.a, c.b] = [c.b, c.a]; _renderVisaoAnual(); }
        else if (btnMes) { const m = Number(btnMes.dataset.focoMes); estadoAnual.foco = estadoAnual.foco === m ? null : m; _renderVisaoAnual(); }
        else if (linha) { const igual = estadoAnual.filtro === linha.dataset.anualLinha && estadoAnual.filtroTipo === linha.dataset.anualTipo; _limparFiltroAnual(); if (!igual) { estadoAnual.filtro = linha.dataset.anualLinha; estadoAnual.filtroTipo = linha.dataset.anualTipo; } _renderVisaoAnual(); }
        else if (e.target.closest('[data-foco-limpar]')) { estadoAnual.foco = null; _renderVisaoAnual(); }
    });
    aba.addEventListener('change', e => {
        if (e.target.id === 'anualFiltroD' || e.target.id === 'anualFiltroR') { _limparFiltroAnual(); estadoAnual.filtro = e.target.value; estadoAnual.filtroTipo = e.target.value ? (e.target.id === 'anualFiltroD' ? 'saidas' : 'entradas') : ''; _renderVisaoAnual(); }
        else if (e.target.id === 'anualCmpA') { estadoAnual.cmp.a = Number(e.target.value); _renderVisaoAnual(); }
        else if (e.target.id === 'anualCmpB') { estadoAnual.cmp.b = Number(e.target.value); _renderVisaoAnual(); }
    });
}

/** Depois de excluir/alterar um lançamento estando nesta página: rebusca o ano e redesenha no mesmo lugar. */
async function atualizarVisaoAnualAberta() {
    if (!document.getElementById('anual')?.classList.contains('active')) return;
    try {
        estadoAnual.porAno[estadoAnual.ano] = await _buscarTransacoesDoAno(estadoAnual.ano);
        estadoAnual.rolarPara = window.scrollY;
        _renderVisaoAnual();
    } catch (e) { console.error(e); }
}
