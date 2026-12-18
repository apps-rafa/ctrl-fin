/**
 * EVENTOS E INTERAÇÕES
 * Handlers e event listeners
 */

/**
 * Configura todos os event listeners
 */
function configurarEventListeners() {
    ligarCalendarioDeMeses();
    ligarSwipeDoMes();
    ligarNavegacao();
    ligarCamposDoFormulario();
    ligarReajusteResponsivo();
}

/** Tira de meses, setas, "casinha" e a faixa de saldo em contas. */
function ligarCalendarioDeMeses() {
    // Navegação de calendário: tira de meses (clique seleciona de verdade),
    // setas laterais andam a janela E mudam a seleção junto — o mês do meio
    // é sempre o selecionado — + "casinha" (volta pro mês vigente). O ano
    // ao lado é fixo no vigente, sem interação.
    const mesesLista = document.getElementById('mesesLista');
    if (mesesLista) mesesLista.addEventListener('click', e => {
        const btn = e.target.closest('.mes-btn');
        if (!btn) return;
        const ano = parseInt(btn.dataset.ano, 10);
        const mes = parseInt(btn.dataset.mes, 10);
        if (Number.isNaN(ano) || Number.isNaN(mes)) return;
        estadoApp.mesAtual = new Date(ano, mes, 1);
        recarregarDados();
    });
    const mesesSetaEsq = document.getElementById('mesesSetaEsq');
    if (mesesSetaEsq) mesesSetaEsq.addEventListener('click', () => {
        estadoApp.mesAtual = new Date(estadoApp.mesAtual.getFullYear(), estadoApp.mesAtual.getMonth() - 1, 1);
        recarregarDados();
    });
    const mesesSetaDir = document.getElementById('mesesSetaDir');
    if (mesesSetaDir) mesesSetaDir.addEventListener('click', () => {
        estadoApp.mesAtual = new Date(estadoApp.mesAtual.getFullYear(), estadoApp.mesAtual.getMonth() + 1, 1);
        recarregarDados();
    });
    const btnMesAtual = document.getElementById('btnMesAtual');
    if (btnMesAtual) btnMesAtual.addEventListener('click', () => {
        // Casinha = "voltar ao início": além do mês vigente, fecha tudo o que estiver aberto (Despesas, Receitas,
        // Configurações, Próximos, Recentes, busca, Visão anual, Documentação...)
        fecharAbas();
        const busca = document.getElementById('buscaGlobal');
        if (busca) busca.value = '';
        const buscaLimpar = document.getElementById('buscaLimpar');
        if (buscaLimpar) buscaLimpar.hidden = true;
        atualizarBuscaGlobal();
        window.scrollTo(0, 0);
        const hoje = new Date();
        estadoApp.mesAtual = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
        recarregarDados();
    });
    // Saldo em contas: com mais de uma conta, tocar na faixa mostra/esconde o saldo de cada uma.
    const saldoContasEl = document.getElementById('saldoContas');
    if (saldoContasEl) {
        const alternar = () => {
            if (!saldoContasEl.classList.contains('saldo-contas--toggle')) return;
            estadoApp.saldoContasAberto = !estadoApp.saldoContasAberto;
            atualizarResumo();
        };
        saldoContasEl.addEventListener('click', alternar);
        saldoContasEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } });
    }
}

