/**
 * RECORRÊNCIAS — lançamentos fixos (conta mensal, assinatura, salário...).
 * O cadastro mora na tabela `recorrencias`; as OCORRÊNCIAS são lançamentos reais em `transacoes`
 * (recorrencia_id + a_confirmar). Nada é lançado sozinho: o botão "Gerar recorrências" pede à função `recorrencias`
 * (supabase/functions/_shared/ocorrencias.ts) as ocorrências do mês selecionado que ainda não existem. Aqui ficam a página
 * de cadastro, o botão e as ações sobre elas.
 */

const _DIAS_TRI = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
let _recorrencias = [];
let _recEditandoId = null;

function mapearRecorrencia(r) {
    return {
        id: r.id, tipo: r.tipo, frequencia: r.frequencia, diaSemana: r.dia_semana, diaMes: r.dia_mes, valor: Number(r.valor),
        meses: r.meses, metodo: r.metodo, categoria: r.categoria, descricao: r.descricao || '', inicio: String(r.inicio).slice(0, 10),
        criadoEm: String(r.inicio).slice(0, 7), status: r.status, encerradaEm: r.encerrada_em,
        ativaDesde: String(r.ativa_desde || r.inicio).slice(0, 7), // início da ativação mais recente
        competenciaOffset: Number(r.competencia_offset || 0),      // -1 anterior, 0 mesmo mês, 1 seguinte
    };
}

async function carregarRecorrencias() {
    const { data, error } = await listarRecorrenciasAPI();
    if (error) { console.error('Erro ao carregar recorrências:', error); return; }
    _recorrencias = (data || []).map(mapearRecorrencia);
}

const _MESES_LONGO_REC = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Botão "Gerar recorrências": lança as ocorrências do mês selecionado que ainda não existem (todas "a confirmar").
 *  Mês que já passou pede confirmação. Sempre avisa o que fez: "todos", "nenhum" ou quais foram criados. */
async function gerarRecorrenciasDoMes() {
    const base = (estadoApp.mesAtual instanceof Date) ? estadoApp.mesAtual : new Date();
    const mes = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
    const nomeMes = `${_MESES_LONGO_REC[base.getMonth()]}/${base.getFullYear()}`;
    if (mes < hojeISO().slice(0, 7)) {
        const seguir = await new Promise(resolve => mostrarDialogo({
            titulo: 'Gerar num mês que já passou?',
            texto: `<strong>${nomeMes}</strong> já passou. Gerar as recorrências desse mês cria lançamentos "a confirmar" no passado. Quer mesmo gerar?`,
            acoes: [
                { label: 'Cancelar', onClick: () => resolve(false) },
                { label: `Gerar em ${nomeMes}`, primario: true, onClick: () => resolve(true) },
            ],
        }));
        if (!seguir) return;
    }
    const btn = document.getElementById('recBtnGerar');
    if (btn) btn.disabled = true;
    try {
        const { data, error } = await sb.functions.invoke('recorrencias', { body: { mes } });
        if (error) throw error;
        await carregarRecorrencias();
        await recarregarDados();
        atualizarUI();
        renderListaRecorrencias();
        _recAvisarGeracao(data || {}, nomeMes);
    } catch (e) {
        console.error('Erro ao gerar recorrências:', e);
        mostrarDialogo({ titulo: 'Gerar recorrências', texto: 'Não consegui gerar as recorrências. Tente de novo.' });
    } finally { if (btn) btn.disabled = false; }
}

/** Alert do resultado: todos / nenhum / quais (quando só parte foi criada). */
function _recAvisarGeracao(res, nomeMes) {
    const esperadas = Number(res.esperadas) || 0;
    const lista = Array.isArray(res.lista) ? res.lista : [];
    const fmt = d => `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}`;
    let texto;
    if (!esperadas) texto = `Nenhuma recorrência ativa vale para ${nomeMes}.`;
    else if (!lista.length) texto = `Recorrências de ${nomeMes}: <strong>nenhum</strong> lançamento gerado (já estavam todos lá).`;
    else if (lista.length === esperadas) texto = `Recorrências de ${nomeMes}: <strong>todos</strong> gerados, no grupo "A confirmar".`;
    else {
        texto = `Recorrências de ${nomeMes}: gerado${lista.length === 1 ? '' : 's'} <strong>${lista.length} de ${esperadas}</strong> (os outros já estavam lá), no grupo "A confirmar":`
            + '<br>' + lista.map(c => `• ${escaparHtml(c.descricao || c.categoria || 'Recorrência')} — ${fmt(c.data)} — ${formatarMoeda(c.valor)}`).join('<br>');
    }
    mostrarDialogo({ titulo: 'Gerar recorrências', texto });
}

/** Depois de mexer nas recorrências: atualiza o app (listas, dashboard, Próximos). Nada é lançado aqui. */
async function _recAtualizarTudo() {
    await carregarRecorrencias();
    await recarregarDados();
    atualizarUI();
    renderListaRecorrencias();
}


/** ✓ no bloco "A confirmar": a ocorrência vira lançamento normal (continua com o selo 🔁 enquanto não passa). */
async function confirmarOcorrenciaRecorrencia(id) {
    const { error } = await confirmarOcorrenciasAPI(id);
    if (error) { console.error(error); mostrarNotificacao('Não consegui confirmar', 'erro'); return; }
    await recarregarDados();
    atualizarUI();
}

/** "Confirmar todas" do bloco A confirmar. */
async function confirmarOcorrenciasRecorrencia(ids) {
    const { error } = await confirmarOcorrenciasAPI(ids);
    if (error) { console.error(error); mostrarNotificacao('Não consegui confirmar', 'erro'); return; }
    await recarregarDados();
    atualizarUI();
}

/** "Apagar todas" do bloco A confirmar: só estas ocorrências (as recorrências seguem ativas). */
async function apagarOcorrenciasRecorrencia(ids) {
    const { error } = await apagarPorIdAPI(ids);
    if (error) { console.error(error); mostrarNotificacao('Erro ao excluir', 'erro'); return; }
    await recarregarDados();
    atualizarUI();
}

