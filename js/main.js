/**
 * ARQUIVO PRINCIPAL
 * Inicialização e entrada da aplicação
 */

/**
 * Inicializa a aplicação quando o DOM está pronto
 */
document.addEventListener('DOMContentLoaded', async () => {
    progressoCarregamento(10); // tela de carregamento (0–100%) até o app estar montado

    // Adicionar CSS das animações
    adicionarEstilosDinamicos();

    // Tema claro/escuro
    configurarTema();

    // Mostrar/esconder valores do dashboard (olho — no lugar onde era o tema)
    configurarOlhoValores();

    // Reserva a faixa da barra de rolagem só quando ela existe de fato
    configurarGutterScroll();

    // Altura do topo fixo, pra menus sticky grudarem logo abaixo dele
    configurarAlturaTopo();

    // Configurar event listeners
    configurarEventListeners();

    // Exigir login (magic link). Sem sessão, mostra a tela de acesso e para aqui.
    const autenticado = await initAuth();
    if (!autenticado) {
        concluirCarregamento(true); // sai já: a tela de login aparece
        return;
    }
    progressoCarregamento(30);

    // Carregar menus (categorias, métodos, recorrências)
    // + feriados (nacionais calculados + do usuário, usados no dia útil): independentes, vão juntos
    await Promise.all([
        carregarMenus(),
        carregarFeriados().catch(e => console.warn('Feriados:', e)),
    ]);
    progressoCarregamento(55);

    // Estado inicial do formulário
    const dataInput = document.querySelector(SELECTORS.data);
    if (dataInput && !dataInput.value) aplicarDataPadrao(true);
    atualizarCampoParcelas();
    atualizarCampoCredito();
    atualizarLabelsPorTipo();

    // Carregar dados iniciais
    await carregarDados();
    progressoCarregamento(80);
    sincronizarDuplicatasAprovadasLocais();
    carregarSaldoContas();
    carregarFaturasBanco();
    // Já mostra o último saldo guardado e, em seguida, busca o atual na Pluggy
    atualizarSaldosPluggy(true);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') atualizarSaldosPluggy();
    });
    carregarConciliadas().then(() => atualizarUI());

    // Atualizar UI
    atualizarUI();
    progressoCarregamento(90);
    await esperarTelaMontada();
    concluirCarregamento();

    // Documentação: o módulo só é baixado no primeiro clique (e o clique é repetido quando ele chega)
    const linkDocs = document.getElementById('linkDocs');
    if (linkDocs) linkDocs.addEventListener('click', e => {
        e.preventDefault();
        carregarModulo('docs').then(() => linkDocs.click()).catch(err => mostrarNotificacao(err.message, 'erro'));
    }, { once: true });

    // Resumo compacto fixo (aparece ao rolar além do dashboard)
    configurarMiniResumo();

});

/**
 * Reserva a faixa da barra de rolagem (scrollbar-gutter) só quando o
 * conteúdo do <main> realmente precisa rolar. Fixo no CSS (sempre
 * reservado) deixava uma faixa vazia sobrando à direita da tela toda vez
 * que o conteúdo cabia sem rolar — que é a maioria das telas, já que o
 * dashboard é curto. A classe no <html> liga o scrollbar-gutter (ver
 * css/layout.css) só quando main.scrollHeight excede sua altura visível.
 */
function configurarGutterScroll() {
    const main = document.querySelector('main.main');
    if (!main) return;

    const sincronizar = () => {
        const temScroll = main.scrollHeight > main.clientHeight + 1;
        document.documentElement.classList.toggle('tem-scroll-conteudo', temScroll);
    };

    sincronizar();
    new ResizeObserver(sincronizar).observe(main);
    new MutationObserver(sincronizar).observe(main, { childList: true, subtree: true });
    window.addEventListener('resize', sincronizar);
}

/**
 * Publica a altura do topo fixo (.topo: header + barra de meses + pendências
 * + mini-resumo, que varia) em --altura-topo no <html>. Menus "sticky" das
 * páginas (ex.: sub-abas da Configuração) grudam logo abaixo dele ao rolar.
 */
