/**
 * FUNÇÕES UTILITÁRIAS
 * Formatação, validação, notificações
 */

/** Texto (descrição do banco, nome de conta, termo de busca...) pronto para entrar em HTML: nunca vira marcação. */
function escaparHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Formata um valor numérico como moeda brasileira
 */
/** Ícone dos limites mensais (velocímetro), usado no botão de Categorias e na página Limites. */
const ICONE_LIMITE = '<svg class="ico-limite" viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 17a9 9 0 1 1 17 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.6" fill="currentColor" stroke="none"/><path d="M6.6 9.6l1 .8M12 6v1.2M17.4 9.6l-1 .8"/></svg>';

function formatarMoeda(valor) {
    const n = Number(valor) || 0;
    const semCentavos = Math.round(n * 100) % 100 === 0;
    return new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
        minimumFractionDigits: semCentavos ? 0 : 2,
        maximumFractionDigits: 2
    }).format(n);
}

/**
 * Valida se um campo está preenchido
 */
function validarCampo(valor) {
    return valor !== null && valor !== undefined && valor.toString().trim() !== '';
}

/**
 * Valida um formulário de transação
 */
function validarFormularioTransacao(dados) {
    // Receita (entradas) não tem forma de pgto.
    const rotulo = { data: 'a data', valor: 'o valor', metodo: 'a forma de pgto.', categoria: 'a categoria' };
    const obrig = dados.tipo === 'saidas'
        ? ['data', 'valor', 'metodo', 'categoria']
        : ['data', 'valor', 'categoria'];

    for (const campo of obrig) {
        if (!validarCampo(dados[campo])) {
            return { valido: false, erro: `Preencha ${rotulo[campo] || campo}` };
        }
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dados.data)) {
        return { valido: false, erro: 'Data inválida — use dd/mm' };
    }

    if (isNaN(parseFloat(dados.valor)) || parseFloat(dados.valor) <= 0) {
        return { valido: false, erro: 'O valor precisa ser maior que zero' };
    }

    // Parcelada: dia do vencimento vem do cadastro do cartão (não é mais
    // perguntado no formulário) — só confere se o cartão tem um cadastrado.
    if (dados.tipoRecorrencia === 'Parcelada') {
        if (!(parseInt(dados.diaRecorrencia, 10) >= 1 && parseInt(dados.diaRecorrencia, 10) <= 31)) {
            return { valido: false, erro: 'Esse cartão não tem um dia de vencimento cadastrado — edite-o em Configurações > Formas de pagamento' };
        }
        if (!(parseInt(dados.parcelas, 10) >= 1)) {
            return { valido: false, erro: 'Informe em quantas parcelas' };
        }
    }

    return { valido: true };
}

// ===== Máscaras / conversão de datas (dd/mm — o ano vem do mês em exibição) =====

const MESES_TRI = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
/** número do mês (1-12 ou '01'..'12') -> tricode "SET" */
function mesTri(m) { return MESES_TRI[(parseInt(m, 10) || 0) - 1] || ''; }

/**
 * Máscara de valor em dinheiro, igual a de app de banco: o usuário só digita
 * dígitos, e eles vão entrando da DIREITA pra esquerda como centavos — "1"
 * vira "0,01", "150" vira "1,50", "15000" vira "150,00". Backspace apaga o
 * último dígito (o de trás), não precisa mirar numa posição especial. Não dá
 * pra editar "no meio" do número — é assim em qualquer banco.
 */
function mascaraValorMoeda(input) {
    const centavos = input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12);
    input.value = centavos ? (parseInt(centavos, 10) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
}

/** Valor numérico (float) de um campo com mascaraValorMoeda — "1.234,56" -> 1234.56. */
function valorCampoParaNumero(input) {
    const centavos = String(input?.value ?? '').replace(/\D/g, '');
    return centavos ? parseInt(centavos, 10) / 100 : 0;
}