/** Apagar/✗ de um lançamento de recorrência: pergunta se é só este mês ou se encerra a recorrência.
 *  Resolve true se algo foi apagado. */
function perguntarExcluirRecorrente(trans) {
    return new Promise(resolve => {
        const feito = async (fn, erro) => {
            try { await fn(); await _recAtualizarTudo(); resolve(true); }
            catch (e) { console.error(e); mostrarNotificacao(erro, 'erro'); resolve(false); }
        };
        mostrarDialogo({
            titulo: 'Apagar lançamento recorrente',
            texto: `<strong>${escaparHtml(trans.descricao || trans.categoria || 'Este lançamento')}</strong> faz parte de uma recorrência. Apagar só este mês ou encerrar a recorrência?`,
            acoes: [
                { label: 'Cancelar', onClick: () => resolve(false) },
                { label: 'Só este mês', primario: true, onClick: () => {
                    // some na hora; "Desfazer" por 5 s (js/desfazer.js) e só depois vai para a Lixeira
                    executarComDesfazer({ texto: `Excluído: ${trans.descricao || trans.categoria || 'lançamento'}`, ids: [trans.id], confirmar: async () => { const { error } = await apagarPorIdAPI(trans.id); if (error) throw error; await _recAtualizarTudo(); } });
                    resolve(true);
                } },
                { label: 'Encerrar recorrência', perigo: true, onClick: () => feito(async () => {
                    const { error } = await apagarPorIdAPI(trans.id); if (error) throw error;
                    await encerrarRecorrencia(trans.recorrenciaId);
                }, 'Erro ao encerrar a recorrência') },
            ],
        });
    });
}

/** "Editar recorrência" no formulário do lançamento: abre a página Recorrências já com a edição. */
async function abrirRecorrenciaDoLancamento(recId) {
    if (!recId) return;
    cancelarEdicaoTransacao(false);
    mudarAba('recorrencias');
    await carregarRecorrencias();
    const rec = _recorrencias.find(r => r.id === recId);
    if (rec) abrirFormRecorrencia(rec);
}

/** Soma `n` meses a uma data (dia limitado ao último do mês). */
function _recSomarMeses(data, n) {
    const d = new Date(data.getFullYear(), data.getMonth() + n, 1);
    const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(data.getDate(), ultimo));
    return d;
}

/**
 * Quantas ocorrências a recorrência tem em `meses` meses a partir de `inicio`.
 *  - Mensal: 1 por mês.
 *  - Semanal com dia fixo (0=dom..6=sáb): conta esse dia da semana no período.
 *  - Semanal "Variável" (sem dia fixo): 1 por semana (semanas inteiras do período).
 * Sem prazo (meses vazio/0): null.
 */
function calcularOcorrenciasRecorrencia({ frequencia, diaSemana, meses, inicio }) {
    if (!meses || meses < 1) return null;
    if (frequencia === 'mensal') return meses;
    const base = inicio || new Date();
    const ini = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    const fim = _recSomarMeses(ini, meses); // exclusivo
    if (diaSemana !== '' && diaSemana != null && !Number.isNaN(Number(diaSemana))) {
        let n = 0;
        for (let d = new Date(ini); d < fim; d.setDate(d.getDate() + 1)) if (d.getDay() === Number(diaSemana)) n++;
        return n;
    }
    return Math.floor(Math.round((fim - ini) / 86400000) / 7);
}

/** O texto cabe na largura do campo (descontando o espaço das setas/padding)? Mede com canvas, na fonte do próprio campo. */
function _recCabe(el, texto, folga) {
    const cs = getComputedStyle(el);
    const ctx = (_recCabe.c || (_recCabe.c = document.createElement('canvas'))).getContext('2d');
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const util = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (folga || 0);
    return ctx.measureText(texto).width <= util;
}

/** Duração na caixa com setinhas: 1 = "Contínua" (sem prazo); 2 ou mais = quantidade de meses. */
function _recDuracaoTexto(n, el) {
    if (n > 1) return `${n} meses`;
    return !el || !el.clientWidth || _recCabe(el, 'Contínua', 2) ? 'Contínua' : 'Cont.';
}

/** "Variável" vira "Var." quando o menu de dias não comporta o nome inteiro. */
function _recAjustarDia() {
    const e = _recElementos();
    if (!e.dia || e.freq.value !== 'semanal' || !e.dia.options.length || !e.dia.clientWidth) return;
    e.dia.options[0].textContent = _recCabe(e.dia, 'Variável', 18) ? 'Variável' : 'Var.';
}
function _recMesesDe(n) { return n > 1 ? n : 0; }

/** Texto curto da recorrência para a lista ("Mensal", "Semanal · SEG", "Semanal · Variável"). */
function _recRotuloFrequencia(r) {
    if (r.frequencia === 'mensal') return r.diaMes ? `Mensal · dia ${r.diaMes}` : 'Mensal · variável';
    return `Semanal · ${r.diaSemana !== '' && r.diaSemana != null ? _DIAS_TRI[Number(r.diaSemana)] : 'Variável'}`;
}

function _recElementos() {
    const $ = id => document.getElementById(id);
    return {
        painel: $('recForm'), lista: $('recLista'), btnCriar: $('recBtnCriar'), btnGerar: $('recBtnGerar'), acoesTopo: $('recAcoesTopo'), aviso: $('recAviso'), tipo: $('recTipo'),
        inicio: $('recInicio'), competencia: $('recCompetencia'), freq: $('recFrequencia'), diaGrupo: $('recDiaSemanaGrupo'), dia: $('recDiaSemana'), valor: $('recValor'),
        duracao: $('recDuracao'), total: $('recTotal'), metodo: $('recMetodo'), categoria: $('recCategoria'),
        descricao: $('recDescricao'), erro: $('recErro'),
    };
}

function _recDuracaoAtual() {
    const e = _recElementos();
    return Math.max(1, parseInt(e.duracao.value, 10) || 1);
}

