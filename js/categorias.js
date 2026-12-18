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
    pagina: null,                            // { id|null (nova), tipo, nome, descricao, cor, palavras[], status, limite }
    gasto: null                              // Map nome -> gasto do mês de hoje (limite mensal); null = ainda carregando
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

const _CAT_ALCA = '<svg viewBox="0 0 10 16" width="8" height="13" aria-hidden="true"><g fill="currentColor"><circle cx="2.5" cy="2.5" r="1.4"/><circle cx="7.5" cy="2.5" r="1.4"/><circle cx="2.5" cy="8" r="1.4"/><circle cx="7.5" cy="8" r="1.4"/><circle cx="2.5" cy="13.5" r="1.4"/><circle cx="7.5" cy="13.5" r="1.4"/></g></svg>';

function _catHtmlLinha(item, i, n, reordenavel) {
    const inativa = item.status !== 'Ativo';
    const desde = inativa && item.desativadoEm ? ` desde ${String(item.desativadoEm).slice(0, 10).split('-').reverse().join('/')}` : '';
    const qtdPalavras = (item.palavrasChave || []).length;
    const sub = [item.descricao, qtdPalavras ? `${qtdPalavras} palavra${qtdPalavras === 1 ? '' : 's'}-chave` : 'sem palavras-chave']
        .filter(Boolean).map(_catEsc).join(' · ');
    // ▲ em cima, alça de arrastar no meio, ▼ embaixo
    const setas = reordenavel ? `
        <div class="item-ordem">
            <button type="button" class="btn-icon btn-mini-seta" data-cat-mover="-1" data-id="${item.linha}" title="Mover para cima" aria-label="Mover ${_catEsc(item.nome)} para cima" ${i === 0 ? 'disabled' : ''}>▲</button>
            <span class="cat-alca" data-cat-alca title="Segure e arraste para mudar a ordem" aria-hidden="true">${_CAT_ALCA}</span>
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
                ${!inativa && _catLimiteHoje(item) ? _catHtmlUsoMini(item) : ''}
                ${inativa ? `<span class="item-status" title="Inativa${desde}">✗ Inativa</span>` : ''}
                <span class="cat-linha-ir" aria-hidden="true">›</span>
            </button>
        </div>`;
}

/** Uma lista só, de 5 em 5: as ativas (na ordem escolhida) e, sempre no fim, as inativas, sob o subtítulo "Inativas". */
function _catHtmlLista() {
    const tipo = _catEstado.tipo;
    const todas = _catDoTipo(tipo);
    const ativas = todas.filter(c => c.status === 'Ativo');
    const inativas = todas.filter(c => c.status !== 'Ativo');
    const lista = [...ativas, ...inativas];
    const qtd = Math.max(5, _catEstado.qtd[tipo]);
    const vistas = lista.slice(0, qtd);
    const faltam = lista.length - vistas.length;
    const rotulo = tipo === 'entradas' ? 'receita' : 'despesa';
    const linhas = vistas.map((c, i) => {
        const titulo = i === ativas.length ? '<p class="cat-subtitulo">Inativas</p>' : '';
        return titulo + (c.status === 'Ativo' ? _catHtmlLinha(c, i, ativas.length, true) : _catHtmlLinha(c, 0, 0, false));
    }).join('');
    return `
        ${_catHtmlSeletorTipo(tipo, 'data-cat-tipo')}
        <div class="cat-acoes">
            <button type="button" class="btn-tracejado" data-cat-nova><span class="tab-mais">+</span> Nova categoria</button>
            <button type="button" class="btn-tracejado btn-tracejado--leve" data-cat-az title="Ordenar as categorias de ${rotulo} de A a Z">A→Z</button>
            ${_catEstado.tipo === 'saidas' ? '<button type="button" class="btn-tracejado btn-tracejado--leve" data-cat-limites title="Todos os limites mensais, comparados com a receita do mês">' + ICONE_LIMITE + ' Limites</button>' : ''}
        </div>
        <div class="cat-lista">
            ${linhas || `<p class="empty-text">Nenhuma categoria de ${rotulo}.</p>`}
        </div>
        ${faltam > 0 ? `<button type="button" class="busca-ampla-btn cat-ver-mais" data-cat-mais>Ver mais ${Math.min(5, faltam)}</button>` : ''}`;
}