/** Swipe no dashboard troca o mês (e o redimensionamento atualiza o calendário). */
function ligarSwipeDoMes() {
    // Swipe no dashboard troca o mês, com animação: o painel acompanha o dedo,
    // ao soltar (além de ~25% da largura ou gesto rápido) o mês atual sai pro
    // lado e o novo entra vindo do lado oposto — como se cada mês fosse um
    // painel próprio. Abaixo disso, volta pro lugar. Esquerda = mês seguinte.
    const dashboardEl = document.querySelector('.dashboard');
    if (dashboardEl) {
        let g = null; // { x, y, t, horizontal, dx }
        let animando = false;
        const T_SAIDA = 'transform .18s ease-in, opacity .18s ease-in';
        const T_ENTRADA = 'transform .22s ease-out, opacity .22s ease-out';

        // Estilos com !important inline: o animations.css tem regras globais
        // !important que zeram transform/transition (inclusive em :hover, que no
        // toque fica "preso" no último elemento tocado).
        const ajustarTransicao = v => dashboardEl.style.setProperty("transition", v, "important");
        const mover = (dx, opacidade) => {
            dashboardEl.style.setProperty("transform", `translateX(${dx}px)`, "important");
            dashboardEl.style.setProperty("opacity", String(opacidade), "important");
        };
        const limpar = () => { dashboardEl.style.removeProperty("transition"); dashboardEl.style.removeProperty("transform"); dashboardEl.style.removeProperty("opacity"); };

        dashboardEl.addEventListener('touchstart', e => {
            if (animando || e.touches.length !== 1) { g = null; return; }
            const t = e.touches[0];
            g = { x: t.clientX, y: t.clientY, t: Date.now(), horizontal: false, dx: 0 };
            ajustarTransicao('none');
        }, { passive: true });

        dashboardEl.addEventListener('touchmove', e => {
            if (!g) return;
            const t = e.touches[0];
            const dx = t.clientX - g.x, dy = t.clientY - g.y;
            if (!g.horizontal) {
                if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) g.horizontal = true;
                else if (Math.abs(dy) > 10) { g = null; limpar(); return; } // é rolagem vertical
                else return;
            }
            g.dx = dx;
            const larg = dashboardEl.offsetWidth || 1;
            mover(dx * 0.9, Math.max(0.35, 1 - Math.abs(dx) / (larg * 1.2)));
        }, { passive: true });

        const soltar = async cancelar => {
            const gesto = g; g = null;
            if (!gesto || !gesto.horizontal) { limpar(); return; }
            const larg = dashboardEl.offsetWidth || 1;
            const rapido = Math.abs(gesto.dx) > 40 && (Date.now() - gesto.t) < 250;
            if (cancelar || (Math.abs(gesto.dx) < larg * 0.25 && !rapido)) {
                ajustarTransicao(T_ENTRADA); mover(0, 1);
                setTimeout(limpar, 240);
                return;
            }
            const sentido = gesto.dx < 0 ? 1 : -1; // esquerda = +1 mês
            const d = estadoApp.mesAtual;
            estadoApp.mesAtual = new Date(d.getFullYear(), d.getMonth() + sentido, 1);
            animando = true;
            // sai pro lado do gesto enquanto os dados do novo mês carregam
            ajustarTransicao(T_SAIDA);
            mover(-sentido * larg, 0);
            await Promise.all([recarregarDados(), new Promise(r => setTimeout(r, 190))]);
            // entra vindo do lado oposto
            ajustarTransicao('none');
            mover(sentido * larg, 0);
            void dashboardEl.offsetWidth; // força o reflow antes de animar
            ajustarTransicao(T_ENTRADA);
            mover(0, 1);
            setTimeout(() => { limpar(); animando = false; }, 240);
        };
        dashboardEl.addEventListener('touchend', () => soltar(false), { passive: true });
        dashboardEl.addEventListener('touchcancel', () => soltar(true), { passive: true });
    }
    window.addEventListener('resize', debounce(() => {
        atualizarCalendarioNav();
    }, 150));
}