/** Largura que o select precisa pra mostrar o texto inteiro (texto + padding, que já reserva a seta). */
function _recLarguraNecessaria(el, texto) {
    const cs = getComputedStyle(el);
    const ctx = (_recCabe.c || (_recCabe.c = document.createElement('canvas'))).getContext('2d');
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return Math.ceil(ctx.measureText(texto).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) + 4;
}

/** Ajustes por medição (as colunas em si são do CSS: pares [Recorrência|Dia] [Início|Duração] [Valor|Total]):
 *  - Dia sem espaço pro texto + seta: fica compacto (sem a seta); em falta extrema, "Hoje" vira "HJ";
 *  - Início sem espaço: perde a seta e, se ainda não couber o tricode, passa a mostrar o mês em número (em vez de "..."). */
function _recDistribuirRecorrenciaEDia() {
    const e = _recElementos();
    e.dia.classList.remove('compacto');
    e.inicio.classList.remove('compacto');
    _recRotulosInicio(false);
    if (!e.freq.clientWidth) return;
    const textoDia = 'Var.'; // o 1º item do menu Dia é "Variável" nos dois ritmos
    if (e.dia.clientWidth < _recLarguraNecessaria(e.dia, textoDia)) {
        e.dia.classList.add('compacto');
    }
    if (e.inicio.clientWidth && e.inicio.clientWidth < _recLarguraNecessaria(e.inicio, 'OUT') + 24) {
        e.inicio.classList.add('compacto');
        if (e.inicio.clientWidth < _recLarguraNecessaria(e.inicio, 'OUT')) _recRotulosInicio(true);
    }
    // Mês ref.: o texto mais completo que couber inteiro (nunca cortado com '...')
    if (e.competencia && e.competencia.clientWidth) {
        for (let n = 0; n < _REC_REF_ROTULO.length; n++) {
            _recRotulosMesRef(n);
            const maior = Math.max(...[...e.competencia.options].map(o => _recLarguraNecessaria(e.competencia, o.textContent)));
            if (e.competencia.clientWidth >= maior) break;
        }
    }
}

/** Texto das opções do Início: tricode (JAN..DEZ) ou, apertado, o número do mês (01..12). */
function _recRotulosInicio(numerico) {
    const e = _recElementos();
    [...e.inicio.options].forEach(o => {
        const m = Number(o.value.slice(5, 7));
        o.textContent = numerico ? String(m).padStart(2, '0') : _TRI_MESES[m - 1];
    });
}

const _TRI_MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

/** Mês ref. da recorrência é RELATIVO (Mesmo/Anterior/Próximo: a regra vale para todo mês), mas as opções mostram também o
 *  mês que isso dá para o mês de Início — "OUT (mesmo)", "SET (anterior)", "NOV (próximo)" —, falando em meses como o
 *  Mês ref. do lançamento comum. O valor gravado continua relativo (-1, 0, 1). */
// Três tamanhos (o campo escolhe o maior que cabe, ver _recDistribuirRecorrenciaEDia): 'SET (anterior)' → 'SET (ant.)' / 'OUT (=)' → 'SET'
const _REC_REF_ROTULO = [
    { '0': ' (mesmo)', '-1': ' (anterior)', '1': ' (próximo)' },
    { '0': ' (=)', '-1': ' (ant.)', '1': ' (próx.)' },
    { '0': '', '-1': '', '1': '' },
];
let _recNivelMesRef = 0;
function _recRotulosMesRef(nivel = _recNivelMesRef) {
    _recNivelMesRef = nivel;
    const e = _recElementos();
    if (!e.competencia) return;
    const m = Number(String(e.inicio && e.inicio.value || '').slice(5, 7)) || (new Date().getMonth() + 1);
    [...e.competencia.options].forEach(o => {
        const rot = _REC_REF_ROTULO[nivel][o.value];
        if (rot !== undefined) o.textContent = `${_TRI_MESES[(m - 1 + Number(o.value) + 12) % 12]}${rot}`;
        o.title = { '0': 'Mesmo mês da data', '-1': 'Mês anterior ao da data', '1': 'Mês seguinte ao da data' }[o.value] || '';
    });
}

/** Início: só o mês, em tricode (12 meses: 3 antes e 8 depois do mês do cabeçalho); padrão = o mês selecionado no cabeçalho.
 *  Ao editar mostra o mês em que a recorrência começou e dá para mudar (ver _recSalvarEdicao). */
function _recPreencherInicio(selecionado, travado) {
    const e = _recElementos();
    if (!e.inicio) return;
    const base = (estadoApp.mesAtual instanceof Date) ? estadoApp.mesAtual : new Date();
    const ym = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const valores = [];
    for (let k = -3; k <= 8; k++) valores.push(ym(new Date(base.getFullYear(), base.getMonth() + k, 1)));
    if (selecionado && !valores.includes(selecionado)) { valores.push(selecionado); valores.sort(); } // editando: o mês de início da recorrência sempre aparece
    e.inicio.innerHTML = valores.map(v => `<option value="${v}" title="${_MESES_ABREV_REC[Number(v.slice(5, 7)) - 1]}/${v.slice(0, 4)}">${_TRI_MESES[Number(v.slice(5, 7)) - 1]}</option>`).join('');
    e.inicio.value = selecionado || ym(base);
    e.inicio.disabled = false;
}

/** Datas (ISO) da recorrência de `inicio` até `ate` — mesma regra do servidor (supabase/functions/_shared/ocorrencias.ts):
 *  mensal no dia escolhido (fim de semana/feriado vai para o próximo dia útil), semanal no dia da semana (ou de 7 em 7 dias). */