/** Formata um número pro campo de valor mascarado (usado ao abrir edição). */
function formatarValorParaCampo(numero) {
    const n = Number(numero) || 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Máscara dd/mm (sem ano — ele já está definido no mês em exibição).
 * - Ao DIGITAR: insere a "/" e preserva a posição do cursor.
 * - Ao APAGAR: não reinsere a "/" nem reformata (evita a barra "pular pra
 *   frente"). A "/" volta sozinha quando o usuário digitar de novo.
 */
function mascaraDataBR(input) {
    const original = input.value;
    const digitos = original.replace(/\D/g, '').slice(0, 4);
    const anteriores = input.dataset.qtdDigitos ? +input.dataset.qtdDigitos : digitos.length;
    input.dataset.qtdDigitos = String(digitos.length);

    if (digitos.length < anteriores) {
        const limpo = original.replace(/[^\d/]/g, '').replace(/\/{2,}/g, '/').slice(0, 5);
        if (limpo !== original) input.value = limpo;
        return;
    }

    const caret = (input.selectionStart != null) ? input.selectionStart : original.length;
    const digitosAntesDoCaret = original.slice(0, caret).replace(/\D/g, '').length;

    let out = digitos;
    if (digitos.length > 2) out = digitos.slice(0, 2) + '/' + digitos.slice(2);
    if (out === original) return;
    input.value = out;

    let pos = 0, vistos = 0;
    while (pos < out.length && vistos < digitosAntesDoCaret) {
        const c = out.charCodeAt(pos);
        if (c >= 48 && c <= 57) vistos++;
        pos++;
    }
    try { input.setSelectionRange(pos, pos); } catch (_) {}
}

/** 'YYYY-MM-DD' -> 'dd/mm' */
function isoParaDiaMes(iso) {
    const m = String(iso).slice(0, 10).match(/^\d{4}-(\d{2})-(\d{2})$/);
    return m ? `${m[2]}/${m[1]}` : '';
}

/** 'dd/mm' (ano = mês em exibição) ou 'dd/mm/aaaa' -> 'YYYY-MM-DD' (ou '') */
function dataCampoParaISO(valor) {
    const s = String(valor || '').trim();
    const curto = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (curto) {
        // 'dd/mm' sem ano: o ano que deixa a data mais perto da referência — a data original do item em
        // edição (data-ref 'YYYY-MM') ou o mês em exibição. Editar uma compra de 13/12/2026 vendo a fatura
        // de jan/2027 mantém 2026 (antes virava 13/12/2027).
        const ref = String(document.querySelector(SELECTORS.data)?.dataset.ref || '').match(/^(\d{4})-(\d{2})/);
        const d = (typeof estadoApp !== 'undefined' && estadoApp.mesAtual) ? estadoApp.mesAtual : new Date();
        const refAno = ref ? +ref[1] : d.getFullYear(), refMes = ref ? +ref[2] : d.getMonth() + 1;
        const dif = parseInt(curto[2], 10) - refMes;
        const ano = dif > 6 ? refAno - 1 : dif < -6 ? refAno + 1 : refAno;
        return parseDataBR(`${curto[1]}/${curto[2]}/${ano}`);
    }
    return parseDataBR(s);
}

/** Data padrão do formulário: SEMPRE o dia de hoje, como 'dd/mm' — independe
 *  do mês selecionado na navegação do calendário no topo. */
function dataPadraoDiaMes() {
    const hoje = new Date();
    return `${String(hoje.getDate()).padStart(2, '0')}/${String(hoje.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Aplica a data padrão no campo #data.
 * force=true: sempre (limpar formulário, carga inicial, troca de tipo).
 * force=false: só se o usuário ainda não mexeu no campo (ex.: navegou de mês).
 */
function aplicarDataPadrao(force) {
    const el = document.querySelector(SELECTORS.data);
    if (!el) return;
    if (typeof estadoApp !== 'undefined' && estadoApp.editandoId) return;
    // Campo travado (readOnly) nunca foi digitado pelo usuário — o valor ali é
    // sempre calculado (vencimento do cartão, próximo dia útil etc.), então
    // sempre pode ser recalculado pro mês novo, mesmo sem force=true.
    if (!force && el.dataset.vazio === '1') return; // o usuário apagou a data de propósito (lançamento sem data)
    if (force) delete el.dataset.vazio;
    if (!force && !el.readOnly && el.value && el.value !== el.dataset.padrao) return;
    const nova = dataPadraoDiaMes();
    el.value = nova;
    el.dataset.padrao = nova;
    el.dataset.qtdDigitos = String((nova.match(/\d/g) || []).length);
    delete el.dataset.userVal;
    recalcularCompetencia();
    atualizarCampoParcelas();
}

/** Liga a máscara de data num input: keydown (backspace na "/") + sincroniza o
 *  contador de dígitos ao focar (o valor pode ter sido setado por código). */
function ligarCampoData(input) {
    if (!input || input.dataset.dataLigado) return;
    input.dataset.dataLigado = '1';
    input.addEventListener('keydown', mascaraDataKeydown);
    input.addEventListener('focus', () => {
        input.dataset.qtdDigitos = String((input.value.match(/\d/g) || []).length);
        // Entrou pelo teclado (Tab): cursor no começo, pra já digitar por cima.
        // Com o mouse o cursor fica onde o usuário clicou.
        setTimeout(() => {
            try { if (input.matches(':focus-visible')) input.setSelectionRange(0, 0); } catch (_) {}
        }, 0);
    });
}

/** keydown p/ campos de data: Backspace logo depois de uma "/" apaga o dígito antes dela */
function mascaraDataKeydown(e) {
    const input = e.target;
    // Modo "sobrescrever" (como a tecla Insert): digitar um número troca o
    // dígito que está sob o cursor em vez de empurrar o resto — dá pra
    // corrigir só o dia ou só o mês sem apagar tudo.
    if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey
        && input.selectionStart === input.selectionEnd && input.value.length) {
        let p = input.selectionStart;
        if (input.value[p] === '/') p++;
        if (p < input.value.length) {
            e.preventDefault();
            input.value = input.value.slice(0, p) + e.key + input.value.slice(p + 1);
            const prox = input.value[p + 1] === '/' ? p + 2 : p + 1;
            try { input.setSelectionRange(prox, prox); } catch (_) {}
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
    }
    if (e.key !== 'Backspace') return;
    if (input.selectionStart !== input.selectionEnd || input.selectionStart < 2) return;
    if (input.value[input.selectionStart - 1] !== '/') return;
    e.preventDefault();
    const p = input.selectionStart;
    input.value = input.value.slice(0, p - 2) + input.value.slice(p - 1); // tira o dígito, mantém a "/"
    try { input.setSelectionRange(p - 2, p - 2); } catch (_) {}
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 'dd/mm/aaaa' ou 'dd/mm/aa' -> 'YYYY-MM-DD' (ou '' se incompleto/ inválido) */
function parseDataBR(str) {
    const m = String(str).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    if (!m) return '';
    let [, d, mo, y] = m;
    d = +d; mo = +mo; y = +y;
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Mantém um input só com dígitos, limitado a `max` caracteres */
function soNumeros(input, max) {
    input.value = input.value.replace(/\D/g, '').slice(0, max);
}

/**
 * Diálogo modal simples (sem alert/confirm nativos).
 * @param {{titulo?:string, texto:string, acoes?:Array<{label:string, primario?:boolean, onClick?:Function}>}}
 */
function mostrarDialogo({ titulo, texto, corpoHTML, acoes }) {
    const ov = document.createElement('div');
    ov.className = 'dialogo-overlay';
    ov.innerHTML = `
        <div class="dialogo">
            ${titulo ? `<h3>${titulo}</h3>` : ''}
            ${texto ? `<p>${texto}</p>` : ''}
            ${corpoHTML ? `<div class="dialogo-corpo">${corpoHTML}</div>` : ''}
            <div class="dialogo-acoes"></div>
        </div>`;
    const fechar = () => ov.remove();
    const box = ov.querySelector('.dialogo-acoes');
    (acoes && acoes.length ? acoes : [{ label: 'OK' }]).forEach(a => {
        const b = document.createElement('button');
        if (/^Salvar/.test(a.label)) b.innerHTML = comDisquete(a.label); else b.textContent = a.label;
        b.className = a.perigo ? 'btn-perigo' : (a.primario ? 'btn-add' : 'btn-cancelar');
        b.onclick = async () => {
            // onClick recebe (ov, fechar); se retornar true, mantém o diálogo aberto
            const manter = a.onClick ? await a.onClick(ov, fechar) : false;
            if (manter !== true) fechar();
        };
        box.appendChild(b);
    });
    ov.addEventListener('click', e => { if (e.target === ov) fechar(); });
    document.body.appendChild(ov);
    const primeiro = ov.querySelector('.dialogo-corpo input, .dialogo-corpo select');
    if (primeiro) primeiro.focus();
    return ov;
}

/** Ícone de lixeira (SVG, herda a cor do texto) — usado no lugar do emoji em todos os botões de apagar. */
const ICONE_LIXEIRA = '<svg class="ico-lixeira" viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

/** Ícone de lápis (SVG, herda a cor do texto) — usado no lugar do emoji nos botões de editar. */
const ICONE_LAPIS = '<svg class="ico-lapis" viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" aria-hidden="true"><path d="M18 2L22 6M2 22L3.2764 17.3199C3.35968 17.0145 3.40131 16.8619 3.46523 16.7195C3.52199 16.5931 3.59172 16.4729 3.67332 16.3609C3.76521 16.2348 3.87711 16.1229 4.1009 15.8991L14.4343 5.56569C14.6323 5.36768 14.7313 5.26867 14.8455 5.23158C14.9459 5.19895 15.0541 5.19895 15.1545 5.23158C15.2687 5.26867 15.3677 5.36768 15.5657 5.56569L18.4343 8.43431C18.6323 8.63232 18.7313 8.73133 18.7684 8.84549C18.8011 8.94591 18.8011 9.05409 18.7684 9.15451C18.7313 9.26867 18.6323 9.36768 18.4343 9.56569L8.1009 19.8991C7.87711 20.1229 7.76521 20.2348 7.63908 20.3267C7.52709 20.4083 7.40692 20.478 7.28052 20.5348C7.13815 20.5987 6.98548 20.6403 6.68014 20.7236L2 22Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Ícone de disquete (SVG, herda a cor do texto) — botão Salvar quando falta espaço para o texto. */
/** Rótulo de botão de salvar: disquete + texto (todo botão "Salvar…" do app usa). */
function comDisquete(texto = 'Salvar') { return ICONE_DISQUETE + texto; }
const ICONE_DISQUETE = '<svg class="ico-disquete" viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/></svg>';

/** Texto vindo do banco sem endereço de site ("apple.com/bill" -> "Apple"): campos preenchidos
 *  sozinhos não devem trazer link (no Telegram viravam link com pré-visualização). */
function limparLinks(t) {
    return String(t == null ? '' : t).replace(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+)\.(?:com|net|org|io|app|co|me|tv|gov|edu|br)(?:\.[a-z]{2})?(?:\/\S*)?/gi, (_m, nome) => nome.charAt(0).toUpperCase() + nome.slice(1));
}

/** 'YYYY-MM-01' -> 'mm/aaaa' */
function competenciaParaBR(iso) {
    const m = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})/);
    return m ? `${m[2]}/${m[1]}` : '';
}

/** 'YYYY-MM-01' -> 'MM' (só o mês) */
function mesDeCompetencia(iso) {
    const m = String(iso).slice(0, 10).match(/^\d{4}-(\d{2})/);
    return m ? m[1] : '';
}

/** 'MM' (mês) -> 'YYYY-MM-01' (ou ''). O ano é o que deixa o mês mais perto da referência: o mês original
 * do item em edição (data-ref 'YYYY-MM') ou, num lançamento novo, o mês em exibição. Assim um item de
 * jan/2027 trocado para "12" vai para dez/2026 (e não dez/2027), e "01" vendo dez/2026 vai para jan/2027. */
function competenciaDeMes(mm) {
    const mo = parseInt(String(mm).replace(/\D/g, ''), 10);
    if (!(mo >= 1 && mo <= 12)) return '';
    const ref = String(document.getElementById('competencia')?.dataset.ref || '').match(/^(\d{4})-(\d{2})/);
    let refAno, refMes;
    if (ref) { refAno = +ref[1]; refMes = +ref[2]; }
    else {
        const d = (typeof estadoApp !== 'undefined' && estadoApp.mesAtual) ? estadoApp.mesAtual : new Date();
        refAno = d.getFullYear(); refMes = d.getMonth() + 1;
    }
    const dif = mo - refMes; // mais de 6 meses de distância: o mesmo mês no ano vizinho fica mais perto
    const ano = dif > 6 ? refAno - 1 : dif < -6 ? refAno + 1 : refAno;
    return `${ano}-${String(mo).padStart(2, '0')}-01`;
}

/* ---------- Tela de carregamento (#carregandoApp, no index.html) ----------
 * Cobre o app enquanto ele monta (login, menus, lançamentos, barra de meses), com uma barra de 0 a 100%.
 * Cada etapa real chama progressoCarregamento(pct): a barra corre até ali em passos curtos (a animação é feita aqui —
 * o CSS global do app desliga transições de largura) e, parada entre etapas, anda sozinha bem devagar (nunca parece
 * travada e nunca passa de 90% antes do fim). concluirCarregamento() leva a 100% e some com fade. */
let _caAtual = 0, _caAlvo = 0, _caTimer = null, _caLimite = null, _caAoChegar100 = null;
function _caPintar() {
    const el = document.getElementById('carregandoApp');
    if (!el) return;
    const p = Math.min(100, Math.round(_caAtual));
    el.style.setProperty('--ca-progresso', `${p}%`);
    el.setAttribute('aria-valuenow', String(p));
    const txt = el.querySelector('.ca-pct');
    if (txt) txt.textContent = `${p}%`;
}
function _caPasso() {
    if (_caAtual < _caAlvo) _caAtual = Math.min(_caAlvo, _caAtual + Math.max(1, (_caAlvo - _caAtual) * 0.3)); // corre até a etapa
    else if (_caAtual < 90) _caAtual += (90 - _caAtual) * 0.01;                                             // espera: anda devagar
    _caPintar();
    if (_caAtual >= 100 && _caAoChegar100) { const f = _caAoChegar100; _caAoChegar100 = null; f(); }
}
function progressoCarregamento(pct) {
    const el = document.getElementById('carregandoApp');
    if (!el || el.hidden) return;
    _caAlvo = Math.max(_caAlvo, pct);
    if (!_caTimer) _caTimer = setInterval(_caPasso, 40);
    // Segurança: se algo travar ou der erro no caminho, a tela nunca fica presa
    if (!_caLimite) _caLimite = setTimeout(() => concluirCarregamento(), 20000);
}
function concluirCarregamento(imediato = false) {
    const el = document.getElementById('carregandoApp');
    const parar = () => { clearInterval(_caTimer); clearTimeout(_caLimite); _caTimer = _caLimite = null; };
    if (!el || el.hidden) { parar(); return; }
    if (imediato) { parar(); el.hidden = true; return; } // ex.: vai mostrar a tela de login
    clearTimeout(_caLimite); _caLimite = null;
    _caAlvo = 100;
    if (!_caTimer) _caTimer = setInterval(_caPasso, 40);
    _caAoChegar100 = () => {
        parar();
        setTimeout(() => {
            el.classList.add('saindo'); // some com fade (opacidade pode animar)
            setTimeout(() => { el.hidden = true; el.classList.remove('saindo'); }, 300);
        }, 150);
    };
}
/** Mostra a tela de carregamento de novo (ex.: logo depois de entrar pela tela de login). */
function mostrarCarregamento(pct = 0) {
    const el = document.getElementById('carregandoApp');
    if (!el) return;
    _caAtual = _caAlvo = 0; _caAoChegar100 = null;
    el.classList.remove('saindo');
    el.hidden = false;
    _caPintar();
    progressoCarregamento(pct);
}

/**
 * Mostra notificação na tela
 */
function mostrarNotificacao(mensagem, tipo = 'sucesso') {
    const notif = document.createElement('div');
    const cores = {
        sucesso: '#10B981',
        erro: '#EF4444',
        info: '#3B82F6'
    };
    
    const cor = cores[tipo] || cores.info;
    
    // Fixo embaixo (não em cima): a barra do topo é "position: sticky" e,
    // com a página rolada, um popup fixo perto DELA podia ficar tampado
    // por ela ou fora da área visível confortável — embaixo nunca disputa
    // espaço com nada fixo e continua visível não importa o quanto rolou.
    notif.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        max-width: min(420px, calc(100vw - 40px));
        background: linear-gradient(135deg, ${cor}, ${cor}99);
        color: white;
        padding: 1rem 1.5rem;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
        z-index: 1000;
        animation: slideInUp 0.3s ease;
        font-weight: 600;
    `;
    notif.textContent = mensagem;
    
    document.body.appendChild(notif);
    
    // Remover após tempo configurado
    setTimeout(() => {
        notif.style.animation = 'fadeOut 0.3s ease';
        setTimeout(() => notif.remove(), CONFIG.ANIMACAO_DURACAO);
    }, CONFIG.NOTIFICACAO_DURACAO);
}

/** Versão curta: "SET/2026" (para telas estreitas) */
function obterMesAnoCurto(data) {
    const m = data.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '').toUpperCase();
    return `${m}/${data.getFullYear()}`;
}

/**
 * Debounce para evitar múltiplas chamadas
 */
function debounce(func, delay) {
    let timeoutId;
    return function(...args) {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => func(...args), delay);
    };
}