function configurarAlturaTopo() {
    const topo = document.querySelector('.topo');
    if (!topo) return;
    // O topo é sticky (ocupa lugar na página): quando ele cresce ou encolhe (o resumo compacto que aparece ao rolar, o
    // aviso de pendências), tudo o que está embaixo anda junto. O Chrome compensa sozinho (overflow-anchor); o Safari do
    // iPhone não, e a lista pulava 84px ao abrir/fechar o olhinho ou trocar de página. Aqui a rolagem acompanha a
    // diferença, antes de a tela ser desenhada, e o que você está vendo fica parado.
    const nativo = window.CSS && CSS.supports && CSS.supports('overflow-anchor', 'auto');
    let altura = topo.offsetHeight;
    const sincronizar = () => {
        const nova = topo.offsetHeight;
        document.documentElement.style.setProperty('--altura-topo', nova + 'px');
        const d = nova - altura;
        altura = nova;
        if (d && !nativo && window.scrollY > 0) window.scrollTo({ top: window.scrollY + d, behavior: 'instant' });
    };
    sincronizar();
    new ResizeObserver(sincronizar).observe(topo);
}

/**
 * Mostra a barra de resumo compacto quando o card "Gasto diário" sai da tela
 * por cima (usuário rolou para além do dashboard).
 */
function configurarMiniResumo() {
    const alvo = document.querySelector('.summary-card.gasto-diario');
    const ref = document.querySelector('.month-bar');   // fundo da barra fixa (não muda ao abrir o mini)
    const mini = document.getElementById('miniResumo');
    const btnLanc = document.querySelector('.tabs [data-tab="adicionar"]');
    const linha2 = document.querySelector('.mini-linha2');
    const miniLanc = document.getElementById('miniLancamento');
    const miniProximos = document.getElementById('miniProximos');
    const miniEntradas = document.querySelector('.mini-box.entradas');
    const miniSaidas = document.querySelector('.mini-box.saidas');
    if (!alvo || !ref || !mini) return;

    // Caixas de Receita/Despesa: mesmo toggle dos cards do dashboard
    if (miniEntradas) miniEntradas.addEventListener('click', () => {
        mudarAba('entradas');
    });
    if (miniSaidas) miniSaidas.addEventListener('click', () => {
        mudarAba('saidas');
    });

    // "+ Lançamento" na 2ª linha da barra: abre o formulário
    if (miniLanc) miniLanc.addEventListener('click', () => {
        mudarAba('adicionar');
        const form = document.getElementById('adicionar');
        if (form) {
            form.scrollIntoView({ block: 'start' });
            const topo = document.querySelector('.topo');
            if (topo) window.scrollBy(0, -(topo.offsetHeight + 8));
        }
    });

    // "Próximos" na 2ª linha da barra: abre a aba de próximos lançamentos
    if (miniProximos) miniProximos.addEventListener('click', () => {
        mudarAba('proximas');
    });
    // Recorrências e Recentes: mesmos botões do topo, só o ícone
    document.getElementById('miniRecorrencias')?.addEventListener('click', () => { mudarAba('recorrencias'); });
    document.getElementById('miniRecentes')?.addEventListener('click', () => document.getElementById('btnRecentes')?.click());
    // Lixeira — divide com os outros três a coluna do "Gasto diário"
    document.getElementById('miniLixeira')?.addEventListener('click', () => {
        mudarAba('lixeira');
    });

    // Limite em scrollY (não em getBoundingClientRect ao vivo) — mostrar o
    // mini engorda a barra fixa (".topo" fica mais alta), o que empurra
    // TODO o conteúdo de baixo (inclusive o próprio "alvo") pra baixo; se a
    // decisão de mostrar/esconder reagir a essa medida ao vivo, o mini
    // pisca sem parar bem no limite (mostra -> empurra o card pra baixo ->
    // "não passou mais" -> esconde -> volta pro lugar -> "passou nte" ->
    // mostra de novo...). Em vez disso, mede a distância só enquanto o
    // mini está ESCONDIDO (estado "neutro", sem essa auto-interferência) e
    // reusa esse número até esconder de novo; some histerese (não é o
    // mesmo scrollY pra mostrar e pra esconder) pra folgar a borda.
    let raf = 0;
    let limiteMini = null;
    let limiteLinha2 = null;
    const HISTERESE = 16;

    const avaliar = () => {
        raf = 0;
        if (mini.hidden) {
            const fundoBarra = ref.getBoundingClientRect().bottom;
            limiteMini = window.scrollY + (alvo.getBoundingClientRect().bottom - fundoBarra);
            if (btnLanc) limiteLinha2 = window.scrollY + (btnLanc.getBoundingClientRect().bottom - fundoBarra);
        }
        if (limiteMini != null) {
            const mostrar = window.scrollY >= limiteMini + HISTERESE;
            const esconder = window.scrollY <= limiteMini - HISTERESE;
            if (mostrar && mini.hidden) mini.hidden = false;
            else if (esconder && !mini.hidden) mini.hidden = true;
        }
        // 2ª linha: aparece quando o botão "+ Lançamento" também sai de vista
        if (btnLanc && linha2 && limiteLinha2 != null) {
            const mostrarLinha2 = window.scrollY >= limiteLinha2 + HISTERESE;
            const esconderLinha2 = window.scrollY <= limiteLinha2 - HISTERESE;
            if (mostrarLinha2 && linha2.hidden) linha2.hidden = false;
            else if (esconderLinha2 && !linha2.hidden) linha2.hidden = true;
        }
    };
    const agendar = () => { if (!raf) raf = requestAnimationFrame(avaliar); };
    // Resize pode mudar onde os cards caem na página — força uma remedição
    // (só acontece de fato enquanto o mini está escondido, ver acima).
    const agendarComRemedicao = () => { mini.hidden = true; linha2 && (linha2.hidden = true); agendar(); };

    window.addEventListener('scroll', agendar, { passive: true });
    window.addEventListener('resize', agendarComRemedicao);
    avaliar();
}