function _recDatas(r, ate) {
    const iso = d => formatarDataISO(d);
    const ini = parseDataLocal(r.inicio);
    const fim = r.meses && r.meses > 1 ? iso(_recSomarMeses(ini, r.meses)) : null;
    const out = [];
    if (r.frequencia === 'mensal') {
        const variavel = !r.diaMes; // sem dia definido: a ocorrência cai no fim do mês, marcada como "?/mês"
        const dia = variavel ? 31 : r.diaMes;
        for (let k = 0; k < 600; k++) {
            const base = new Date(ini.getFullYear(), ini.getMonth() + k, 1);
            base.setDate(Math.min(dia, new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate()));
            const d = iso(base);
            if (d < r.inicio) continue;
            if (d > ate || (fim && d >= fim)) break;
            out.push(!variavel && !r.semDiaUtil && typeof proximoDiaUtil === 'function' ? iso(proximoDiaUtil(base)) : d); // (guarda mantida: os testes carregam este arquivo sozinho) // cartão de crédito: qualquer dia
        }
        return out;
    }
    const d = new Date(ini);
    if (r.diaSemana !== '' && r.diaSemana != null) while (d.getDay() !== Number(r.diaSemana)) d.setDate(d.getDate() + 1);
    for (let k = 0; k < 3000; k++) {
        const s = iso(d);
        if (s > ate || (fim && s >= fim)) break;
        out.push(s);
        d.setDate(d.getDate() + 7);
    }
    return out;
}

/** Ocorrências que já ficaram para trás no início escolhido: pergunta se cria também as anteriores (sempre como rascunho). */
function _recPerguntarRetroativas({ frequencia, passadas, proxima, mesCorrente, diaMes, hoje }) {
    const fmt = d => d.slice(8, 10) + '/' + d.slice(5, 7);
    const lista = passadas.length <= 6 ? passadas.map(fmt).join(', ') : `de ${fmt(passadas[0])} a ${fmt(passadas[passadas.length - 1])}`;
    const n = passadas.length;
    let texto, rotuloFrente;
    if (mesCorrente && frequencia === 'mensal' && diaMes) {
        texto = `Hoje é dia ${hoje.slice(8, 10)} e a recorrência é todo dia ${diaMes}. Contar também a ocorrência de ${lista} ou começar só no próximo mês?`;
        rotuloFrente = 'Só no próximo mês';
    } else if (mesCorrente) {
        texto = `A próxima ocorrência é ${proxima ? fmt(proxima) : 'a seguinte'}. Contar também as anteriores deste mês (${lista})?`;
        rotuloFrente = proxima ? `Só a partir de ${fmt(proxima)}` : 'Só daqui pra frente';
    } else {
        texto = `O início escolhido está no passado. Contar também as ${n} ocorrência${n === 1 ? '' : 's'} anterior${n === 1 ? '' : 'es'} até hoje (${lista})?`;
        rotuloFrente = 'Só daqui pra frente';
    }
    return new Promise(resolve => mostrarDialogo({
        titulo: 'Ocorrências anteriores',
        texto: texto + '<br><br><strong>Nada é lançado agora: os lançamentos só são criados quando você toca em "Gerar recorrências" no mês, e entram como "a confirmar".</strong>',
        acoes: [
            { label: 'Cancelar', onClick: () => resolve(null) },
            { label: rotuloFrente, onClick: () => resolve('frente') },
            { label: n === 1 ? 'Contar a anterior' : `Contar as ${n} anteriores`, primario: true, onClick: () => resolve('todas') },
        ],
    }));
}

/** Menu "Dia": mensal = dia do mês (1–31; cai em fim de semana/feriado, vai para o próximo dia útil); semanal = dia da semana ou Variável. */
function _recMontarMenuDia(freq, valor) {
    const e = _recElementos();
    if (e.dia.dataset.freq === freq) return;
    e.dia.dataset.freq = freq;
    if (freq === 'mensal') {
        // "Variável" = sem dia definido (a ocorrência fica como "?/mês" até você escolher a data); novo: já vem no dia de hoje
        e.dia.innerHTML = '<option value="">Variável</option>' + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
        e.dia.value = valor === undefined ? String(Number(hojeISO().slice(8, 10))) : (valor == null || valor === '' ? '' : String(valor));
    } else {
        e.dia.innerHTML = '<option value="">Variável</option><option value="1">SEG</option><option value="2">TER</option><option value="3">QUA</option><option value="4">QUI</option><option value="5">SEX</option><option value="6">SÁB</option><option value="0">DOM</option>';
        e.dia.value = valor != null ? String(valor) : '';
    }
}

/** Atualiza o que depende das escolhas: menu de dias, texto da duração e o Total. */
function atualizarFormRecorrencia() {
    const e = _recElementos();
    if (!e.painel) return;
    _recRotulosMesRef();
    const semanal = e.freq.value === 'semanal';
    _recMontarMenuDia(e.freq.value);
    e.diaGrupo.hidden = false;
    const linha1 = e.painel.querySelector('.rec-linha--1');
    linha1.classList.add('is-semanal'); // o Dia aparece nos dois ritmos
    _recDistribuirRecorrenciaEDia(); // Dia/Início compactos quando falta espaço
    const n = _recDuracaoAtual();
    if (document.activeElement !== e.duracao) e.duracao.value = _recDuracaoTexto(n, e.duracao); // em digitação fica o número cru
    _recAjustarDia();
    const valor = valorCampoParaNumero(e.valor);
    const meses = _recMesesDe(n);
    // O Total só existe com duração definida (como o parcelamento); contínua = campo escondido
    const grupoTotal = e.total.closest('.form-group');
    if (grupoTotal) grupoTotal.hidden = !meses;
    if (!meses) { e.total.value = '-'; return; }
    const ocorr = calcularOcorrenciasRecorrencia({ frequencia: e.freq.value, diaSemana: semanal ? e.dia.value : '', meses });
    e.total.value = formatarMoeda(valor * ocorr);
    e.total.title = `${ocorr} ocorrência${ocorr === 1 ? '' : 's'} × ${formatarMoeda(valor)} em ${meses} meses`;
}