/** Tipo do formulário, abas, engrenagem, modos das listas, busca e cards do dashboard. */
function ligarNavegacao() {
    // Seletor de tipo (Despesa/Receita) do formulário "Novo lançamento" —
    // escopado: "Próximas" tem seu próprio filtro com a mesma classe
    // .tipo-btn, e não deve disparar mudarTipoTransacao().
    const tipoButtons = document.querySelectorAll(`${SELECTORS.formTransacao} .tipo-btn`);
    tipoButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const tipo = btn.dataset.tipo;
            mudarTipoTransacao(tipo);
        });
    });
    
    // Abas
    const tabButtons = document.querySelectorAll('.tab-btn');
    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.tab;
            mudarAba(tab);
        });
    });

    // Engrenagem "Configuração" na barra do mês: abre/fecha (toggle)
    const btnConfig = document.getElementById('btnConfig');
    if (btnConfig) btnConfig.addEventListener('click', () => mudarAba('menus'));
    document.getElementById('btnAnual')?.addEventListener('click', () => mudarAba('anual'));

    // Aba Despesas: alternar "Por recorrência" / "Por método" / "Por categoria"
    // — toggle: sem nenhum ligado, fica em ordem cronológica.
    const modoSaidas = document.getElementById('modoSaidas');
    if (modoSaidas) modoSaidas.addEventListener('click', e => {
        const btn = e.target.closest('.modo-btn');
        if (btn) definirModoListaSaidas(btn.dataset.modo);
    });

    // Aba Receitas: alternar "Por recorrência" / "Por categoria"
    const modoEntradas = document.getElementById('modoEntradas');
    if (modoEntradas) modoEntradas.addEventListener('click', e => {
        const btn = e.target.closest('.modo-btn');
        if (btn) definirModoListaEntradas(btn.dataset.modo);
    });

    // Ícone do funil: desliga o filtro ativo (se nenhum estiver ligado, não
    // faz nada) — mesmo efeito de clicar de novo no botão já ativo.
    document.getElementById('modoSaidasIcone')?.addEventListener('click', () => {
        if (modoListaSaidas !== 'cronologica') {
            definirModoListaSaidas(modoListaSaidas);
        }
    });
    document.getElementById('modoEntradasIcone')?.addEventListener('click', () => {
        if (modoListaEntradas !== 'cronologica') {
            definirModoListaEntradas(modoListaEntradas);
        }
    });

    // Busca em tempo real (Receitas/Despesas) — filtra a cada tecla, funciona
    // igual em qualquer modo de visualização (ver _filtrarPorBusca em js/ui.js).
    const buscaGlobalEl = document.getElementById('buscaGlobal');
    document.getElementById('btnRecentes')?.addEventListener('click', () => {
        if (document.body.classList.contains('aba-por-cima')) { // resultado estava por baixo de uma aba: traz pra frente
            if (document.getElementById('resultadoBusca')?.dataset.recentes === '1') { document.body.classList.remove('aba-por-cima'); return; }
        }
        document.body.classList.remove('aba-por-cima');
        const box = document.getElementById('resultadoBusca');
        if (box && !box.hidden && box.dataset.recentes === '1') atualizarBuscaGlobal(); // toggle: fecha
        else mostrarRecemLancados(5);
    });
    new MutationObserver(sincronizarBotoesTopo).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const buscaLimparEl = document.getElementById('buscaLimpar');
    const sincronizarBuscaLimpar = () => { if (buscaLimparEl) buscaLimparEl.hidden = !buscaGlobalEl.value; };
    if (buscaGlobalEl) buscaGlobalEl.addEventListener('input', () => {
        document.body.classList.remove('aba-por-cima');
        sincronizarBuscaLimpar();
        atualizarBuscaGlobal();
    });
    if (buscaLimparEl) buscaLimparEl.addEventListener('click', () => {
        document.body.classList.remove('aba-por-cima');
        buscaGlobalEl.value = '';
        sincronizarBuscaLimpar();
        atualizarBuscaGlobal();
        buscaGlobalEl.focus();
    });

    // "✕" das páginas (Receita, Despesa, Recorrências, Recentes, Próximos): no mesmo lugar do "✕" do formulário de lançamento.
    // Recentes mora na área da busca: fecha como o toggle do botão Recentes; as outras fecham a aba.
    document.addEventListener('click', e => {
        const x = e.target.closest('[data-fechar-pagina]');
        if (!x) return;
        e.preventDefault(); e.stopPropagation();
        if (x.closest('#resultadoBusca')) { atualizarBuscaGlobal(); return; }
        // Volta para a página de onde veio (ex.: Limites aberta de Configurações → Categorias), como o toque de novo no botão da aba
        const atual = x.closest('.tab-content')?.id;
        const volta = _abaAnterior;
        fecharAbas();
        if (volta && volta !== atual) mudarAba(volta);
    }, true);

    // "✕" do formulário de lançamento: cancela a edição (voltando pra tela de
    // origem) ou, num lançamento novo, só fecha a aba.
    const fecharFormEl = document.getElementById('fecharFormulario');
    if (fecharFormEl) fecharFormEl.addEventListener('click', () => {
        if (estadoApp.editandoId) cancelarEdicaoTransacao(true);
        if (document.getElementById('adicionar')?.classList.contains('active')) fecharAbas();
    });

    // Cards de Receitas/Despesas do dashboard abrem/fecham a aba correspondente
    // (toggle) — agora que os botões de aba "Despesas"/"Receitas" saíram da
    // barra de navegação, o card é o único jeito de abrir E fechar essa
    // visão, então precisa do toggle que mudarAba() já tem embutido.
    document.querySelector('.summary-card.entradas')?.addEventListener('click', () => mudarAba('entradas'));
    document.querySelector('.summary-card.saidas')?.addEventListener('click', () => mudarAba('saidas'));
    // "Cartão virou": leva ao mês da fatura dessas compras, já em Despesas com o filtro Forma de pagamento e os cartões de crédito abertos
    document.getElementById('cartaoVirou')?.addEventListener('click', abrirMesDoCartaoVirou);
}

/** Clique no card "Cartão virou": vai para a competência das compras pós-fechamento (o mês seguinte), abre Despesas
 *  agrupada por forma de pagamento e deixa abertos os grupos de cartão de crédito. */