/**
 * Delay assíncrono
 */
function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Adiciona CSS dinamicamente
 */
function adicionarCSSDinamico(css) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
}

/**
 * Limpa o formulário de transação
 */
function limparFormulario() {
    const form = document.querySelector(SELECTORS.formTransacao);
    if (form) {
        form.reset();
        const compEl = document.getElementById('competencia');
        if (compEl) { delete compEl.dataset.editado; delete compEl.dataset.ref; }
        aplicarDataPadrao(true);
        // Tipo volta para "Despesa" — e os BOTÕES acompanham (evita botão dizer
        // "Receita" enquanto os campos mostram "Despesa")
        document.querySelector(SELECTORS.tipoTransacao).value = 'saidas';
        if (typeof estadoApp !== 'undefined') estadoApp.tipoAtual = 'saidas';
        form.querySelectorAll('.tipo-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.tipo === 'saidas'));
        const dataEl = document.querySelector(SELECTORS.data);
        if (dataEl) { delete dataEl.dataset.userVal; delete dataEl.dataset.ref; }
        // A forma desativada só aparecia no menu durante a edição daquele lançamento
        if (typeof estadoApp !== 'undefined' && estadoApp.metodoInativoEdicao) { estadoApp.metodoInativoEdicao = null; preencherDropdownMetodos(); }
        const btnSub = document.querySelector('#formTransacao .btn-submit');
        if (btnSub && !estadoApp.editandoId) btnSub.textContent = 'Adicionar';
        atualizarCampoParcelas();
        atualizarLabelsPorTipo();
        atualizarCampoCredito();
    }
}

/**
 * Obtém dados do formulário. Só existem 2 tipos: Pontual (padrão) e
 * Parcelada (crédito com mais de 1 parcela — ver atualizarCampoParcelas,
 * js/ui.js). Competência: pro Crédito é o que estiver no próprio select
 * "Mês" (pré-preenchido a partir da data + fechamento do cartão, ver
 * recalcularCompetencia em js/ui.js, mas editável pelo usuário — por isso
 * lida daqui, não recalculada de novo); pro resto, o mês em exibição.
 */
function obterDadosFormulario() {
    // Despesa > categoria "Estorno" grava como entrada no cartão (abate a fatura)
    const ehEstorno = _formEhEstorno();
    const ehEntrada = ehEstorno || document.querySelector(SELECTORS.tipoTransacao).value === 'entradas';
    const mesExib = (typeof estadoApp !== 'undefined' && estadoApp.mesAtual)
        ? formatarDataISO(estadoApp.mesAtual) : hojeISO();

    const dataTxt = document.querySelector(SELECTORS.data).value.trim();
    let dataISO = dataCampoParaISO(dataTxt);
    const parcelas = parseInt(document.getElementById('parcelas')?.value, 10) || 1;

    const _met = metodoSelecionado();
    // Estorno (gravado como entrada no cartão) também tem mês da fatura, mas nunca parcelas
    const ehMetodoCredito = (!ehEntrada || ehEstorno) && !!_met && _met.metodoKind === 'Crédito';
    const tipoRecorrencia = (ehMetodoCredito && !ehEstorno && parcelas > 1) ? 'Parcelada' : 'Pontual';
    // Dia de vencimento de cada parcela: não se pergunta mais no formulário —
    // usa direto o dia já cadastrado no cartão (Método > Vencimento).
    const diaRecorrencia = ehMetodoCredito ? (_met.diaVencimento || '') : '';

    const mesSelecionado = document.getElementById('competencia')?.value;
    let compISO = competenciaDeMes(mesSelecionado); // todo lançamento tem o campo "Mês"
    if (!compISO) compISO = mesExib.slice(0, 8) + '01';

    // Data em branco (ou inválida) = lançamento sem data (só o mês de referência): fica no último dia do mês, marcado como indefinido ("?/mês")
    // (texto que não é uma data, como 9999 ou 00/00, também vale como sem data)
    const dataIndefinida = !dataISO && tipoRecorrencia !== 'Parcelada' && !!compISO;
    if (dataIndefinida) {
        const [ca, cm] = compISO.split('-').map(Number);
        dataISO = formatarDataISO(new Date(ca, cm, 0));
    }

    return {
        tipo: ehEstorno ? 'entradas' : document.querySelector(SELECTORS.tipoTransacao).value,
        data: dataISO,
        dataIndefinida,
        valor: valorCampoParaNumero(document.querySelector(SELECTORS.valor)),
        metodo: document.querySelector(SELECTORS.metodo).value,
        categoria: document.querySelector(SELECTORS.categoria).value,
        categoriaAbatida: _formPodeAbater() ? (document.getElementById('categoriaAbatida')?.value || null) : null,
        foraDoLimite: !ehEstorno && document.querySelector(SELECTORS.tipoTransacao).value === 'saidas' && !!document.getElementById('foraDoLimite')?.checked,
        formaPagamento: tipoRecorrencia === 'Parcelada' ? 'Parcelada' : 'À vista',
        tipoRecorrencia,
        diaRecorrencia,
        parcelas: ehEstorno ? 1 : parcelas,
        competencia: compISO,
        descricao: document.querySelector(SELECTORS.descricao).value
    };
}

/** Texto normalizado pra comparar (sem acento, minúsculo, só letras/números) —
 *  usado na detecção de duplicatas (ui.js). */
function _normalizarChave(s) {
    return String(s || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]/g, '');
}