function _recPreencherListas() {
    const e = _recElementos();
    if (!e.painel) return;
    const despesa = e.tipo.value === 'saidas';
    const cats = (despesa ? estadoApp.menus.categoriasDespesa : estadoApp.menus.categoriasReceita) || [];
    const atualCat = e.categoria.value;
    e.categoria.innerHTML = '<option value="">Selecione...</option>' + cats.map(c => `<option>${c}</option>`).join('');
    if (cats.includes(atualCat)) e.categoria.value = atualCat;
    const atualMet = e.metodo.value;
    // Receita entra sempre por PIX (nunca cartão de crédito): os cartões aparecem, mas desabilitados
    const lista = (estadoApp.menus.metodos || []).map(m => ({ rotulo: rotuloMetodo(m), bloqueado: !despesa && m.metodoKind === 'Crédito' }));
    e.metodo.innerHTML = '<option value="">Selecione...</option>' + lista.map(m => `<option${m.bloqueado ? ' disabled title="Receita não entra no cartão de crédito"' : ''}>${m.rotulo}</option>`).join('');
    if (lista.some(m => m.rotulo === atualMet && !m.bloqueado)) e.metodo.value = atualMet;
}

function _recDefinirTipo(tipo) {
    const e = _recElementos();
    e.tipo.value = tipo;
    e.painel.querySelectorAll('.tipo-btn').forEach(b => b.classList.toggle('active', b.dataset.tipo === tipo));
    _recPreencherListas();
}

/** Abre o cadastro: ele ocupa o lugar do "+ Criar" e da lista (nada acumula na tela). */
function abrirFormRecorrencia(rec) {
    const e = _recElementos();
    if (!e.painel) return;
    _recEditandoId = rec ? rec.id : null;
    e.painel.hidden = false;
    e.acoesTopo.hidden = true;
    e.lista.hidden = true;
    if (e.aviso) e.aviso.hidden = true;
    e.erro.textContent = '';
    _recDefinirTipo(rec ? rec.tipo : 'saidas');
    e.freq.value = rec ? rec.frequencia : 'mensal';
    delete e.dia.dataset.freq; // remonta o menu de dias do ritmo escolhido
    _recMontarMenuDia(e.freq.value, rec ? (rec.frequencia === 'mensal' ? rec.diaMes : rec.diaSemana) : undefined);
    e.valor.value = rec ? formatarValorParaCampo(rec.valor) : '';
    e.duracao.value = rec && rec.meses ? String(rec.meses) : '1';
    e.metodo.value = rec ? rec.metodo : '';
    e.categoria.value = rec ? rec.categoria : '';
    e.descricao.value = rec ? rec.descricao : '';
    e.competencia.value = String(rec ? rec.competenciaOffset || 0 : 0);
    _recPreencherInicio(rec ? String(rec.inicio).slice(0, 7) : null, !!rec);
    atualizarFormRecorrencia();
    requestAnimationFrame(atualizarFormRecorrencia); // depois do layout, p/ medir as larguras reais
}

/** Fecha o cadastro e mostra de novo "+ Criar" e a lista. */
function fecharFormRecorrencia() {
    const e = _recElementos();
    if (!e.painel) return;
    e.painel.hidden = true;
    e.acoesTopo.hidden = false;
    e.lista.hidden = false;
    if (e.aviso) e.aviso.hidden = false;
    _recEditandoId = null;
}

/** Mês de início escolhido -> data de início. Se já passaram ocorrências desde esse mês, pergunta se cria também as anteriores
 *  (sempre como rascunho). Devolve a data de início, ou null se o usuário cancelou. */
async function _recResolverInicio(freq, campos, mesIni) {
    const hoje = hojeISO();
    const inicioMes = mesIni + '-01';
    const ehCredito = ((estadoApp.menus && (estadoApp.menus.metodosTodos || estadoApp.menus.metodos)) || []).some(m => m.metodoKind === 'Crédito' && rotuloMetodo(m) === campos.metodo);
    const ref = { frequencia: freq, diaSemana: campos.dia_semana, diaMes: campos.dia_mes, meses: campos.meses, inicio: inicioMes, semDiaUtil: ehCredito };
    const passadas = _recDatas(ref, hoje).filter(d => d < hoje);
    let inicio = inicioMes > hoje ? inicioMes : hoje;
    if (passadas.length) {
        const proxima = _recDatas(ref, formatarDataISO(new Date(new Date().getFullYear() + 1, 0, 1))).find(d => d >= hoje);
        const escolha = await _recPerguntarRetroativas({ frequencia: freq, passadas, proxima, mesCorrente: inicioMes.slice(0, 7) === hoje.slice(0, 7), diaMes: campos.dia_mes, hoje });
        if (escolha === null) return null;
        if (escolha === 'todas') inicio = inicioMes;
    }
    return inicio;
}

async function salvarRecorrencia(ev) {
    ev.preventDefault();
    const e = _recElementos();
    const valor = valorCampoParaNumero(e.valor);
    if (!(valor > 0)) { e.erro.textContent = 'Informe o valor por ocorrência.'; return; }
    if (!e.metodo.value) { e.erro.textContent = 'Escolha a forma de pagamento.'; return; }
    if (!e.categoria.value) { e.erro.textContent = 'Escolha a categoria.'; return; }
    const freq = e.freq.value;
    const campos = {
        tipo: e.tipo.value, frequencia: freq,
        dia_semana: freq === 'semanal' && e.dia.value !== '' ? Number(e.dia.value) : null,
        dia_mes: freq === 'mensal' ? (Number(e.dia.value) || null) : null, // mensal "Variável" = sem dia (nulo)
        
        valor, meses: _recMesesDe(_recDuracaoAtual()) || null, metodo: e.metodo.value, categoria: e.categoria.value,
        descricao: e.descricao.value.trim(),
        competencia_offset: Number(e.competencia.value) || 0,
    };
    const btn = e.painel.querySelector('.rec-btn-salvar');
    btn.disabled = true;
    try {
        if (_recEditandoId) {
            const atual = _recorrencias.find(r => r.id === _recEditandoId);
            let novoInicio = null;
            if (e.inicio.value && e.inicio.value !== String(atual.inicio).slice(0, 7)) { // mudou o mês de início
                novoInicio = await _recResolverInicio(freq, campos, e.inicio.value);
                if (novoInicio === null) { btn.disabled = false; return; }
            }
            await _recSalvarEdicao(_recEditandoId, campos, novoInicio);
        } else {
            const inicio = await _recResolverInicio(freq, campos, e.inicio.value || hojeISO().slice(0, 7));
            if (inicio === null) { btn.disabled = false; return; } // cancelou: segue no formulário
            const { error } = await criarRecorrenciaAPI(campos, inicio);
            if (error) throw error;
        }
        fecharFormRecorrencia();
        await _recAtualizarTudo();
    } catch (err) {
        console.error(err);
        e.erro.textContent = 'Não consegui salvar. Tente de novo.';
    } finally { btn.disabled = false; }
}