async function abrirMesDoCartaoVirou() {
    const itens = estadoApp.creditoPosFechamento || [];
    const m = estadoApp.mesAtual;
    const comps = itens.map(t => String(t.competencia || '').slice(0, 10)).filter(Boolean).sort();
    estadoApp.mesAtual = comps.length ? parseDataLocal(comps[0]) : new Date(m.getFullYear(), m.getMonth() + 1, 1);
    await recarregarDados();
    if (document.querySelector('.tab-content.active')?.id !== 'saidas') mudarAba('saidas');
    modoListaSaidas = 'metodo';
    try { localStorage.setItem('modoListaSaidas', 'metodo'); } catch (_) {}
    _setFiltroGrupoBarra('saida', 'metodo', null);
    atualizarSaidasLista();
    const menus = (estadoApp.menus && (estadoApp.menus.metodosTodos || estadoApp.menus.metodos)) || [];
    const cartoes = new Set(menus.filter(x => x.metodoKind === 'Crédito').map(rotuloMetodo));
    itens.forEach(t => t.metodo && cartoes.add(t.metodo));
    const lista = document.querySelector(SELECTORS.saidasLista);
    lista?.querySelectorAll('details.rec-grupo[data-nome]').forEach(d => { if (cartoes.has(d.dataset.nome)) d.open = true; });
    document.getElementById('saidas')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Formulário de lançamento: campos, máscaras, parcelas, exclusão e sugestões. */
function ligarCamposDoFormulario() {
    // Formulário
    const form = document.querySelector(SELECTORS.formTransacao);
    if (form) {
        form.addEventListener('submit', submeterFormulario);
    }
    
    // Método -> mostra campo de competência se for Crédito
    const metodo = document.querySelector(SELECTORS.metodo);
    if (metodo) metodo.addEventListener('change', () => {
        // Saindo da forma desativada (ver preencherDropdownMetodos): avisa que ela some deste menu ao salvar
        const inativo = estadoApp.metodoInativoEdicao;
        if (inativo && metodo.value !== inativo && !metodo.dataset.avisouInativo) {
            metodo.dataset.avisouInativo = '1';
            mostrarNotificacao(`"${inativo}" está desativada: trocando por outra forma, ela some deste menu (só volta se for reativada em Configurações > Menus)`, 'info');
        }
        if (metodo.value === inativo) delete metodo.dataset.avisouInativo;
        atualizarCampoCredito();
    });

    // Apagar o lançamento direto da tela de edição
    const excluirEdicao = document.getElementById('excluirEdicao');
    if (excluirEdicao) excluirEdicao.addEventListener('click', excluirEdicaoTransacao);
    const editarRecEdicao = document.getElementById('editarRecorrenciaEdicao');
    if (editarRecEdicao) editarRecEdicao.addEventListener('click', () => abrirRecorrenciaDoLancamento(Number(editarRecEdicao.dataset.recId)));


    // Campo Data: máscara dd/mm/aaaa + recalcular competência
    const dataInput = document.querySelector(SELECTORS.data);
    if (dataInput) {
        ligarCampoData(dataInput);
        dataInput.addEventListener('input', () => {
            mascaraDataBR(dataInput);
            dataInput.dataset.vazio = dataInput.value.trim() ? '' : '1'; // apagou de propósito: lançamento sem data (só o mês)
            // Guarda a data digitada pelo usuário (para restaurar ao desmarcar
            // "pagar no vencimento" ou sair de uma recorrência que calcula a data)
            if (!dataInput.readOnly) dataInput.dataset.userVal = dataInput.value;
            recalcularCompetencia();
            atualizarCampoParcelas();
            // (o mês digitado aqui NÃO muda o mês do calendário no topo)
        });
    }

    // Competência (mês): select de tricode; marca como editado manualmente
    const compInput = document.getElementById('competencia');
    if (compInput) {
        compInput.addEventListener('change', () => {
            compInput.dataset.editado = '1';
        });
    }


    // Botões "+" para criar categoria/método sem sair do lançamento
    const btnCat = document.getElementById('btnNovaCategoria');
    if (btnCat) btnCat.addEventListener('click', abrirNovaCategoria);
    const btnMet = document.getElementById('btnNovoMetodo');
    if (btnMet) btnMet.addEventListener('click', abrirNovoMetodo);

    // Valor: máscara de banco (dígitos entram como centavos, da direita pra
    // esquerda — ver mascaraValorMoeda em utils.js).
    const valorInput = document.querySelector(SELECTORS.valor);
    if (valorInput) {
        valorInput.addEventListener('input', () => {
            mascaraValorMoeda(valorInput);
            atualizarValorTotal();
        });
    }
    // Parcelas: a caixa mostra "à vista"/"Nx" formatado; ao focar, some o
    // texto formatado e vira dígito cru pra facilitar editar (o setter da
    // setinha ▲▼ não passa por aqui focado, então já dispara formatado).
    const parcInput = document.getElementById('parcelas');
    if (parcInput) {
        parcInput.addEventListener('focus', () => {
            parcInput.value = String(_parcelasNumero(parcInput));
        });
        parcInput.addEventListener('input', () => {
            soNumeros(parcInput, 2);
            atualizarCampoParcelas();
        });
        parcInput.addEventListener('blur', () => {
            atualizarCampoParcelas();
        });
    }

    // Setinhas ▲▼ de "Parcelas": aumentam/diminuem 1 e disparam o mesmo
    // "input" que digitar direto no campo dispararia.
    document.querySelectorAll('[data-stepper]').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.stepper);
            if (!input || input.readOnly || input.disabled) return;
            const min = parseInt(btn.dataset.min, 10) || 1;
            const max = parseInt(btn.dataset.max, 10) || 99;
            const dir = parseInt(btn.dataset.dir, 10) || 0;
            // parseInt já ignora o "x"/"à vista" formatado (para no primeiro
            // caractere não-numérico) — "à vista" vira NaN, tratado como min.
            let v = parseInt(input.value, 10);
            if (Number.isNaN(v)) v = min;
            v = Math.min(max, Math.max(min, v + dir));
            input.value = (input.id === 'parcelas') ? _parcelasTexto(v) : String(v);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });

    // Campo de categoria para sugestões (opcional)
    const categoriaInput = document.querySelector(SELECTORS.categoria);
    if (categoriaInput && categoriaInput.tagName === 'INPUT') {
        categoriaInput.addEventListener('input', mostrarSugestoes);
        categoriaInput.addEventListener('blur', ocultarSugestoes);
    } else if (categoriaInput) {
        categoriaInput.addEventListener('change', atualizarCampoMetodoReceita);
    }
}

