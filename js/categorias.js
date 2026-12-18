/**
 * CATEGORIAS (Configurações > Categorias)
 * Lista com o seletor Despesa | Receita (como no lançamento), 5 por vez com "Ver mais", e as inativas recolhidas
 * embaixo. Tocar numa categoria abre a página dela, como o formulário de lançamento: nome, descrição, cor e as
 * palavras-chave que o bot do Telegram e a importação do banco usam para sugerir a categoria
 * (coluna menu_itens.palavras_chave; a busca em si é supabase/functions/_shared/palavras-chave.ts e a cópia em js/pluggy.js).
 * Tudo é salvo de uma vez no "Salvar" da página.
 */
const _catEstado = {
    tipo: 'saidas',
    qtd: { saidas: 5, entradas: 5 },       // quantas ativas aparecem (5 por vez)
    inativasAbertas: false,
    pagina: null                             // { id|null (nova), tipo, nome, descricao, cor, palavras[], status }
};

function _catEsc(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** Mesma normalização da busca (minúsculas, sem acento), só para não aceitar duas vezes a mesma palavra. */
function _catNormalizarPalavra(s) {
    return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Todas as categorias do tipo, na ordem da lista (Estorno de despesa só existe a partir do 1º cartão de crédito ativo). */
function _catDoTipo(tipo) {
    const m = (typeof menusAtual !== 'undefined' && menusAtual) || {};
    const temCartao = (m.metodos || []).some(x => x.metodoKind === 'Crédito' && x.status === 'Ativo');
    const lista = (tipo === 'entradas' ? m.categoriasReceita : m.categoriasDespesa) || [];
    return [...lista]
        .filter(c => tipo === 'entradas' || c.nome !== CATEGORIA_ESTORNO || temCartao)
        .sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
}

function _catPorId(id) {
    const m = (typeof menusAtual !== 'undefined' && menusAtual) || {};
    return [...(m.categoriasDespesa || []), ...(m.categoriasReceita || [])].find(c => c.linha === id) || null;
}

/** Regras das categorias fixas: Estorno (despesa) não muda nome/status e não sai; Reembolso e Dinheiro (receita) não saem. */
function _catRegrasFixas(item, tipo) {
    if (!item) return { semRenomear: false, semDesativar: false, semRemover: false };
    const estorno = tipo === 'saidas' && item.nome === CATEGORIA_ESTORNO;
    const fixaReceita = tipo === 'entradas' && (item.nome === CATEGORIA_REEMBOLSO || item.nome === CATEGORIA_DINHEIRO_RECEITA);
    return { semRenomear: estorno, semDesativar: estorno, semRemover: estorno || fixaReceita };
}

/* ---------- Lista ---------- */

const _CAT_SETA_DESPESA = '<svg class="seta-icone" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="var(--despesa-text)" d="M12 4l8 8h-5v8h-6v-8H4z"/></svg>';
const _CAT_SETA_RECEITA = '<svg class="seta-icone" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="var(--receita-text)" d="M12 20l-8-8h5V4h6v8h5z"/></svg>';

function _catHtmlSeletorTipo(tipo, attr) {
    return `
        <div class="tipo-selector cat-tipo-sel">
            <button type="button" class="tipo-btn${tipo === 'saidas' ? ' active' : ''}" data-tipo="saidas" ${attr}="saidas" aria-pressed="${tipo === 'saidas'}">${_CAT_SETA_DESPESA}<span class="tipo-label">Despesa</span></button>
            <button type="button" class="tipo-btn${tipo === 'entradas' ? ' active' : ''}" data-tipo="entradas" ${attr}="entradas" aria-pressed="${tipo === 'entradas'}">${_CAT_SETA_RECEITA}<span class="tipo-label">Receita</span></button>
        </div>`;
}

function _catHtmlLinha(item, i, n, reordenavel) {
    const inativa = item.status !== 'Ativo';
    const desde = inativa && item.desativadoEm ? ` desde ${String(item.desativadoEm).slice(0, 10).split('-').reverse().join('/')}` : '';
    const qtdPalavras = (item.palavrasChave || []).length;
    const sub = [item.descricao, qtdPalavras ? `${qtdPalavras} palavra${qtdPalavras === 1 ? '' : 's'}-chave` : 'sem palavras-chave']
        .filter(Boolean).map(_catEsc).join(' · ');
    const setas = reordenavel ? `
        <div class="item-ordem">
            <button type="button" class="btn-icon btn-mini-seta" data-cat-mover="-1" data-id="${item.linha}" title="Mover para cima" aria-label="Mover ${_catEsc(item.nome)} para cima" ${i === 0 ? 'disabled' : ''}>▲</button>
            <button type="button" class="btn-icon btn-mini-seta" data-cat-mover="1" data-id="${item.linha}" title="Mover para baixo" aria-label="Mover ${_catEsc(item.nome)} para baixo" ${i === n - 1 ? 'disabled' : ''}>▼</button>
        </div>` : '';
    return `
        <div class="menu-item cat-linha ${inativa ? 'inativo' : 'ativo'}" data-id="${item.linha}">
            ${setas}
            <button type="button" class="cat-linha-abrir" data-cat-abrir="${item.linha}" title="Abrir ${_catEsc(item.nome)}">
                <span class="cat-linha-cor" style="background:${corDoItemMenu(item)}" aria-hidden="true"></span>
                <span class="item-info">
                    <span class="item-nome">${_catEsc(item.nome)}</span>
                    <span class="item-descricao">${sub}</span>
                </span>
                ${inativa ? `<span class="item-status" title="Inativa${desde}">✗ Inativa</span>` : ''}
                <span class="cat-linha-ir" aria-hidden="true">›</span>
            </button>
        </div>`;
}

function _catHtmlLista() {
    const tipo = _catEstado.tipo;
    const todas = _catDoTipo(tipo);
    const ativas = todas.filter(c => c.status === 'Ativo');
    const inativas = todas.filter(c => c.status !== 'Ativo');
    const qtd = Math.max(5, _catEstado.qtd[tipo]);
    const vistas = ativas.slice(0, qtd);
    const faltam = ativas.length - vistas.length;
    const rotulo = tipo === 'entradas' ? 'receita' : 'despesa';
    return `
        ${_catHtmlSeletorTipo(tipo, 'data-cat-tipo')}
        <div class="cat-acoes">
            <button type="button" class="btn-tracejado" data-cat-nova><span class="tab-mais">+</span> Nova categoria</button>
            <button type="button" class="btn-tracejado btn-tracejado--leve" data-cat-az title="Ordenar as categorias de ${rotulo} de A a Z">A→Z</button>
        </div>
        <div class="cat-lista">
            ${vistas.length ? vistas.map((c, i) => _catHtmlLinha(c, i, ativas.length, true)).join('') : `<p class="empty-text">Nenhuma categoria de ${rotulo} ativa.</p>`}
        </div>
        ${faltam > 0 ? `<button type="button" class="busca-ampla-btn cat-ver-mais" data-cat-mais>Ver mais ${Math.min(5, faltam)}</button>` : ''}
        ${inativas.length ? `
        <details class="cat-inativas" ${_catEstado.inativasAbertas ? 'open' : ''}>
            <summary>Inativas <span class="cat-inativas-n">${inativas.length}</span></summary>
            <div class="cat-lista">${inativas.map(c => _catHtmlLinha(c, 0, 0, false)).join('')}</div>
        </details>` : ''}`;
}

/* ---------- Página da categoria ---------- */

function _catHtmlPalavras(p) {
    const tags = p.palavras.length
        ? p.palavras.map((w, i) => `<span class="regra-palavra">${_catEsc(w)}<button type="button" class="regra-x" data-cat-palavra-del="${i}" aria-label="Remover ${_catEsc(w)}" title="Remover">×</button></span>`).join('')
        : '<span class="regra-nada">Nenhuma palavra: o app nunca sugere esta categoria sozinho.</span>';
    return `<div class="regra-palavras">${tags}</div>`;
}

function _catHtmlPagina() {
    const p = _catEstado.pagina;
    const item = p.id ? _catPorId(p.id) : null;
    const fixas = _catRegrasFixas(item, p.tipo);
    const rotulo = p.tipo === 'entradas' ? 'receita' : 'despesa';
    const cores = PALETA_CHIPS.map(c => `<button type="button" class="cor-opcao${paraHex(c) === paraHex(p.cor) ? ' sel' : ''}" data-cat-cor="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('');
    const temPadrao = typeof PALAVRAS_CHAVE_PADRAO !== 'undefined' && PALAVRAS_CHAVE_PADRAO[p.nome];
    const acoes = [];
    acoes.push(`<button type="button" class="btn-submit" data-cat-salvar>${p.id ? 'Salvar' : 'Adicionar'}</button>`);
    if (p.id && !fixas.semDesativar) acoes.push(`<button type="button" class="btn-cancelar" data-cat-status>${p.status === 'Ativo' ? 'Desativar' : 'Ativar'}</button>`);
    if (p.id && !fixas.semRemover) acoes.push(`<button type="button" class="btn-cancelar cat-btn-remover" data-cat-remover>${ICONE_LIXEIRA}<span>Remover</span></button>`);
    return `
        <div class="cat-pagina">
            <div class="form-header">
                ${p.id
                    ? `<div class="cat-pagina-titulo"><span class="chip" style="background:${_catEsc(p.cor)}">${_catEsc(p.nome || item?.nome || '')}</span><span class="cat-pagina-tipo">categoria de ${rotulo}</span></div>`
                    : _catHtmlSeletorTipo(p.tipo, 'data-cat-pagina-tipo')}
                <button type="button" class="form-fechar" data-cat-fechar aria-label="Fechar" title="Fechar">✕</button>
            </div>

            <div class="cat-campos-linha">
                <div class="form-group">
                    <label for="catNome">Nome <span class="obrig" aria-hidden="true">*</span></label>
                    <input type="text" id="catNome" maxlength="40" value="${_catEsc(p.nome)}" placeholder="Ex.: Mercado" autocomplete="off" ${fixas.semRenomear ? 'disabled title="Categoria fixa: o nome não muda"' : ''}>
                </div>
                <div class="form-group">
                    <label for="catDesc">Descrição</label>
                    <input type="text" id="catDesc" maxlength="80" value="${_catEsc(p.descricao)}" autocomplete="off">
                </div>
            </div>

            <div class="form-group">
                <label>Cor</label>
                <div class="cor-grade cat-cores">${cores}</div>
                <div class="cat-cor-livre">
                    <input type="color" id="catCorLivre" value="${paraHex(p.cor)}" aria-label="Cor personalizada">
                    <button type="button" class="cor-aleatoria" data-cat-cor-aleatoria>🎲 Cor aleatória (que ainda não existe)</button>
                </div>
            </div>

            <div class="form-group cat-palavras">
                <label for="catPalavraNova">Palavras-chave</label>
                <p class="menu-hint">Quando o bot do Telegram ou a importação do banco encontram uma destas palavras, sugerem esta categoria.
                    <a href="#" class="doc-link" data-cat-docs>Como funciona</a></p>
                <div id="catPalavras">${_catHtmlPalavras(p)}</div>
                <div class="regra-add cat-palavra-add" style="--n:${temPadrao ? 2 : 1}">
                    <input type="text" id="catPalavraNova" class="regra-input" maxlength="60" placeholder="nova palavra (ou várias, separadas por vírgula)" autocomplete="off">
                    <button type="button" class="mini-btn" data-cat-palavra-add>+ Adicionar</button>
                    ${temPadrao ? '<button type="button" class="mini-btn" data-cat-palavra-padrao title="Volta para a lista que vem com o app">↺ Padrão</button>' : ''}
                </div>
            </div>

            <div class="form-actions cat-pagina-acoes">${acoes.join('')}</div>
        </div>`;
}

function _catAbrirPagina(item, tipo) {
    _catEstado.pagina = item
        ? { id: item.linha, tipo, nome: item.nome, descricao: item.descricao || '', cor: corDoItemMenu(item), palavras: [...(item.palavrasChave || [])], status: item.status }
        : { id: null, tipo, nome: '', descricao: '', cor: sortearCorNova(), palavras: [], status: 'Ativo' };
    _catDesenhar();
    document.querySelector('.cat-secao')?.scrollIntoView({ block: 'nearest' });
    if (!item) document.getElementById('catNome')?.focus();
}

function _catFecharPagina() {
    _catEstado.pagina = null;
    _catDesenhar();
}

/** Lê os campos da página para o rascunho (antes de redesenhar ou salvar). */
function _catLerCampos() {
    const p = _catEstado.pagina;
    if (!p) return;
    const nome = document.getElementById('catNome');
    if (nome && !nome.disabled) p.nome = nome.value;
    const desc = document.getElementById('catDesc');
    if (desc) p.descricao = desc.value;
}

function _catAdicionarPalavras(texto) {
    const p = _catEstado.pagina;
    const jaTem = new Set(p.palavras.map(_catNormalizarPalavra));
    String(texto).split(/[,;\n]/).map(w => w.trim().replace(/\s+/g, ' ')).filter(Boolean).forEach(w => {
        const n = _catNormalizarPalavra(w);
        if (n && !jaTem.has(n)) { jaTem.add(n); p.palavras.push(w); }
    });
    _catRedesenharPalavras();
    const input = document.getElementById('catPalavraNova');
    if (input) { input.value = ''; input.focus(); }
}

function _catRedesenharPalavras() {
    const caixa = document.getElementById('catPalavras');
    if (caixa) caixa.innerHTML = _catHtmlPalavras(_catEstado.pagina);
}

function _catEscolherCor(cor) {
    const p = _catEstado.pagina;
    p.cor = cor;
    document.querySelectorAll('.cat-cores .cor-opcao').forEach(b => b.classList.toggle('sel', paraHex(b.dataset.catCor) === paraHex(cor)));
    const livre = document.getElementById('catCorLivre');
    if (livre) livre.value = paraHex(cor);
    const chip = document.querySelector('.cat-pagina-titulo .chip');
    if (chip) chip.style.background = cor;
}

/** Campos obrigatórios que faltam (com aviso dizendo quais). */
function _catValidar() {
    const p = _catEstado.pagina;
    const nomeInput = document.getElementById('catNome');
    const nome = String(p.nome || '').trim();
    if (!nome) {
        nomeInput?.classList.add('campo-invalido');
        nomeInput?.focus();
        mostrarNotificacao('Preencha o campo obrigatório: Nome', 'info');
        return null;
    }
    const repetida = _catDoTipo(p.tipo).find(c => c.linha !== p.id && String(c.nome).trim().toLowerCase() === nome.toLowerCase());
    if (repetida) {
        nomeInput?.classList.add('campo-invalido');
        mostrarNotificacao(`Já existe a categoria "${repetida.nome}" em ${p.tipo === 'entradas' ? 'Receita' : 'Despesa'}`, 'info');
        return null;
    }
    return nome;
}

async function _catSalvar(extra = {}) {
    _catLerCampos();
    const p = _catEstado.pagina;
    const nome = _catValidar();
    if (!nome) return;
    const campos = { nome, descricao: String(p.descricao || '').trim(), cor: p.cor, palavras_chave: p.palavras };
    let ok;
    if (p.id) {
        ok = await editarItemMenuAPI(p.id, { ...campos, ...extra });
    } else {
        const lista = _catDoTipo(p.tipo);
        ok = await _inserirCategoriaAlfabetica(lista, nome, { ...campos, categoria_tipo: p.tipo });
    }
    if (!ok) return;
    _catEstado.tipo = p.tipo;
    _catEstado.pagina = null;
    await recarregarMenus();
}

function _catAlternarStatus() {
    const p = _catEstado.pagina;
    const ativar = p.status !== 'Ativo';
    // salva o que foi mexido na página junto com o novo status (desativado_em: o inativo só vale daqui para a frente)
    _catSalvar({ status: ativar ? 'Ativo' : 'Inativo', desativado_em: ativar ? null : new Date().toISOString() });
}

function _catRemover() {
    const p = _catEstado.pagina;
    const id = p.id, nome = p.nome;
    _catFecharPagina();
    const linha = document.querySelector(`.cat-linha[data-id="${id}"]`);
    // some na hora; "Desfazer" por 5 s (js/desfazer.js) e só depois a categoria é removida
    executarComDesfazerNaLinha(linha, { texto: `Removida: ${nome}`, confirmar: () => acaoMenu(() => removerItemMenuAPI(id)) });
}

/* ---------- Ordem ---------- */

/** Troca a categoria de lugar com a vizinha visível (as ativas) e regrava a ordem do grupo inteiro, inativas no fim. */
async function _catMover(id, direcao) {
    const todas = _catDoTipo(_catEstado.tipo);
    const ativas = todas.filter(c => c.status === 'Ativo');
    const i = ativas.findIndex(c => c.linha === id), j = i + direcao;
    if (i < 0 || j < 0 || j >= ativas.length) return;
    [ativas[i], ativas[j]] = [ativas[j], ativas[i]];
    const nova = [...ativas, ...todas.filter(c => c.status !== 'Ativo')];
    if (await salvarOrdemMenuAPI(nova.map((c, k) => ({ id: c.linha, ordem: k + 1 })))) await recarregarMenus();
}

function _catOrdenarAZ() {
    ordenarAlfabetico(_catEstado.tipo === 'entradas' ? 'categoriasReceita' : 'categoriasDespesa');
}

/* ---------- Desenho e eventos ---------- */

function _catDesenhar() {
    const sec = document.getElementById('secCategorias');
    if (!sec) return;
    sec.innerHTML = _catEstado.pagina ? _catHtmlPagina() : _catHtmlLista();
}

function _catAbrirDocs() {
    carregarModulo('docs').then(() => { if (typeof abrirDocsAssunto === 'function') abrirDocsAssunto('config', 'Palavras-chave das categorias'); })
        .catch(err => mostrarNotificacao(err.message, 'erro'));
}

function _catClique(e) {
    const alvo = e.target.closest('button, a, summary');
    if (!alvo) return;
    const d = alvo.dataset;
    if (d.catTipo) { _catEstado.tipo = d.catTipo; return _catDesenhar(); }
    if (d.catPaginaTipo) { _catLerCampos(); _catEstado.pagina.tipo = d.catPaginaTipo; return _catDesenhar(); }
    if ('catNova' in d) return _catAbrirPagina(null, _catEstado.tipo);
    if ('catAz' in d) return _catOrdenarAZ();
    if ('catMais' in d) { _catEstado.qtd[_catEstado.tipo] += 5; return _catDesenhar(); }
    if (d.catMover) return _catMover(Number(d.id), Number(d.catMover));
    if (d.catAbrir) { const item = _catPorId(Number(d.catAbrir)); if (item) _catAbrirPagina(item, item.categoriaTipo === 'entradas' ? 'entradas' : 'saidas'); return; }
    if ('catFechar' in d) return _catFecharPagina();
    if ('catSalvar' in d) return _catSalvar();
    if ('catStatus' in d) return _catAlternarStatus();
    if ('catRemover' in d) return _catRemover();
    if (d.catCor) return _catEscolherCor(d.catCor);
    if ('catCorAleatoria' in d) return _catEscolherCor(sortearCorNova());
    if (d.catPalavraDel != null) { _catEstado.pagina.palavras.splice(Number(d.catPalavraDel), 1); return _catRedesenharPalavras(); }
    if ('catPalavraAdd' in d) { const v = document.getElementById('catPalavraNova')?.value || ''; if (v.trim()) _catAdicionarPalavras(v); return; }
    if ('catPalavraPadrao' in d) { _catEstado.pagina.palavras = [...(PALAVRAS_CHAVE_PADRAO[_catEstado.pagina.nome] || [])]; return _catRedesenharPalavras(); }
    if ('catDocs' in d) { e.preventDefault(); return _catAbrirDocs(); }
}

/** Chamado a cada (re)desenho da aba Configurações: desenha a lista (ou a página aberta) e liga os eventos. */
function iniciarCategorias() {
    const sec = document.getElementById('secCategorias');
    if (!sec) return;
    if (_catEstado.pagina && _catEstado.pagina.id && !_catPorId(_catEstado.pagina.id)) _catEstado.pagina = null; // sumiu
    _catDesenhar();
    sec.addEventListener('click', _catClique);
    sec.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        if (e.target.id === 'catPalavraNova') { e.preventDefault(); if (e.target.value.trim()) _catAdicionarPalavras(e.target.value); }
        else if (e.target.id === 'catNome' || e.target.id === 'catDesc') { e.preventDefault(); _catSalvar(); }
    });
    sec.addEventListener('input', e => {
        if (e.target.id === 'catNome') { e.target.classList.remove('campo-invalido'); _catLerCampos(); }
        if (e.target.id === 'catCorLivre') _catEscolherCor(e.target.value);
    });
    sec.addEventListener('toggle', e => {
        if (e.target.classList && e.target.classList.contains('cat-inativas')) _catEstado.inativasAbertas = e.target.open;
    }, true);
}