/** Edita a recorrência: só as ocorrências FUTURAS ainda "a confirmar" acompanham; confirmadas/editadas à mão e passadas ficam. */
async function _recSalvarEdicao(id, campos, novoInicio = null) {
    const atual = _recorrencias.find(r => r.id === id);
    const hoje = hojeISO();
    if (novoInicio) { // mudou o início: recomeça a geração do zero (as ocorrências JÁ confirmadas ficam como estão)
        const { error: erroI } = await reiniciarRecorrenciaAPI(id, campos, novoInicio);
        if (erroI) throw erroI;
        await apagarOcorrenciasDaRecorrenciaAPI(id);
        return;
    }
    const mudouAgenda = atual.frequencia !== campos.frequencia || (atual.diaSemana ?? null) !== campos.dia_semana || (atual.diaMes ?? null) !== campos.dia_mes || (atual.meses || null) !== campos.meses || (atual.competenciaOffset || 0) !== campos.competencia_offset;
    // Valor mudado à mão: passa a ser a referência dos próximos meses (no lugar do último confirmado guardado)
    const mudouValor = Number(atual.valor) !== Number(campos.valor);
    const { error } = await atualizarRecorrenciaAPI(id, mudouValor ? { ...campos, valor_referencia: null, valor_referencia_data: null } : campos);
    if (error) throw error;
    const comuns = { valor: campos.valor, metodo: campos.metodo, categoria: campos.categoria, descricao: campos.descricao };
    await atualizarOcorrenciasDaRecorrenciaAPI(id, comuns, hoje);
    if (mudouAgenda) await apagarOcorrenciasDaRecorrenciaAPI(id, hoje); // novo ritmo/duração: apaga as futuras a confirmar (o botão gera as novas)
}

/** Encerra: some das ativas (vai para "Encerradas") e as ocorrências futuras a confirmar são apagadas. */
async function encerrarRecorrencia(id) {
    const hoje = hojeISO();
    await apagarOcorrenciasDaRecorrenciaAPI(id, hoje);
    const { error } = await encerrarRecorrenciaAPI(id, hoje);
    if (error) throw error;
}

/** Volta uma recorrência encerrada: reativa (os lançamentos vêm pelo botão "Gerar recorrências"). */
async function reativarRecorrencia(id) {
    const ontem = new Date(); ontem.setDate(ontem.getDate() - 1);
    const { error } = await reativarRecorrenciaAPI(id, hojeISO(), formatarDataISO(ontem));
    if (error) throw error;
}

/** Exclui a recorrência de vez: as futuras a confirmar somem; o que já foi confirmado continua como lançamento normal. */
async function excluirRecorrencia(id) {
    await apagarOcorrenciasDaRecorrenciaAPI(id, hojeISO());
    const { error } = await excluirRecorrenciaAPI(id);
    if (error) throw error;
}

function _recTotalTexto(r) {
    if (!r.meses) return 'Contínuo';
    const n = calcularOcorrenciasRecorrencia({ frequencia: r.frequencia, diaSemana: r.diaSemana, meses: r.meses });
    return `${formatarMoeda(r.valor * n)} em ${r.meses} meses`;
}

const _MESES_ABREV_REC = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
/** 'YYYY-MM' -> 'Out/2026' (mês em que a recorrência foi criada). */
function _recMesCriacaoTexto(ym) {
    const m = /^(\d{4})-(\d{2})/.exec(String(ym || ''));
    return m ? `${_MESES_ABREV_REC[Number(m[2]) - 1]}/${m[1]}` : '—';
}

// Filtro de exibição de cada grupo (como nas listas do app): 'cronologica' (padrão), 'categoria' ou 'metodo'
const _recFiltro = { saidas: 'cronologica', entradas: 'cronologica' };
const _recAbertos = {}; // chave do grupo/subgrupo -> aberto (sem chave = padrão)

/** Linha de uma recorrência — mesmo visual das linhas de lançamento (chips, descrição em itálico, ações). */
function _recCardHTML(r) {
    const despesa = r.tipo === 'saidas';
    const coresMet = (estadoApp.menus && estadoApp.menus.cores && estadoApp.menus.cores.metodo) || {};
    const corCat = corDaCategoria(r.categoria, despesa ? 'saida' : 'entrada');
    const corMet = coresMet[r.metodo] || corPadraoChip(r.metodo);
    return `
        <div class="despesa-item rec-item ${despesa ? 'saida' : 'entrada'}" data-id="${r.id}">
            ${r.status === 'encerrada'
                ? '<button type="button" class="rec-toggle rec-toggle--play" data-rec-act="voltar" title="Voltar (reativar a recorrência)" aria-label="Reativar"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="currentColor" d="M10 7.8v8.4l6.6-4.2z"/></svg></button>'
                : '<button type="button" class="rec-toggle rec-toggle--stop" data-rec-act="encerrar" title="Encerrar a recorrência" aria-label="Encerrar"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2" fill="currentColor"/></svg></button>'}
            <div class="despesa-conteudo">
                <span class="rec-nome">${escaparHtml(r.descricao || r.categoria)}</span>
                <span class="despesa-valor">${despesa ? '-' : '+'} ${formatarMoeda(r.valor)}</span>
                <span class="despesa-badges"><span class="chip" style="background:${corMet}">${r.metodo}</span></span>
                <span class="despesa-linha2"><span class="despesa-desc">${_recRotuloFrequencia(r).replace(' · ', ' ').toLowerCase()}${r.competenciaOffset ? ` • mês de referência: ${r.competenciaOffset > 0 ? 'próximo' : 'anterior'}` : ''}</span><span class="chip" style="background:${corCat}">${r.categoria}</span></span>
                <span class="despesa-desc">${r.meses ? `total: ${_recTotalTexto(r)}` : 'contínuo'}, ${r.status === 'encerrada' && r.encerradaEm ? `${_recMesCriacaoTexto(r.ativaDesde).toLowerCase()} – ${_recMesCriacaoTexto(String(r.encerradaEm).slice(0, 7)).toLowerCase()}` : `desde ${_recMesCriacaoTexto(r.criadoEm).toLowerCase()}`}</span>
            </div>
            <div class="despesa-actions">
                ${r.status === 'encerrada' ? '' : '<button type="button" class="btn-icon" data-rec-act="editar" title="Editar" aria-label="Editar">' + ICONE_LAPIS + '</button>'}
                <button type="button" class="btn-icon btn-danger" data-rec-act="excluir" title="Excluir" aria-label="Excluir">${ICONE_LIXEIRA}</button>
            </div>
        </div>`;
}