/** Reavalia rótulos e valores do dashboard quando a largura muda. */
function ligarReajusteResponsivo() {
    // Reavalia labels curtos/longos e campos "sozinhos" quando a largura muda
    let rTimer;
    window.addEventListener('resize', () => {
        clearTimeout(rTimer);
        rTimer = setTimeout(() => {
            if (document.getElementById('adicionar')?.classList.contains('active')) {
                atualizarCampoParcelas();
            }
        }, 150);
    });

    // Idem pros valores do dashboard (Receita/Despesa/Balanço/Gasto diário
    // e o botão "Próximos" do resumo compacto) — a largura do card muda com
    // a tela, então o que cabia pode deixar de caber (ou sobrar espaço).
    let dTimer;
    window.addEventListener('resize', () => {
        clearTimeout(dTimer);
        dTimer = setTimeout(ajustarFontesDashboard, 150);
    });
    // Reajusta sempre que os cards mudarem de tamanho (ficaram visíveis, mudou o layout, fonte carregou):
    // só no resize da janela o estouro do Balanço/Gasto diário voltava a cada vez
    let rafAjuste = 0;
    const reajustar = () => { cancelAnimationFrame(rafAjuste); rafAjuste = requestAnimationFrame(ajustarFontesDashboard); };
    if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(reajustar);
        document.querySelectorAll('.dashboard .summary-card').forEach(c => ro.observe(c));
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(reajustar);
    window.addEventListener('load', reajustar);
}

/**
 * Muda tipo de transação (entrada/saída)
 */