/* ---------- Página da categoria ---------- */

function _catHtmlPalavras(p) {
    const tags = p.palavras.length
        ? p.palavras.map((w, i) => `<span class="regra-palavra">${_catEsc(w)}<button type="button" class="regra-x" data-cat-palavra-del="${i}" aria-label="Remover ${_catEsc(w)}" title="Remover">×</button></span>`).join('')
        : '<span class="regra-nada">Nenhuma palavra: o app nunca sugere esta categoria sozinho.</span>';
    return `<div class="regra-palavras">${tags}</div>`;
}

const _CAT_ICO_SALVAR = '<svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3"/><rect x="7" y="13" width="10" height="8" rx="1"/></svg>';
const _CAT_ICO_PROIBIDO = '<svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>';
const _CAT_ICO_ATIVAR = '<svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.5 9"/></svg>';

/** Outras categorias (Despesa e Receita) que já usam essa cor. */
function _catMesmaCor(cor, idProprio) {
    const m = (typeof menusAtual !== 'undefined' && menusAtual) || {};
    const hex = paraHex(cor);
    return [...(m.categoriasDespesa || []), ...(m.categoriasReceita || [])]
        .filter(c => c.linha !== idProprio && paraHex(corDoItemMenu(c)) === hex);
}

function _catHtmlAvisoCor(p) {
    const iguais = _catMesmaCor(p.cor, p.id);
    if (!iguais.length) return '';
    const nomes = iguais.slice(0, 3).map(c => `<b>${_catEsc(c.nome)}</b>${c.categoriaTipo === p.tipo ? '' : ` (${c.categoriaTipo === 'entradas' ? 'receita' : 'despesa'})`}`);
    const resto = iguais.length > 3 ? ` e mais ${iguais.length - 3}` : '';
    return `⚠️ Mesma cor de ${nomes.join(', ')}${resto}`;
}

function _catAtualizarAvisoCor() {
    const el = document.getElementById('catAvisoCor');
    if (!el) return;
    const html = _catHtmlAvisoCor(_catEstado.pagina);
    el.innerHTML = html;
    el.hidden = !html;
}