/** Cartões de um grupo/subgrupo num container só deles (o zebrado conta só as linhas, não a barra de filtros). */
function _recItensHTML(lista) { return `<div class="rec-itens">${lista.map(_recCardHTML).join('')}</div>`; }

/** Filtros do grupo: só aparecem os que têm mais de uma opção entre as recorrências do grupo. */
function _recOrganizadorHTML(chave, itens) {
    const opcoes = [
        ['categoria', '🏷️ Categoria', new Set(itens.map(r => r.categoria)).size > 1],
        ['metodo', '💳 Forma de pagamento', new Set(itens.map(r => r.metodo)).size > 1],
    ].filter(([dim, , tem]) => tem || _recFiltro[chave] === dim);
    if (!opcoes.length) return '';
    const atual = _recFiltro[chave];
    const botoes = opcoes.map(([dim, rotulo]) => `<span role="button" tabindex="0" class="subgrupo-modo-btn${atual === dim ? ' active' : ''}" data-submodo="${dim}" data-full="${rotulo}"${dim === 'metodo' ? ' data-med="💳 Forma de pgto." data-curto="💳 Pgto."' : ''} data-emoji="${rotulo.split(' ')[0]}">${rotulo}</span>`).join('');
    return `<div class="grupo-barra"><span class="subgrupo-organizador" data-grupo-chave="${chave}">
        <span role="button" tabindex="0" class="subgrupo-modo-icone${atual !== 'cronologica' ? ' ativo' : ''}" data-submodo-icone="1" title="Tirar filtro"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M3 4h18v2.5l-7 8V19l-4 2v-6.5l-7-8V4z"/></svg></span>
        ${botoes}</span></div>`;
}

function _recGrupoHTML(chave, nome, cor, itens, aberto) {
    let corpo;
    const modo = _recFiltro[chave];
    if (modo === 'cronologica') {
        corpo = _recItensHTML(itens);
    } else {
        const campo = modo === 'categoria' ? 'categoria' : 'metodo';
        const mapa = new Map();
        itens.forEach(r => { if (!mapa.has(r[campo])) mapa.set(r[campo], []); mapa.get(r[campo]).push(r); });
        const subs = [...mapa.entries()].sort((x, y) => y[1].length - x[1].length);
        corpo = subs.map(([sub, lista]) => {
            const k = `${chave}:${modo}:${sub}`;
            const corSub = modo === 'categoria' ? corDaCategoria(sub, chave === 'saidas' ? 'saida' : 'entrada') : corPadraoChip(sub);
            const abertoSub = !!_recAbertos[k]; // nenhum grupo nasce aberto
            return `
            <details class="subgrupo" data-rec-chave="${k}" style="--cor-rec:${corSub}" ${abertoSub ? 'open' : ''}>
                <summary class="subgrupo-cab">
                    <span class="subgrupo-nome">${sub}</span><span class="subgrupo-espaco"></span>
                    <span class="subgrupo-contagem">${lista.length}</span>
                </summary>
                ${_recItensHTML(lista)}
            </details>`;
        }).join('');
    }
    return `
    <details class="rec-grupo" data-rec-chave="${chave}" style="--cor-rec:${cor}" ${aberto ? 'open' : ''}>
        <summary>
            <span class="rec-grupo-nome">${nome}</span><span class="rec-grupo-espaco"></span>
            <span class="rec-grupo-contagem">${itens.length}</span>
        </summary>
        <div class="rec-grupo-itens">
            ${_recOrganizadorHTML(chave, itens)}
            ${corpo}
        </div>
    </details>`;
}

/** Grupo "Encerradas": subgrupos Despesa e Receita (sem filtros), cada linha com o botão "Voltar". */
function _recEncerradasHTML(encerradas, aberto) {
    const sub = (chave, nome, cor, lista) => !lista.length ? '' : `
        <details class="subgrupo" data-rec-chave="${chave}" style="--cor-rec:${cor}" ${_recAbertos[chave] ? 'open' : ''}>
            <summary class="subgrupo-cab"><span class="subgrupo-nome">${nome}</span><span class="subgrupo-espaco"></span><span class="subgrupo-contagem">${lista.length}</span></summary>
            ${_recItensHTML(lista)}
        </details>`;
    return `
    <details class="rec-grupo cor-rec-muted" data-rec-chave="encerradas" ${aberto ? 'open' : ''}>
        <summary><span class="rec-grupo-nome">Encerradas</span><span class="rec-grupo-espaco"></span><span class="rec-grupo-contagem">${encerradas.length}</span></summary>
        <div class="rec-grupo-itens">
            ${sub('encerradas:saidas', 'Despesa', 'var(--despesa-text)', encerradas.filter(r => r.tipo === 'saidas'))}
            ${sub('encerradas:entradas', 'Receita', 'var(--receita-text)', encerradas.filter(r => r.tipo === 'entradas'))}
        </div>
    </details>`;
}