function mudarTipoTransacao(tipo) {
    const mudou = estadoApp.tipoAtual !== tipo;
    const anterior = estadoApp.tipoAtual;
    // saindo da despesa: lembra a forma de pagamento e as parcelas (a receita não tem), pra voltar como estavam
    if (mudou && anterior === 'saidas') {
        estadoApp.memoriaDespesa = { metodo: document.querySelector(SELECTORS.metodo)?.value || '', parcelas: document.getElementById('parcelas')?.value || '' };
    }
    estadoApp.tipoAtual = tipo;

    // Atualizar botões — escopado ao formulário: "Próximas" reusa a mesma
    // classe .tipo-btn pro filtro dela, então um seletor global aqui acaba
    // grudando o "active" no botão errado (o da outra tela).
    const formEl = document.querySelector(SELECTORS.formTransacao);
    formEl?.querySelectorAll('.tipo-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    formEl?.querySelector(`.tipo-btn[data-tipo="${tipo}"]`)?.classList.add('active');

    // Atualizar campo oculto
    const tipoField = document.querySelector(SELECTORS.tipoTransacao);
    if (tipoField) tipoField.value = tipo;

    // Trocar receita <-> despesa NÃO zera o formulário: data, valor, mês, descrição (e a categoria, se existir nos dois tipos)
    // continuam como estavam; a forma de pagamento e as parcelas voltam quando se volta para despesa.

    atualizarLabelsPorTipo();
    _restaurarMemoriaDespesa(tipo);
    atualizarCampoParcelas();

    // Recarregar menus para o novo tipo — se o usuário trocar de tipo antes
    // dos menus carregarem pela 1a vez (ex.: clicou rápido, "+ Lançamento"
    // recém aberto), reaplica a visibilidade dos campos depois que os dados
    // chegarem, pra não ficar com um estado calculado antes de tempo.
    carregarMenus().then(() => {
        if (estadoApp.tipoAtual !== tipo) return; // trocou de novo enquanto carregava
        atualizarLabelsPorTipo();
        _restaurarMemoriaDespesa(tipo);
        atualizarCampoParcelas();
    });
}

/** Voltando para despesa: repõe a forma de pagamento e as parcelas de antes (se ainda existirem e o campo estiver vazio). */
function _restaurarMemoriaDespesa(tipo) {
    const mem = estadoApp.memoriaDespesa;
    if (tipo !== 'saidas' || !mem) return;
    const sel = document.querySelector(SELECTORS.metodo);
    if (sel && (!sel.value || sel.value === estadoApp.metodoAutoReceita) && mem.metodo && [...sel.options].some(o => o.value === mem.metodo)) {
        estadoApp.metodoAutoReceita = null;
        sel.value = mem.metodo;
        atualizarCampoCredito();
        const p = document.getElementById('parcelas');
        if (p && mem.parcelas) p.value = mem.parcelas;
    }
}

/**
 * Muda aba ativa
 */
/** Desativa todas as abas (nenhum conteúdo aberto) */
let _abaAnterior = null; // memória de 1 nível: a aba que estava aberta antes da atual
/** Botões do topo (Recorrências / Recentes / Próximos / ...): só o que está NA FRENTE fica destacado. Com a busca ou os
 *  Recentes na frente (sem aba por cima), nenhuma aba fica "ligada"; com uma aba por cima, o Recentes desliga. */
function sincronizarBotoesTopo() {
    const corpo = document.body;
    const buscaNaFrente = corpo.classList.contains('buscando') && !corpo.classList.contains('aba-por-cima');
    const recentesNaFrente = buscaNaFrente && document.getElementById('resultadoBusca')?.dataset.recentes === '1';
    document.getElementById('btnRecentes')?.classList.toggle('active', recentesNaFrente);
    const ativa = document.querySelector('.tab-content.active')?.id;
    document.querySelectorAll('.acoes-topo [data-tab]').forEach(b => b.classList.toggle('active', !buscaNaFrente && b.dataset.tab === ativa));
    // Mesmos destaques nos ícones da barra compacta (2ª linha do topo ao rolar)
    document.getElementById('miniRecentes')?.classList.toggle('active', recentesNaFrente);
    [['miniRecorrencias', 'recorrencias'], ['miniProximos', 'proximas'], ['miniLixeira', 'lixeira']].forEach(([id, aba]) =>
        document.getElementById(id)?.classList.toggle('active', !buscaNaFrente && aba === ativa));
    // Caixas de Receita/Despesa da barra compacta: destacadas quando a aba delas está aberta
    [['.mini-box.entradas', 'entradas'], ['.mini-box.saidas', 'saidas']].forEach(([sel, aba]) =>
        document.querySelector(sel)?.classList.toggle('active', !buscaNaFrente && aba === ativa));
}

function fecharAbas() {
    _abaAnterior = null;
    document.body.classList.remove('aba-por-cima');
    document.body.classList.remove('modo-anual', 'modo-docs');
    _sairDoModoEdicaoSeAtivo();
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('[data-tab], #btnConfig').forEach(b => b.classList.remove('active'));
    document.getElementById('btnConfig')?.setAttribute('aria-pressed', 'false');
    resetarModosListaParaCronologica();
    sincronizarBotoesTopo();
}

function mudarAba(novaAba) {
    const ativa = document.querySelector('.tab-content.active')?.id;

    // Saindo do formulário em edição por outra aba: a busca volta ANTES de decidir quem fica na frente
    if (ativa === 'adicionar' && novaAba !== ativa) _sairDoModoEdicaoSeAtivo();

    // Busca / Recentes na tela: a aba pedida abre POR CIMA dela (o resultado fica guardado
    // por baixo e volta quando essa aba for fechada).
    const sobBusca = document.body.classList.contains('buscando') && !document.body.classList.contains('aba-por-cima') && !(novaAba === ativa && ativa === 'adicionar');
    if (sobBusca) {
        document.body.classList.add('aba-por-cima');
        _abaAnterior = null;
        if (novaAba === ativa) return; // já era a aba aberta por baixo: só passa pra frente
    } else if (novaAba === ativa) {
        // Clicar na aba já aberta a fecha; a que estava por baixo (memória de 1 nível) volta.
        const volta = _abaAnterior;
        fecharAbas(); // também tira 'aba-por-cima' (o resultado da busca reaparece)
        if (volta && volta !== novaAba) mudarAba(volta);
        return;
    }
    if (ativa && !sobBusca) _abaAnterior = ativa;
    // Visão anual é página única: esconde o resto do app; qualquer outra aba a fecha
    document.body.classList.toggle('modo-anual', novaAba === 'anual');
    document.body.classList.toggle('modo-docs', novaAba === 'docs'); // Documentação também é página única
    if (novaAba === 'anual' || novaAba === 'docs') window.scrollTo(0, 0);

    // Trocar pra outra aba com uma edição em andamento em "Adicionar"
    // cancela essa edição sozinho (sem "×" dedicado, ver _sairDoModoEdicaoSeAtivo).

    // Abrir a nova aba fecha automaticamente qualquer outra.
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.remove('active');
    });
    document.querySelectorAll('[data-tab], #btnConfig').forEach(btn => {
        btn.classList.remove('active');
    });

    // Adicionar classe active
    document.getElementById(novaAba)?.classList.add('active');
    document.querySelector(`[data-tab="${novaAba}"]`)?.classList.add('active');
    document.getElementById('btnConfig')?.setAttribute('aria-pressed', String(novaAba === 'menus'));
    sincronizarBotoesTopo();

    // Receita/Despesa/Próximas sempre abrem no filtro Cronológica, nunca no
    // modo em que a aba ficou da última vez.
    if (['entradas', 'saidas', 'proximas'].includes(novaAba)) {
        resetarModosListaParaCronologica();
    }

    // Ações específicas
    if (novaAba === 'entradas') {
        atualizarEntradasLista();
    } else if (novaAba === 'saidas') {
        atualizarSaidasLista();
    } else if (novaAba === 'pendencias') {
        renderPendencias();
    } else if (novaAba === 'recorrencias') {
        iniciarRecorrencias();
    } else if (novaAba === 'proximas') {
        // Carregar próximas transações
        atualizarProximasTransacoes();
    } else if (novaAba === 'anual') {
        // Visão anual: o módulo é baixado na 1ª vez; iniciarVisaoAnual (liga os cliques da página) roda uma vez só
        carregarModulo('anual').then(() => {
            if (!window._anualIniciado) { window._anualIniciado = true; iniciarVisaoAnual(); }
            carregarVisaoAnual(true);
        }).catch(err => mostrarNotificacao(err.message, 'erro'));
    } else if (novaAba === 'limites') {
        // Limites: módulo baixado na 1ª vez; recarrega categorias e gasto do mês da barra do topo a cada abertura
        carregarModulo('limites').then(() => { iniciarLimites(); limitesDescartarRascunho(); abrirLimites(); }).catch(err => mostrarNotificacao(err.message, 'erro'));
    } else if (novaAba === 'lixeira') {
        carregarLixeira();
    } else if (novaAba === 'menus') {
        // Carregar aba de gerenciamento de menus
        carregarAbaMenus();
    } else if (novaAba === 'adicionar' && !estadoApp.editandoId) {
        // Abrir "+ Lançamento" novo: começa sempre limpo e coerente
        limparFormulario();
    }
}