/**
 * Tema claro/escuro: lê a preferência salva, liga o botão do cabeçalho.
 */
function configurarTema() {
    const btn = document.getElementById('btnTema');

    const temaEfetivo = () => {
        const attr = document.documentElement.dataset.theme;
        if (attr === 'dark' || attr === 'light') return attr;
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    };

    const aplicar = (tema) => {
        document.documentElement.dataset.theme = tema;
        try { localStorage.setItem('tema', tema); } catch (e) {}
        if (btn) btn.textContent = tema === 'dark' ? '☀️' : '🌙';
    };

    if (btn) {
        btn.textContent = temaEfetivo() === 'dark' ? '☀️' : '🌙';
        btn.addEventListener('click', () => aplicar(temaEfetivo() === 'dark' ? 'light' : 'dark'));
    }
}

/** Botão "olho" (olho fechado/aberto) — no lugar onde era o toggle de tema, na barra do
 *  mês (ver btnTema, que se mudou pro cabeçalho). */
const OLHO_FECHADO_SVG = `<svg viewBox="0 0 15 15" width="1.25em" height="1.25em" fill="none" aria-hidden="true" class="ico-olho"><path fill-rule="evenodd" clip-rule="evenodd" d="M14.765 6.076a.5.5 0 0 1 .159.689 9.5 9.5 0 0 1-1.554 1.898l1.201 1.201a.5.5 0 0 1-.707.707l-1.263-1.263a8.5 8.5 0 0 1-2.667 1.343l.449 1.677a.5.5 0 0 1-.966.258l-.458-1.709Q8.25 11 7.5 11t-1.46-.123l-.457 1.71a.5.5 0 1 1-.966-.26l.45-1.676a8.5 8.5 0 0 1-2.668-1.343l-1.263 1.263a.5.5 0 1 1-.707-.707l1.2-1.201A9.5 9.5 0 0 1 .077 6.765a.5.5 0 0 1 .848-.53 8.4 8.4 0 0 0 1.77 2.034A7.46 7.46 0 0 0 7.5 9.999c2.808 0 5.156-1.493 6.576-3.764a.5.5 0 0 1 .689-.16" fill="currentColor"/></svg>`;
const OLHO_ABERTO_SVG = `<svg viewBox="0 0 15 15" width="1.25em" height="1.25em" fill="none" aria-hidden="true" class="ico-olho"><path fill-rule="evenodd" clip-rule="evenodd" d="M7.5 11c-2.697 0-4.97-1.378-6.404-3.5C2.53 5.378 4.803 4 7.5 4s4.97 1.378 6.404 3.5C12.47 9.622 10.197 11 7.5 11m0-8C4.308 3 1.656 4.706.076 7.235a.5.5 0 0 0 0 .53C1.656 10.294 4.308 12 7.5 12s5.844-1.706 7.424-4.235a.5.5 0 0 0 0-.53C13.344 4.706 10.692 3 7.5 3m0 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4" fill="currentColor"/></svg>`;
/** Ícone/título de todos os botões "olho" (barra do mês e visão anual). */
function atualizarIconesOlho() {
    document.querySelectorAll('#btnOlhoValores, [data-anual-olho]').forEach(btn => {
        btn.innerHTML = valoresOcultos ? OLHO_FECHADO_SVG : OLHO_ABERTO_SVG;
        btn.title = valoresOcultos ? 'Mostrar valores' : 'Esconder valores';
    });
}