function renderListaRecorrencias() {
    const lista = document.getElementById('recLista');
    if (!lista) return;
    const ativas = _recorrencias.filter(r => r.status !== 'encerrada');
    const encerradas = _recorrencias.filter(r => r.status === 'encerrada');
    if (!ativas.length && !encerradas.length) {
        lista.innerHTML = '<p class="empty-message">Nenhuma recorrência cadastrada. Toque em "+ Criar" para começar.</p>';
        return;
    }
    const despesas = ativas.filter(r => r.tipo === 'saidas');
    const receitas = ativas.filter(r => r.tipo === 'entradas');
    const grupos = [despesas.length, receitas.length, encerradas.length].filter(Boolean).length;
    const aberto = chave => !!_recAbertos[chave]; // nenhum grupo nasce aberto
    lista.innerHTML = [
        despesas.length ? _recGrupoHTML('saidas', 'Despesa', 'var(--despesa-text)', despesas, aberto('saidas')) : '',
        receitas.length ? _recGrupoHTML('entradas', 'Receita', 'var(--receita-text)', receitas, aberto('entradas')) : '',
        encerradas.length ? _recEncerradasHTML(encerradas, aberto('encerradas')) : '',
    ].join('');
    lista.querySelectorAll('.subgrupo-organizador').forEach(_ajustarLabelsFiltro);
}

/** Liga os eventos da página (uma vez) e desenha a lista. Chamada ao abrir a aba "Recorrências". */
async function iniciarRecorrencias() {
    const e = _recElementos();
    if (!e.painel) return;
    if (!e.painel.dataset.ligado) {
        e.painel.dataset.ligado = '1';
        e.btnCriar.addEventListener('click', () => abrirFormRecorrencia(null));
        e.btnGerar.addEventListener('click', gerarRecorrenciasDoMes);
        document.getElementById('recFechar').addEventListener('click', fecharFormRecorrencia);
        document.getElementById('recCancelar').addEventListener('click', fecharFormRecorrencia);
        e.painel.addEventListener('submit', salvarRecorrencia);
        e.painel.querySelectorAll('.tipo-btn').forEach(b => b.addEventListener('click', () => _recDefinirTipo(b.dataset.tipo)));
        [e.freq, e.dia, e.inicio].forEach(el => el && el.addEventListener('change', atualizarFormRecorrencia));
        e.valor.addEventListener('input', () => { mascaraValorMoeda(e.valor); atualizarFormRecorrencia(); });
        // Duração (como as parcelas): ao focar vira número cru p/ digitar; as setinhas ▲▼ (events.js) e o blur formatam
        e.duracao.addEventListener('focus', () => { const n = _recDuracaoAtual(); e.duracao.value = n > 1 ? String(n) : ''; });
        e.duracao.addEventListener('input', () => { e.duracao.value = e.duracao.value.replace(/\D/g, '').slice(0, 3); atualizarFormRecorrencia(); });
        e.duracao.addEventListener('blur', atualizarFormRecorrencia);
        window.addEventListener('resize', () => { if (!e.painel.hidden) atualizarFormRecorrencia(); });
        e.freq.addEventListener('change', () => requestAnimationFrame(atualizarFormRecorrencia));
        e.lista.addEventListener('click', ev => {
            const modoBtn = ev.target.closest('[data-submodo]');
            const icone = ev.target.closest('[data-submodo-icone]');
            if (modoBtn || icone) {
                ev.preventDefault();
                const chave = (modoBtn || icone).closest('[data-grupo-chave]').dataset.grupoChave;
                _recFiltro[chave] = icone ? 'cronologica' : (_recFiltro[chave] === modoBtn.dataset.submodo ? 'cronologica' : modoBtn.dataset.submodo);
                renderListaRecorrencias();
                return;
            }
            const btn = ev.target.closest('[data-rec-act]');
            if (!btn) return;
            const id = Number(btn.closest('.rec-item').dataset.id);
            const acao = btn.dataset.recAct;
            const executar = async (fn, erroMsg) => { try { await fn(); await _recAtualizarTudo(); } catch (err) { console.error(err); mostrarNotificacao(erroMsg, 'erro'); } };
            if (acao === 'editar') abrirFormRecorrencia(_recorrencias.find(r => r.id === id));
            else if (acao === 'voltar') executar(() => reativarRecorrencia(id), 'Não consegui reativar a recorrência');
            else if (acao === 'encerrar') {
                mostrarDialogo({ titulo: 'Encerrar a recorrência?', texto: 'Os próximos lançamentos "a confirmar" são apagados; os já confirmados continuam. Ela vai para "Encerradas" e dá para voltar depois.',
                    acoes: [{ label: 'Cancelar' }, { label: 'Encerrar', primario: true, perigo: true, onClick: () => executar(() => encerrarRecorrencia(id), 'Não consegui encerrar a recorrência') }] });
            } else if (acao === 'excluir') {
                mostrarDialogo({ titulo: 'Excluir a recorrência?', texto: 'Os próximos lançamentos "a confirmar" são apagados; os já confirmados continuam como lançamentos normais.',
                    acoes: [{ label: 'Cancelar' }, { label: 'Excluir', primario: true, perigo: true, onClick: () => executar(() => excluirRecorrencia(id), 'Não consegui excluir a recorrência') }] });
            }
        });
    }
    if (!e.lista.dataset.toggleLigado) { // (uma vez só: antes era registrado a cada abertura da aba)
        e.lista.dataset.toggleLigado = '1';
        e.lista.addEventListener('toggle', ev => { const k = ev.target.dataset && ev.target.dataset.recChave; if (k) _recAbertos[k] = ev.target.open; }, true);
    }
    fecharFormRecorrencia(); // ao entrar na aba: lista + "+ Criar"
    _recPreencherListas();
    renderListaRecorrencias(); // (primeiro o que já está em memória, sem esperar a rede)
    await carregarRecorrencias();
    renderListaRecorrencias();
}