/** Foto dos campos do formulário de lançamento (valores crus + marcas internas), pra devolvê-los iguais. */
function _fotoFormulario() {
    const v = sel => document.querySelector(sel);
    const comp = document.getElementById('competencia');
    const data = v(SELECTORS.data);
    return {
        tipo: v(SELECTORS.tipoTransacao)?.value || 'saidas',
        data: data?.value || '', dataVazio: data?.dataset.vazio || '', dataUserVal: data?.dataset.userVal || '', dataRef: data?.dataset.ref || '',
        valor: v(SELECTORS.valor)?.value || '',
        categoria: v(SELECTORS.categoria)?.value || '',
        categoriaAbatida: document.getElementById('categoriaAbatida')?.value || '',
        foraDoLimite: !!document.getElementById('foraDoLimite')?.checked,
        descricao: v(SELECTORS.descricao)?.value || '',
        metodo: v(SELECTORS.metodo)?.value || '',
        parcelas: document.getElementById('parcelas')?.value || '',
        competencia: comp?.value || '', compEditado: comp?.dataset.editado || '', compRef: comp?.dataset.ref || '',
    };
}

/** Devolve o formulário ao que a foto guardou (mesma ordem da edição: tipo, categoria, método, parcelas, mês). */
function _restaurarFormulario(f) {
    if (document.querySelector('.tab-content.active')?.id !== 'adicionar') mudarAba('adicionar');
    const v = sel => document.querySelector(sel);
    const form = v(SELECTORS.formTransacao);
    estadoApp.tipoAtual = f.tipo;
    const tipoField = v(SELECTORS.tipoTransacao);
    if (tipoField) tipoField.value = f.tipo;
    form?.querySelectorAll('.tipo-btn').forEach(b => b.classList.toggle('active', b.dataset.tipo === f.tipo));
    atualizarLabelsPorTipo();
    const data = v(SELECTORS.data);
    if (data) {
        data.value = f.data;
        data.dataset.vazio = f.dataVazio;
        if (f.dataUserVal) data.dataset.userVal = f.dataUserVal; else delete data.dataset.userVal;
        if (f.dataRef) data.dataset.ref = f.dataRef; else delete data.dataset.ref;
    }
    v(SELECTORS.valor).value = f.valor;
    v(SELECTORS.categoria).value = f.categoria;
    v(SELECTORS.descricao).value = f.descricao;
    atualizarCampoMetodoReceita();
    atualizarCampoAbate(f.categoriaAbatida);
    const fora = document.getElementById('foraDoLimite'); if (fora) fora.checked = !!f.foraDoLimite;
    preencherDropdownMetodos();
    v(SELECTORS.metodo).value = f.metodo;
    const parc = document.getElementById('parcelas');
    if (parc && f.parcelas) parc.value = f.parcelas;
    const comp = document.getElementById('competencia');
    if (comp) {
        comp.value = f.competencia;
        if (f.compEditado) comp.dataset.editado = f.compEditado; else delete comp.dataset.editado;
        if (f.compRef) comp.dataset.ref = f.compRef; else delete comp.dataset.ref;
    }
    atualizarCampoParcelas();
    atualizarCampoCredito();
}