/** Liga/desliga a exibição dos valores (vale pro dashboard e pra visão anual). */
function alternarValoresOcultos() {
    valoresOcultos = !valoresOcultos;
    atualizarIconesOlho();
    atualizarResumo();
    if (document.getElementById('anualConteudo')?.children.length) _renderVisaoAnual();
}

function configurarOlhoValores() {
    const btn = document.getElementById('btnOlhoValores');
    if (!btn) return;
    atualizarIconesOlho();
    btn.addEventListener('click', alternarValoresOcultos);
}

function adicionarEstilosDinamicos() {
    const css = `
        /* Animações */
        @keyframes slideInDown {
            from {
                opacity: 0;
                transform: translateY(-20px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }
        
        @keyframes fadeOut {
            from {
                opacity: 1;
                transform: translateY(0);
            }
            to {
                opacity: 0;
                transform: translateY(-20px);
            }
        }
        
        /* Classes utilitárias */
        .empty-message {
            text-align: center;
            color: #9CA3AF;
            padding: 2rem;
            font-style: italic;
        }
        
        .sugestoes.hidden {
            display: none;
        }
        
        /* Loading state */
        .carregando {
            opacity: 0.6;
            pointer-events: none;
        }
    `;
    
    adicionarCSSDinamico(css);
}

/**
 * Função global para recarregar aplicação (útil no console)
 */
window.recarregarApp = async function(comBarra = false) {
    // comBarra: logo depois de entrar pela tela de login (ao voltar para a aba, recarrega por baixo, sem a tela de carregamento)
    if (comBarra) mostrarCarregamento(30);
    // Menus (formas de pagamento, cartões e vencimentos) e lançamentos recarregam juntos e só então a tela é redesenhada.
    // Antes os menus eram zerados aqui e voltavam por fora, depois do desenho: ao voltar para a aba (o Supabase avisa
    // SIGNED_IN de novo), a lista saía sem cartões e a fatura sumia até o próximo clique.
    await Promise.all([carregarMenus(), carregarDados()]);
    if (comBarra) progressoCarregamento(80);
    atualizarUI();
    if (comBarra) { await esperarTelaMontada(); concluirCarregamento(); }
};

/** Espera a tela terminar de montar (barra de meses ajustada à largura e com as bolinhas), com um teto de tempo:
 *  a tela de carregamento só sai depois disso, para não se ver os meses aparecendo. */
async function esperarTelaMontada() {
    const teto = ms => new Promise(r => setTimeout(r, ms));
    await Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), teto(400)]);
    await Promise.race([window._barraMesesPronta || Promise.resolve(), teto(2500)]);
}

/**
 * Função de debug para mostrar estado atual
 */
window.debug = function() {
    console.table(estadoApp);
};

/**
 * Tratamento de erros não capturados
 */
window.addEventListener('error', (event) => {
    console.error('❌ Erro não capturado:', event.error);
    mostrarNotificacao('❌ Erro na aplicação', 'erro');
});

/**
 * Tratamento de promessas não resolvidas
 */
window.addEventListener('unhandledrejection', (event) => {
    console.error('❌ Promise rejeitada:', event.reason);
    mostrarNotificacao('❌ Erro na requisição', 'erro');
});