function _catHtmlPagina() {
    const p = _catEstado.pagina;
    const item = p.id ? _catPorId(p.id) : null;
    const fixas = _catRegrasFixas(item, p.tipo);
    const rotulo = p.tipo === 'entradas' ? 'receita' : 'despesa';
    const cores = PALETA_CHIPS.map(c => `<button type="button" class="cor-opcao${paraHex(c) === paraHex(p.cor) ? ' sel' : ''}" data-cat-cor="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('');
    const aviso = _catHtmlAvisoCor(p);
    const botao = (attrs, ico, txt, cls) => `<button type="button" class="${cls}" ${attrs} title="${txt}" aria-label="${txt}">${ico}<span class="cat-acao-txt">${txt}</span></button>`;
    const acoes = [botao('data-cat-salvar', _CAT_ICO_SALVAR, p.id ? 'Salvar' : 'Adicionar', 'btn-submit')];
    if (p.id && !fixas.semDesativar) acoes.push(p.status === 'Ativo'
        ? botao('data-cat-status', _CAT_ICO_PROIBIDO, 'Desativar', 'btn-cancelar')
        : botao('data-cat-status', _CAT_ICO_ATIVAR, 'Ativar', 'btn-cancelar'));
    if (p.id && !fixas.semRemover) acoes.push(botao('data-cat-remover', ICONE_LIXEIRA, 'Remover', 'btn-cancelar cat-btn-remover'));
    return `
        <div class="cat-pagina">
            <div class="form-header">
                ${p.id
                    ? `<div class="cat-pagina-titulo">
                           <span class="cat-pagina-nome"><span class="chip" style="background:${_catEsc(p.cor)}">${_catEsc(p.nome || item?.nome || '')}</span><span class="cat-pagina-tipo">categoria de ${rotulo}</span></span>
                           <span class="cat-aviso-cor" id="catAvisoCor" ${aviso ? '' : 'hidden'}>${aviso}</span>
                       </div>`
                    : _catHtmlSeletorTipo(p.tipo, 'data-cat-pagina-tipo')}
                <button type="button" class="form-fechar" data-cat-fechar aria-label="Fechar" title="Fechar">✕</button>
            </div>
            ${p.id ? '' : `<span class="cat-aviso-cor" id="catAvisoCor" ${aviso ? '' : 'hidden'}>${aviso}</span>`}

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

            ${_catTemLimite(p) ? `<div class="form-group cat-limite">
                <label for="catLimite">Limite mensal <span class="cat-limite-desde">de ${_catNomeMes().toLowerCase()} em diante</span></label>
                <div class="cat-limite-linha">
                    <div class="cat-limite-campo"><span aria-hidden="true">R$</span><input type="text" id="catLimite" inputmode="numeric" autocomplete="off" placeholder="sem limite" value="${p.limite ? formatarValorParaCampo(p.limite) : ''}"></div>
                    <div class="cat-limite-uso" id="catLimiteUso">${_catHtmlUso(p)}</div>
                </div>
            </div>` : ''}

            <div class="form-group cat-cor">
                <div class="cat-cor-linha">
                    <label>Cor</label>
                    <div class="cat-cores">${cores}</div>
                </div>
                <div class="cat-cor-box">
                    <label class="cat-cor-amostra" title="Escolher qualquer cor">
                        <input type="color" id="catCorLivre" value="${paraHex(p.cor)}" aria-label="Cor personalizada">
                        <span class="cat-cor-hex" id="catCorHex">${paraHex(p.cor)}</span>
                    </label>
                    <button type="button" class="cat-cor-sorteio" data-cat-cor-aleatoria>🎲 Cor aleatória</button>
                </div>
            </div>

            <div class="form-group cat-palavras">
                <label for="catPalavraNova">Palavras-chave</label>
                <p class="menu-hint">Quando o bot do Telegram ou a importação do banco encontram uma destas palavras, sugerem esta categoria.
                    <a href="#" class="doc-link" data-cat-docs>Como funciona</a></p>
                <div id="catPalavras">${_catHtmlPalavras(p)}</div>
                <div class="cat-palavra-add">
                    <input type="text" id="catPalavraNova" class="regra-input" maxlength="60" placeholder="nova palavra (ou várias, separadas por vírgula)" autocomplete="off">
                    <button type="button" class="mini-btn" data-cat-palavra-add title="Adicionar" aria-label="Adicionar palavra"><span aria-hidden="true">+</span><span class="cat-add-txt">Adicionar</span></button>
                </div>
            </div>

            <div class="form-actions cat-pagina-acoes">${acoes.join('')}</div>
        </div>`;
}

function _catAbrirPagina(item, tipo) {
    _catEstado.pagina = item
        ? { id: item.linha, tipo, nome: item.nome, descricao: item.descricao || '', cor: corDoItemMenu(item), palavras: [...(item.palavrasChave || [])], status: item.status, limite: _catLimiteHoje(item) }
        : { id: null, tipo, nome: '', descricao: '', cor: sortearCorNova(), palavras: [], status: 'Ativo', limite: null };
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
    const lim = document.getElementById('catLimite');
    if (lim) p.limite = valorCampoParaNumero(lim) || null;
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
    const hex = document.getElementById('catCorHex');
    if (hex) hex.textContent = paraHex(cor);
    _catAjustarBolinhas();
    const chip = document.querySelector('.cat-pagina-titulo .chip');
    if (chip) chip.style.background = cor;
    _catAtualizarAvisoCor();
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
    // limite: muda daqui (mês de hoje) em diante; os meses que já passaram continuam com o que valia (ver definirLimiteDesde)
    if (p.tipo === 'saidas' && _catTemLimite(p)) campos.limites = definirLimiteDesde(p.id ? _catPorId(p.id)?.limites : [], mesDoLimite(new Date()), p.limite);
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
    await _catAplicarOrdem(nova.map(c => c.linha));
}

async function _catOrdenarAZ() {
    const todas = _catDoTipo(_catEstado.tipo).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
    if (await _catAplicarOrdem(todas.map(c => c.linha))) mostrarNotificacao('Ordenado de A a Z', 'sucesso');
}

/** Grava a ordem nova sem redesenhar a aba Configurações inteira (isso jogava a página para o topo):
 *  muda a lista na hora, salva e só então atualiza o dropdown do lançamento. Se falhar, recarrega tudo. */
async function _catAplicarOrdem(ids) {
    ids.forEach((id, k) => { const c = _catPorId(id); if (c) c.ordem = k + 1; });
    _catDesenhar();
    const ok = await salvarOrdemMenuAPI(ids.map((id, k) => ({ id, ordem: k + 1 })));
    if (!ok) { await recarregarMenus(); return false; }
    await carregarMenus();
    if (typeof atualizarUI === 'function') atualizarUI();
    return true;
}

/* ---------- Arrastar para mudar a ordem ---------- */
// Pela alça (⠿, entre ▲ e ▼) o arraste começa na hora; segurando a linha, começa depois de um instante parado
// (no celular, mexer o dedo antes disso continua sendo rolagem normal). Só as ativas se reordenam.
let _catArraste = null;      // { linha, lista, x, y, pointerId, ativo, timer }
let _catFimArraste = 0;      // quando o último arraste terminou (o clique que vem logo depois não abre a página)

function _catIdsVisiveis(lista) {
    return [...lista.querySelectorAll('.cat-linha.ativo')].map(l => Number(l.dataset.id));
}

function _catPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const linha = e.target.closest('.cat-linha.ativo');
    if (!linha || _catEstado.pagina || e.target.closest('.btn-mini-seta')) return;
    _catArraste = { linha, lista: linha.parentElement, x: e.clientX, y: e.clientY, pointerId: e.pointerId, ativo: false, timer: null };
    if (e.target.closest('[data-cat-alca]')) { e.preventDefault(); _catComecarArraste(); }
    else _catArraste.timer = setTimeout(_catComecarArraste, 350);
}

function _catComecarArraste() {
    const st = _catArraste;
    if (!st) return;
    st.ativo = true;
    st.antes = _catIdsVisiveis(st.lista).join();
    st.linha.classList.add('cat-arrastando');
    document.body.classList.add('cat-arrastando-body');
    try { st.linha.setPointerCapture(st.pointerId); } catch (_) { /* sem captura, os eventos vêm pela janela */ }
    if (navigator.vibrate) navigator.vibrate(12);
}

function _catPointerMove(e) {
    const st = _catArraste;
    if (!st || e.pointerId !== st.pointerId) return;
    if (!st.ativo) {
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 8) { clearTimeout(st.timer); _catArraste = null; } // virou rolagem
        return;
    }
    e.preventDefault();
    const irmas = [...st.lista.querySelectorAll('.cat-linha.ativo')].filter(l => l !== st.linha);
    const seguinte = irmas.find(l => { const r = l.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (seguinte) { if (st.linha.nextElementSibling !== seguinte) st.lista.insertBefore(st.linha, seguinte); }
    else if (irmas.length) { const ultima = irmas[irmas.length - 1]; if (ultima.nextElementSibling !== st.linha) ultima.after(st.linha); }
    if (e.clientY < 110) window.scrollBy(0, -10); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 10);
}

async function _catPointerUp(e) {
    const st = _catArraste;
    if (!st || (e.pointerId !== undefined && e.pointerId !== st.pointerId)) return;
    clearTimeout(st.timer);
    _catArraste = null;
    if (!st.ativo) return;
    st.linha.classList.remove('cat-arrastando');
    document.body.classList.remove('cat-arrastando-body');
    _catFimArraste = Date.now();
    const vistos = _catIdsVisiveis(st.lista);
    if (vistos.join() === st.antes) return;
    // ordem nova: as ativas visíveis como ficaram, as ativas ainda escondidas ("Ver mais") e, no fim, as inativas
    const todas = _catDoTipo(_catEstado.tipo);
    const resto = todas.filter(c => c.status === 'Ativo' && !vistos.includes(c.linha)).map(c => c.linha);
    const nova = [...vistos, ...resto, ...todas.filter(c => c.status !== 'Ativo').map(c => c.linha)];
    await _catAplicarOrdem(nova);
}

let _catArrasteLigado = false;
function _catLigarArraste(sec) {
    sec.addEventListener('pointerdown', _catPointerDown);
    sec.addEventListener('contextmenu', e => { if (_catArraste && e.target.closest('.cat-linha')) e.preventDefault(); }); // segurar no celular não abre o menu
    if (_catArrasteLigado) return;
    _catArrasteLigado = true;
    window.addEventListener('pointermove', _catPointerMove, { passive: false });
    window.addEventListener('pointerup', _catPointerUp);
    window.addEventListener('pointercancel', _catPointerUp);
    window.addEventListener('touchmove', e => { if (_catArraste && _catArraste.ativo) e.preventDefault(); }, { passive: false }); // arrastando: a página não rola junto
}

/* ---------- Desenho e eventos ---------- */

function _catDesenhar() {
    const sec = document.getElementById('secCategorias');
    if (!sec) return;
    sec.innerHTML = _catEstado.pagina ? _catHtmlPagina() : _catHtmlLista();
    _catAjustarBolinhas();
}

/** Bolinhas ao lado de "Cor": só as que cabem na largura (até as 18 da paleta), espalhadas por igual.
 *  Se a cor escolhida for uma das que não couberam, ela entra no lugar da última. */
function _catAjustarBolinhas() {
    const grade = document.querySelector('.cat-cores');
    if (!grade || !grade.children.length) return;
    const bolinhas = [...grade.children];
    bolinhas.forEach(b => { b.hidden = false; });
    const tam = bolinhas[0].getBoundingClientRect().width;
    if (!tam) return; // aba escondida: ajusta quando aparecer (ResizeObserver)
    const folga = 6;
    const cabem = Math.max(1, Math.min(bolinhas.length, Math.floor((grade.clientWidth + folga) / (tam + folga))));
    const visiveis = new Set(bolinhas.slice(0, cabem));
    const sel = bolinhas.find(b => b.classList.contains('sel'));
    if (sel && !visiveis.has(sel)) { visiveis.delete(bolinhas[cabem - 1]); visiveis.add(sel); }
    bolinhas.forEach(b => { b.hidden = !visiveis.has(b); });
}

function _catAbrirDocs() {
    carregarModulo('docs').then(() => { if (typeof abrirDocsAssunto === 'function') abrirDocsAssunto('config', 'Palavras-chave das categorias'); })
        .catch(err => mostrarNotificacao(err.message, 'erro'));
}

function _catClique(e) {
    const alvo = e.target.closest('button, a, summary');
    if (!alvo) return;
    if (Date.now() - _catFimArraste < 400) return; // soltou um arraste agora: não é clique
    const d = alvo.dataset;
    if (d.catTipo) { _catEstado.tipo = d.catTipo; return _catDesenhar(); }
    if (d.catPaginaTipo) { _catLerCampos(); _catEstado.pagina.tipo = d.catPaginaTipo; return _catDesenhar(); }
    if ('catNova' in d) return _catAbrirPagina(null, _catEstado.tipo);
    if ('catAz' in d) return _catOrdenarAZ();
    if ('catLimites' in d) return mudarAba('limites');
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
    if ('catDocs' in d) { e.preventDefault(); return _catAbrirDocs(); }
}

/** Chamado a cada (re)desenho da aba Configurações: desenha a lista (ou a página aberta) e liga os eventos. */
function iniciarCategorias() {
    const sec = document.getElementById('secCategorias');
    if (!sec) return;
    if (_catEstado.pagina && _catEstado.pagina.id && !_catPorId(_catEstado.pagina.id)) _catEstado.pagina = null; // sumiu
    _catDesenhar();
    sec.addEventListener('click', _catClique);
    _catLigarArraste(sec);
    if (window.ResizeObserver) new ResizeObserver(() => _catAjustarBolinhas()).observe(sec);
    sec.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        if (e.target.id === 'catPalavraNova') { e.preventDefault(); if (e.target.value.trim()) _catAdicionarPalavras(e.target.value); }
        else if (e.target.id === 'catNome' || e.target.id === 'catDesc') { e.preventDefault(); _catSalvar(); }
    });
    sec.addEventListener('input', e => {
        if (e.target.id === 'catNome') { e.target.classList.remove('campo-invalido'); _catLerCampos(); }
        if (e.target.id === 'catCorLivre') _catEscolherCor(e.target.value);
        if (e.target.id === 'catLimite') { mascaraValorMoeda(e.target); _catLerCampos(); _catAtualizarUso(); }
    });
    _catCarregarGasto();
}

/* ---------- Limite mensal ---------- */
// O gasto é somado pela data do lançamento no mês de hoje (js/api.js: somarGastoPorCategoria); o bot mostra a mesma conta.

/** Limite da categoria no mês de hoje (histórico em menu_itens.limites). */
function _catLimiteHoje(item) {
    return item ? limiteNoMes(item.limites, mesDoLimite(new Date())) : null;
}

/** Categoria que aceita limite: só despesa, e nunca o Estorno (ele abate a fatura, não é gasto). */
function _catTemLimite(p) {
    return p.tipo === 'saidas' && p.nome !== CATEGORIA_ESTORNO;
}

async function _catCarregarGasto() {
    const hoje = new Date();
    _catEstado.gasto = await carregarGastoPorCategoriaAPI(hoje.getMonth() + 1, hoje.getFullYear());
    if (_catEstado.pagina) _catAtualizarUso();
    else if (document.getElementById('secCategorias')) _catDesenhar();
}

/** {gasto, limite, pct, nivel} da categoria no mês; nivel: 'ok' (até 79%), 'alerta' (80–99%) ou 'passou' (100% ou mais). */
function _catUso(nome, limite) {
    const gasto = Math.max(0, (_catEstado.gasto && _catEstado.gasto.get(nome)) || 0);
    const pct = limite > 0 ? Math.floor(gasto / limite * 100) : 0;
    return { gasto, limite, pct, nivel: gasto >= limite ? 'passou' : pct >= 80 ? 'alerta' : 'ok' };
}

function _catNomeMes() {
    const m = new Date().toLocaleDateString('pt-BR', { month: 'long' });
    return m.charAt(0).toUpperCase() + m.slice(1);
}

function _catHtmlUso(p) {
    if (!(p.limite > 0)) return '<span class="cat-limite-dica">O bot avisa quanto do limite já foi usado a cada lançamento.</span>';
    if (!_catEstado.gasto) return '<span class="cat-limite-dica">Calculando o gasto do mês</span>';
    const u = _catUso(p.id ? (_catPorId(p.id)?.nome || p.nome) : String(p.nome || '').trim(), p.limite); // o gasto está no nome salvo
    const passou = u.nivel === 'passou' && u.gasto > u.limite ? ` · passou ${formatarMoeda(u.gasto - u.limite)}` : '';
    return `<div class="cat-uso cat-uso--${u.nivel}">
        <div class="cat-uso-txt">${_catNomeMes()}: <b>${formatarMoeda(u.gasto)}</b> de ${formatarMoeda(u.limite)} (${u.pct}%)${passou}</div>
        <div class="cat-uso-barra"><span style="width:${Math.min(100, u.pct)}%"></span></div>
    </div>`;
}

/** Na lista: só o percentual, com a cor do nível. */
function _catHtmlUsoMini(item) {
    if (!_catEstado.gasto) return '';
    const u = _catUso(item.nome, _catLimiteHoje(item));
    return `<span class="cat-uso-mini cat-uso--${u.nivel}" title="${_catNomeMes()}: ${formatarMoeda(u.gasto)} de ${formatarMoeda(u.limite)}">${u.pct}%</span>`;
}

function _catAtualizarUso() {
    const el = document.getElementById('catLimiteUso');
    if (el && _catEstado.pagina) el.innerHTML = _catHtmlUso(_catEstado.pagina);
}