/** Aviso "Lançamento adicionado" com Desfazer (5 s): o lançamento já foi gravado; desfazer apaga o(s) criado(s) e devolve o formulário preenchido. */
function _avisarLancamentoAdicionado(criadas, foto) {
    const ids = (Array.isArray(criadas) ? criadas : [criadas]).map(t => t && t.id).filter(Boolean);
    executarComDesfazer({
        texto: 'Lançamento adicionado',
        confirmar: async () => {},
        aoDesfazer: async () => {
            if (ids.length) {
                const { error } = await desfazerCriacaoAPI(ids);
                if (error) { console.error(error); mostrarNotificacao('Não consegui desfazer', 'erro'); return; }
            }
            _restaurarFormulario(foto);
            await recarregarDados();
        },
    });
}

/**
 * Submete formulário de transação
 */
async function submeterFormulario(e) {
    e.preventDefault();
    
    const dados = obterDadosFormulario();
    
    // Validar
    const validacao = validarFormularioTransacao(dados);
    if (!validacao.valido) {
        mostrarNotificacao('❌ ' + validacao.erro, 'erro');
        return;
    }
    
    const foiEdicao = !!estadoApp.editandoId;
    const abaOrigem = estadoApp.abaOrigemEdicao;

    try {
        if (foiEdicao) {
            await editarTransacaoAPI({ id: estadoApp.editandoId, ...dados });
            mostrarNotificacao('✓ Transação atualizada!', 'sucesso');
            estadoApp.voltandoDaEdicao = true; // a tela de origem (busca incluída) volta inteira depois
            cancelarEdicaoTransacao(false);
        } else {
            const foto = _fotoFormulario(); // pro "Desfazer" devolver o formulário todo preenchido
            const criadas = await adicionarTransacaoAPI(dados);
            limparFormulario();
            _avisarLancamentoAdicionado(criadas, foto);
            // Depois de lançar, a interface volta no MESMO tipo do último
            // lançamento (Receita/Despesa) pra encadear vários. Abrir "+
            // Lançamento" de novo (mudarAba) continua começando em Despesa.
            if (dados.tipo && dados.tipo !== 'saidas') {
                document.querySelector('#formTransacao .tipo-btn[data-tipo="' + dados.tipo + '"]')?.click();
            }
        }

        // Recarregar dados
        await recarregarDados();

        if (foiEdicao) {
            // Edição volta EXATAMENTE para a tela onde o usuário estava
            voltarTelaAposEdicao(abaOrigem);
        }
        // Lançamento novo: fica no formulário em branco (já foi limpo acima),
        // pra encadear vários lançamentos seguidos sem trocar de aba.

    } catch (error) {
        console.error('Erro ao salvar transação:', error);
        mostrarNotificacao('❌ Erro ao salvar transação', 'erro');
    }
}

/**
 * Mostra sugestões de categorias
 */
function mostrarSugestoes(e) {
    const valor = e.target.value.toLowerCase();
    const container = document.querySelector(SELECTORS.categoriaSugestoes);
    
    if (!container) return;
    
    const listaTipo = estadoApp.tipoAtual === 'entradas'
        ? estadoApp.menus.categoriasReceita
        : estadoApp.menus.categoriasDespesa;
    const categorias = (listaTipo && listaTipo.length > 0)
        ? listaTipo
        : (CATEGORIAS_PADRAO[estadoApp.tipoAtual] || []);
    
    if (!valor) {
        container.classList.add('hidden');
        return;
    }
    
    const filtradas = categorias.filter(cat =>
        cat.toLowerCase().includes(valor)
    );
    
    if (filtradas.length === 0) {
        container.classList.add('hidden');
        return;
    }
    
    let html = '';
    filtradas.forEach(cat => {
        html += `<div class="sugestao-item" onclick="selecionarSugestao('${cat}')">${cat}</div>`;
    });
    
    container.innerHTML = html;
    container.classList.remove('hidden');
}

/**
 * Oculta sugestões após delay
 */
function ocultarSugestoes() {
    setTimeout(() => {
        const container = document.querySelector(SELECTORS.categoriaSugestoes);
        if (container) container.classList.add('hidden');
    }, 200);
}

/**
 * Seleciona uma sugestão
 */
function selecionarSugestao(categoria) {
    const categoriaField = document.querySelector(SELECTORS.categoria);
    if (categoriaField) {
        categoriaField.value = categoria;
        document.querySelector(SELECTORS.categoriaSugestoes)?.classList.add('hidden');
        document.querySelector(SELECTORS.valor)?.focus();
    }
}

/**
 * Controles dentro de <summary> (ordem de criação, filtros do grupo, A→Z, +,
 * Aceitar/Apagar todas) são <span role="button" tabindex="0"> em vez de
 * <button> — botão dentro de <summary> é HTML inválido (o Chrome sinaliza).
 * Um span não ativa com Enter/Espaço sozinho: este handler faz isso, e
 * preventDefault impede que o Espaço/Enter também abra/feche o <details>.
 */
document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const ctrl = e.target.closest && e.target.closest("summary [role=\"button\"]");
    if (!ctrl) return;
    e.preventDefault();
    ctrl.click();
});
