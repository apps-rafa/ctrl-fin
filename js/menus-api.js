/**
 * API DE MENUS - SUPABASE
 * Gerencia categorias e métodos (tabela menu_itens).
 * Mantém as assinaturas usadas por js/menus-ui.js.
 * "linha" nas funções abaixo = coluna id (bigint) da tabela.
 */

// Conjunto padrão criado para cada novo usuário (inclui visitantes).
// Categorias são separadas por tipo de transação: despesa (saidas) x receita (entradas).
const CATEGORIAS_DESPESA_SEED = ['Alimentação', 'Alimentação app', 'Assinaturas', 'Contas',
    'Compras', 'Compras online', 'Lazer', 'Mercado', 'Saúde', 'Serviços',
    'Transporte app', 'Transporte'];
const CATEGORIAS_RECEITA_SEED = ['Salário', 'Bônus', '13º', 'PL', 'Freelance', CATEGORIA_REEMBOLSO, CATEGORIA_DINHEIRO_RECEITA];

// Palavras-chave padrão por categoria (despesa e receita): é o que o bot e a importação do banco usam para sugerir a
// categoria pelo texto/estabelecimento. Ficam na coluna menu_itens.palavras_chave e o usuário edita em Configurações > Categorias.
// Mesma lista da migração supabase/migrations/20261106_palavras_chave_categorias.sql (tests/palavras-chave.test.mjs confere).
const PALAVRAS_CHAVE_PADRAO = {
    'Saúde': ['drogaria', 'farmácia', 'droga raia', 'drogaraia', 'pacheco', 'pague menos', 'paguemenos', 'remédio', 'hospital', 'clínica', 'laboratório', 'dentista', 'odont', 'médico', 'consulta', 'academia', 'smart fit', 'smartfit', 'bodytech', 'bio ritmo', 'bioritmo'],
    'Mercado': ['supermercado', 'hortifruti', 'atacadão', 'carrefour', 'extra', 'pão de açúcar', 'assaí', 'mercado', 'feira'],
    'Alimentação': ['restaurante', 'lanchonete', 'padaria', 'pizzaria', 'churrascaria', 'almoço', 'janta', 'comida', 'ifood', 'rappi', 'mcdonalds', 'burger king', 'habib', 'subway'],
    'Transporte app': ['uber', '99app', '99pop'],
    'Transporte': ['táxi', 'ônibus', 'metrô', 'posto', 'ipiranga', 'shell', 'petrobras', 'ale combust', 'gasolina', 'estacionamento', 'zona azul'],
    'Assinaturas': ['netflix', 'spotify', 'disney', 'amazon prime', 'hbo', 'paramount', 'assinatura'],
    'Lazer': ['cinema', 'cinemark', 'teatro', 'show', 'festa', 'balada'],
    'Educação': ['escola', 'faculdade', 'universidade', 'udemy', 'alura', 'curso'],
    'Casa': ['condomínio', 'imobiliária', 'aluguel', 'luz', 'água', 'gás', 'internet', 'cemig', 'light sa', 'enel', 'sabesp', 'copasa', 'eletropaulo'],
    'Salário': ['salário'],
    'Venda': ['vendi', 'vendeu', 'vendemos', 'venderam', 'vender', 'venda', 'revend'],
    'Bônus': ['bônus', 'premiação'],
    'Freelance': ['freela'],
    'Racha': ['racha', 'dividi'],
    'Estorno': ['estorn'],
    'Reembolso': ['reembols']
};

/**
 * Se o usuário atual ainda não tem nenhum item de menu, cria o conjunto padrão.
 * Chamado no primeiro carregamento (novo usuário ou visitante).
 */
async function semearMenusPadraoSeVazio() {
    try {
        const { count, error } = await sb
            .from('menu_itens')
            .select('id', { count: 'exact', head: true });
        if (error) throw error;
        if (count && count > 0) return false;

        const cor = n => (typeof corPadraoChip === 'function' ? corPadraoChip(n) : null);
        const linhas = [
            ...CATEGORIAS_DESPESA_SEED.map(nome => ({ tipo: 'Categoria', nome, categoria_tipo: 'saidas', cor: cor(nome), palavras_chave: PALAVRAS_CHAVE_PADRAO[nome] || null })),
            ...CATEGORIAS_RECEITA_SEED.map(nome => ({ tipo: 'Categoria', nome, categoria_tipo: 'entradas', cor: cor(nome), palavras_chave: PALAVRAS_CHAVE_PADRAO[nome] || null })),
            { tipo: 'Método', nome: 'Dinheiro', metodo_kind: 'Dinheiro', cor: cor('Dinheiro') },
            { tipo: 'Método', nome: 'PIX', metodo_kind: 'PIX', cor: cor('PIX') }
        ];

        // Usuário de teste (login anônimo, "Testar sem cadastro"): já entra
        // com um cartão de crédito genérico cadastrado, pra não precisar
        // criar um na mão só pra testar o fluxo de Crédito/parcelamento.
        let ehAnonimo = false;
        try {
            const { data } = await sb.auth.getUser();
            ehAnonimo = !!data?.user?.is_anonymous;
        } catch (_) {}
        if (ehAnonimo) {
            linhas.push({
                tipo: 'Método', nome: 'Crédito — Genérico', metodo_kind: 'Crédito', banco: 'Genérico',
                dia_fechamento: 20, dia_vencimento: 27, cor: cor('Crédito — Genérico')
            });
        }

        const { error: insErr } = await sb.from('menu_itens').insert(linhas);
        if (insErr) throw insErr;
        return true;
    } catch (error) {
        console.error('Erro ao semear menus padrão:', error);
        return false;
    }
}

let _categoriaReembolsoGarantida = false;
/**
 * Garante que existem as categorias de receita fixas "Estorno", "Reembolso"
 * e "Dinheiro". Para usuários antigos que já tinham a lista de categorias
 * antes delas existirem (ou que só tinham a antiga "Reembolso/Estorno").
 */
async function garantirCategoriaReembolsoNoBanco() {
    if (_categoriaReembolsoGarantida) return;
    try {
        const fixas = [CATEGORIA_REEMBOLSO, CATEGORIA_DINHEIRO_RECEITA]; // Estorno agora é categoria de Despesa
        const { data, error } = await sb.from('menu_itens')
            .select('nome').eq('tipo', 'Categoria').eq('categoria_tipo', 'entradas')
            .in('nome', fixas);
        if (error) throw error;
        const existentes = new Set((data || []).map(r => r.nome));
        const faltando = fixas.filter(n => !existentes.has(n));
        if (faltando.length) {
            const cor = n => (typeof corPadraoChip === 'function' ? corPadraoChip(n) : null);
            await sb.from('menu_itens').insert(
                faltando.map(nome => ({ tipo: 'Categoria', nome, categoria_tipo: 'entradas', cor: cor(nome) }))
            );
        }
        // "Estorno" agora também é categoria de Despesa (é por ela que se lança)
        const { data: est } = await sb.from('menu_itens').select('id, status')
            .eq('tipo', 'Categoria').eq('categoria_tipo', 'saidas').eq('nome', CATEGORIA_ESTORNO).limit(1);
        if (est && est.length && est[0].status !== 'Ativo') {
            await sb.from('menu_itens').update({ status: 'Ativo' }).eq('id', est[0].id);
        }
        if (!est || !est.length) {
            await sb.from('menu_itens').insert({ tipo: 'Categoria', nome: CATEGORIA_ESTORNO, categoria_tipo: 'saidas',
                cor: typeof corPadraoChip === 'function' ? corPadraoChip(CATEGORIA_ESTORNO) : null });
        }
        _categoriaReembolsoGarantida = true;
    } catch (e) {
        console.error('Erro ao garantir categorias de estorno/reembolso no banco:', e);
    }
}

function mapearItemMenu(row) {
    return {
        linha: row.id,
        id: row.id,
        tipo: row.tipo,
        nome: row.nome,
        descricao: row.descricao || '',
        status: row.status || 'Ativo',
        cor: row.cor || null,
        palavrasChave: Array.isArray(row.palavras_chave) ? row.palavras_chave : [],   // só Categoria: palavras que sugerem esta categoria
        limites: Array.isArray(row.limites) ? row.limites : [],   // só Categoria de despesa: histórico do limite mensal (ver limiteNoMes)
        categoriaTipo: row.categoria_tipo || null,   // 'saidas' | 'entradas' (só Categoria)
        metodoKind: row.metodo_kind || null,
        banco: row.banco || '',
        diaFechamento: row.dia_fechamento || null,
        diaVencimento: row.dia_vencimento || null,
        melhorDiaCompra: row.melhor_dia_compra || null,
        ordem: row.ordem ?? null,   // posição manual na lista (menor = mais acima)
        desativadoEm: row.desativado_em || null   // quando ficou inativo (regras de inativo não valem pro passado)
    };
}

/* ---------- Limite mensal por categoria (histórico) ----------
 * menu_itens.limites = [{ desde: 'YYYY-MM', valor: número | null }]: cada mudança vale do mês "desde" em diante, até a
 * próxima (null = sem limite dali em diante). Mudar o limite num mês não mexe nos anteriores — o passado fica como rodou.
 * A mesma leitura existe no bot (supabase/functions/telegram-webhook/lancamentos.ts: limiteNoMes). */

/** 'YYYY-MM' de uma data (Date ou 'YYYY-MM-DD'). */
function mesDoLimite(d) {
    if (d instanceof Date) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return String(d || '').slice(0, 7);
}

/** Limite que vale no mês ('YYYY-MM'): o da última mudança feita até ele; null = sem limite. */
function limiteNoMes(limites, mes) {
    let vigente = null;
    [...(limites || [])].sort((a, b) => String(a.desde).localeCompare(String(b.desde))).forEach(l => {
        if (String(l.desde) <= mes) vigente = Number(l.valor) > 0 ? Number(l.valor) : null;
    });
    return vigente;
}

/** Histórico novo ao pôr `valor` (0/null = sem limite) a partir de `mes`. Mudanças já marcadas para meses seguintes
 *  continuam valendo a partir delas; se o valor for o mesmo que já valia, não cria entrada. */
function definirLimiteDesde(limites, mes, valor) {
    const lista = (limites || []).filter(l => String(l.desde) !== mes);
    const v = Number(valor) > 0 ? Math.round(Number(valor) * 100) / 100 : null;
    if (limiteNoMes(lista, mes) !== v) lista.push({ desde: mes, valor: v });
    return lista.sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
}

/** Pílulas do mês, já ordenadas: [{nome, limite, gasto, pct, nivel}]. Função pura (testada); usada pela faixa do dashboard. */
function pilulasLimites(limitesPorCategoria, gasto, mes) {
    return Object.entries(limitesPorCategoria || {})
        .filter(([nome]) => nome !== (typeof CATEGORIA_ESTORNO !== 'undefined' ? CATEGORIA_ESTORNO : 'Estorno'))
        .map(([nome, hist]) => {
            const limite = limiteNoMes(hist, mes);
            if (!(limite > 0)) return null;
            const g = Math.max(0, (gasto && gasto.get(nome)) || 0);
            const pct = Math.floor(g / limite * 100);
            return { nome, limite, gasto: g, pct, nivel: g >= limite ? 'passou' : pct >= 80 ? 'alerta' : 'ok' };
        })
        .filter(Boolean)
        .sort((a, b) => (b.nivel === 'passou') - (a.nivel === 'passou') || (b.gasto / b.limite) - (a.gasto / a.limite) || b.gasto - a.gasto);
}

/** Mediana de uma lista de números (média dos dois do meio quando o tamanho é par). */
function mediana(valores) {
    const v = [...valores].sort((a, b) => a - b);
    if (!v.length) return 0;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Sugestão de limite pelo gasto dos meses anteriores (um valor por mês, 0 = mês sem gasto nela).
 *  Usa a MEDIANA, não a média: um mês fora do padrão (obra, remédio comprado para o ano todo) fica isolado e não
 *  puxa o valor. Meses antes do primeiro gasto nela ficam de fora (categoria nova). Arredonda para cima, de 10 em 10.
 *  Precisa de pelo menos 2 meses de histórico; sem gasto, sem sugestão.
 *  @returns {{valor:number, base:number, meses:number}|null} base = a mediana antes do arredondamento */
function sugestaoLimite(gastosMensais) {
    const lista = (gastosMensais || []).map(v => Math.max(0, Number(v) || 0));
    while (lista.length && !(lista[0] > 0)) lista.shift(); // meses antes do primeiro gasto: a categoria ainda não era usada
    if (lista.length < 2) return null;
    const base = mediana(lista);
    if (!(base > 0)) return null;
    return { valor: Math.ceil(base / 10) * 10, base: Math.round(base * 100) / 100, meses: lista.length };
}

/** Corte acima disso (sobre o que a categoria costuma gastar) é difícil de cumprir: o limite tende a estourar. */
const CORTE_DIFICIL = 0.25;

/**
 * Propõe limites para sobrar um valor: reparte `disponivel` (receita − o que quer que sobre − o gasto das categorias que
 * ficam sem limite) entre as categorias, proporcional à base de cada uma (a sugestão, ou o limite atual).
 * Nenhum limite fica abaixo do que a categoria já gastou no mês (arredondado para cima de 10 em 10); os demais são
 * arredondados de 10 em 10 sem a soma passar (a sobra do arredondamento volta para quem perdeu mais nele). Se a base já cabe, os limites são a própria base.
 * @param {{id:*, base:number, gasto:number}[]} itens
 * @returns {{ok:true, limites:Map, corte:number, sobra:number, avisos:{id:*, corte:number}[]}
 *          | {ok:false, motivo:'receita'|'gasto', minimo?:number}}
 *   corte = fração cortada da soma das bases; sobra = o que passa do pedido; avisos = categorias com corte > CORTE_DIFICIL
 */
/** Alvos das etapas 1 e 2 do "Distribuir folga", pelo gasto dos meses anteriores (os mesmos da sugestão):
 *  seguranca = o 2º maior mês (um mês "puxado" que já aconteceu), maximo = o maior. De 10 em 10, para cima.
 *  @returns {{seguranca:number, maximo:number}|null} null = menos de 2 meses de histórico */
function alvosDoHistorico(gastosMensais) {
    const lista = (gastosMensais || []).map(v => Math.max(0, Number(v) || 0));
    while (lista.length && !(lista[0] > 0)) lista.shift();
    if (lista.length < 2) return null;
    const ord = [...lista].sort((a, b) => b - a);
    const dez = v => Math.ceil(Math.round(v * 100) / 1000) * 10;
    return { seguranca: dez(ord[1]), maximo: dez(ord[0]) };
}

/**
 * Etapas 1 e 2 do "Distribuir folga": sobe cada categoria até o alvo dela (o 2º maior ou o maior gasto do histórico),
 * sem passar da folga. Se a folga não cobre todos os alvos, reparte de 10 em 10 proporcional ao que falta a cada uma.
 * Cada limite parte do maior entre ele e o já gasto, arredondado para cima de 10 em 10.
 * @param {{id:*, limite:number, gasto:number, alvo:number}[]} itens  sem alvo (ou alvo abaixo do limite) não muda
 * @returns {Map} id -> limite novo (vazio = nada a subir nesta etapa ou sem folga)
 */
function subirAteAlvos(itens, folga) {
    const dez = v => Math.ceil(Math.round(Math.max(0, v || 0) * 100) / 1000) * 10;
    const novos = new Map();
    const lista = (itens || []).filter(i => i.limite > 0 && i.alvo > Math.max(i.limite, i.gasto || 0))
        .map(i => { const atual = Math.max(i.limite, i.gasto || 0); const partida = dez(atual); return { i, atual, partida, max: Math.max(0, Math.round((dez(i.alvo) - partida) / 10)) }; });
    if (!lista.length) return novos;
    const arredondar = lista.reduce((s, x) => s + x.partida - x.atual, 0);
    const precisa = lista.reduce((s, x) => s + x.max, 0);
    const passos = Math.min(precisa, Math.floor((folga - arredondar) / 10 + 1e-9));
    if (passos <= 0) return novos;
    const partes = lista.map(x => { const ideal = passos * x.max / precisa; return { ...x, ideal, n: Math.min(x.max, Math.floor(ideal + 1e-9)) }; });
    let resto = passos - partes.reduce((s, p) => s + p.n, 0);
    [...partes].sort((a, b) => (b.ideal - b.n) - (a.ideal - a.n)).forEach(p => { if (resto > 0 && p.n < p.max) { p.n++; resto--; } });
    partes.forEach(p => { if (p.n > 0 || p.partida !== p.atual) novos.set(p.i.id, p.partida + p.n * 10); });
    return novos;
}

/**
 * "Distribuir folga": quando sobra mais que o pedido, sobe os limites até sobrar (quase) exatamente o pedido.
 * A folga se reparte de 10 em 10, proporcional ao peso de cada categoria (a sugestão, ou o limite); cada limite parte do
 * maior entre ele e o já gasto, arredondado para cima de 10 em 10 (o que passou do limite já sai do Livre). Sobra < R$ 10 fica.
 * @param {{id:*, limite:number, gasto:number, peso:number}[]} itens  só as categorias com limite entram
 * @param {number} folga  o que sobra além do pedido
 * @returns {Map} id -> limite novo (vazio = não há folga para repartir)
 */
function distribuirFolga(itens, folga) {
    const dez = v => Math.ceil(Math.round(Math.max(0, v || 0) * 100) / 1000) * 10;
    const lista = (itens || []).filter(i => i.limite > 0);
    const novos = new Map();
    if (!lista.length) return novos;
    const partida = i => dez(Math.max(i.limite, i.gasto || 0));
    const arredondar = lista.reduce((s, i) => s + partida(i) - Math.max(i.limite, i.gasto || 0), 0);
    const passos = Math.floor((folga - arredondar) / 10 + 1e-9);
    if (passos <= 0) return novos;
    const peso = i => (i.peso > 0 ? i.peso : partida(i));
    const somaPeso = lista.reduce((s, i) => s + peso(i), 0);
    const partes = lista.map(i => { const ideal = passos * peso(i) / somaPeso; return { i, ideal, n: Math.floor(ideal + 1e-9) }; });
    let resto = passos - partes.reduce((s, p) => s + p.n, 0);
    [...partes].sort((a, b) => (b.ideal - b.n) - (a.ideal - a.n)).forEach(p => { if (resto > 0) { p.n++; resto--; } });
    partes.forEach(p => novos.set(p.i.id, partida(p.i) + p.n * 10));
    return novos;
}

function proporLimites(itens, disponivel) {
    const lista = (itens || []).filter(i => i.base > 0);
    const dez = v => Math.ceil(Math.max(0, v || 0) / 10) * 10;
    if (!(disponivel > 0)) return { ok: false, motivo: 'receita' };
    const somaBase = lista.reduce((s, i) => s + i.base, 0);
    const limites = new Map();
    // sem corte, o limite é a base, mas nunca abaixo do que a categoria já gastou no mês (senão a sobra prometida não fecha com o Livre)
    const semCorte = i => (i.gasto > i.base ? dez(i.gasto) : i.base);
    const somaSemCorte = lista.reduce((s, i) => s + semCorte(i), 0);
    if (somaSemCorte <= disponivel) {
        lista.forEach(i => limites.set(i.id, semCorte(i)));
        return { ok: true, limites, corte: 0, sobra: Math.round((disponivel - somaSemCorte) * 100) / 100, avisos: [] };
    }
    const minimo = lista.reduce((s, i) => s + dez(i.gasto), 0);
    if (minimo > disponivel) return { ok: false, motivo: 'gasto', minimo };
    // corte proporcional; quem cairia abaixo do que já gastou fica no piso, e o resto se reparte de novo entre os outros
    const piso = new Map();
    for (;;) {
        const livres = lista.filter(i => !piso.has(i.id));
        const resto = disponivel - [...piso.values()].reduce((s, v) => s + v, 0);
        const baseLivre = livres.reduce((s, i) => s + i.base, 0);
        const fator = baseLivre > 0 ? resto / baseLivre : 0;
        const novos = livres.filter(i => i.base * fator < dez(i.gasto));
        if (!novos.length) {
            livres.forEach(i => limites.set(i.id, Math.floor(i.base * fator / 10) * 10));
            // a sobra do arredondamento volta, de 10 em 10, para quem perdeu mais nele
            let sobra = Math.floor((resto - livres.reduce((s, i) => s + limites.get(i.id), 0)) / 10 + 1e-9);
            [...livres].sort((x, y) => (y.base * fator - limites.get(y.id)) - (x.base * fator - limites.get(x.id)))
                .forEach(i => { if (sobra > 0) { limites.set(i.id, limites.get(i.id) + 10); sobra--; } });
            break;
        }
        novos.forEach(i => piso.set(i.id, dez(i.gasto)));
    }
    piso.forEach((v, id) => limites.set(id, v));
    const somaLim = [...limites.values()].reduce((s, v) => s + v, 0);
    const avisos = lista.map(i => ({ id: i.id, corte: 1 - limites.get(i.id) / i.base }))
        .filter(a => a.corte > CORTE_DIFICIL).sort((a, b) => b.corte - a.corte);
    return { ok: true, limites, corte: Math.max(0, 1 - somaLim / somaBase), sobra: Math.round((disponivel - somaLim) * 100) / 100, avisos };
}

/** O item já valia nessa data? Ativo (ou sem data de desativação) vale sempre; inativo vale até o dia em que foi desativado.
 *  Assim uma regra nova (fatura, sugestão...) nunca se aplica retroativamente a quem já estava desativado. */
function itemAtivoEm(item, dataISO) {
    if (!item || item.status === 'Ativo' || !item.desativadoEm) return true;
    return String(dataISO).slice(0, 10) <= String(item.desativadoEm).slice(0, 10);
}

/** Rótulo mostrado no dropdown do formulário para um método */
function rotuloMetodo(item) {
    if (!item.metodoKind || item.metodoKind === 'Dinheiro') return item.nome;
    // O tipo "PIX/Débito" aparece só como "PIX" (o valor interno do tipo não muda)
    const tipo = item.metodoKind === 'PIX/Débito' ? 'PIX' : item.metodoKind;
    if (item.banco) return `${tipo} ${item.banco}`;
    // Sem banco (o PIX "base"): o nome cadastrado vale por si — editável em
    // Configurações > Formas de pagamento, mesmo esse método não podendo
    // ser removido. Sem edição nenhuma, item.nome já é "PIX" (do seed).
    return item.nome || tipo;
}

/** "Mercado Pago" -> "M. Pago" (2+ palavras: inicial de cada uma, menos a
 *  última, que fica por extenso). Banco de 1 palavra só (ex. "Bradesco")
 *  volta como veio — quem encurta esse caso é rotuloMetodoNiveis(). */
function _abreviarBanco(banco) {
    const partes = String(banco).trim().split(/\s+/);
    if (partes.length < 2) return banco;
    return partes.slice(0, -1).map(p => p[0].toUpperCase() + '.').join(' ') + ' ' + partes[partes.length - 1];
}

/** 3 níveis do rótulo de um método, do mais completo ao mais curto — pros
 *  lugares (chip da lista, principalmente) onde o espaço aperta:
 *    "Crédito Bradesco" -> "CC Bradesco" -> "CC Brad."
 *    "PIX Mercado Pago"  -> "PIX M. Pago" (já cabe, os 2 níveis ficam iguais)
 *  Dinheiro/PIX sem banco não têm o que encurtar — os 3 níveis saem iguais. */
function rotuloMetodoNiveis(item) {
    const full = rotuloMetodo(item);
    if (!item.metodoKind || item.metodoKind === 'Dinheiro' || !item.banco) {
        return { full, media: full, curto: full };
    }
    const tipo = item.metodoKind === 'PIX/Débito' ? 'PIX' : (item.metodoKind === 'Crédito' ? 'CC' : item.metodoKind);
    const bancoMedio = _abreviarBanco(item.banco);
    const bancoCurto = bancoMedio !== item.banco ? bancoMedio : (item.banco.length > 5 ? item.banco.slice(0, 4) + '.' : item.banco);
    return { full, media: `${tipo} ${bancoMedio}`, curto: `${tipo} ${bancoCurto}` };
}

/** Rótulo da forma de pagamento padrão da RECEITA (o primeiro PIX ativo), ou '' se não houver. */
function rotuloPixPadrao() {
    const pix = ((typeof estadoApp !== 'undefined' && estadoApp.menus && estadoApp.menus.metodos) || []).find(m => m.metodoKind === 'PIX' || m.metodoKind === 'PIX/Débito');
    return pix ? rotuloMetodo(pix) : '';
}

/**
 * Carrega todos os itens (ativos e inativos), agrupados por tipo.
 */
async function carregarMenusCompleto() {
    try {
        await garantirCategoriaReembolsoNoBanco();
        const { data, error } = await sb
            .from('menu_itens')
            .select('*')
            .order('ordem', { ascending: true, nullsFirst: false })
            .order('nome', { ascending: true });

        if (error) throw error;

        const itens = (data || []).map(mapearItemMenu);
        const categorias = itens.filter(i => i.tipo === 'Categoria');
        return {
            categorias,
            categoriasDespesa: categorias.filter(c => c.categoriaTipo !== 'entradas'),
            categoriasReceita: categorias.filter(c => c.categoriaTipo === 'entradas'),
            metodos: itens.filter(i => i.tipo === 'Método')
        };
    } catch (error) {
        console.error('Erro ao carregar menus:', error);
        mostrarNotificacao('Erro ao carregar menus', 'erro');
        return null;
    }
}

/**
 * Itens de um tipo específico ('Categoria' | 'Método' | 'Recorrência')
 */
async function obterItensPorTipo(tipo) {
    try {
        const { data, error } = await sb
            .from('menu_itens')
            .select('*')
            .eq('tipo', tipo)
            .order('nome', { ascending: true });

        if (error) throw error;
        return (data || []).map(mapearItemMenu);
    } catch (error) {
        console.error('Erro ao obter itens:', error);
        return null;
    }
}

/**
 * Adiciona novo item ao menu.
 * @param {string} tipo   'Categoria' | 'Método' | 'Recorrência'
 * @param {string} nome
 * @param {object} extra  campos opcionais: descricao, metodo_kind, banco,
 *                        dia_fechamento, dia_vencimento, melhor_dia_compra
 */
async function adicionarItemMenuAPI(tipo, nome, extra = {}) {
    try {
        // Novo item entra no fim da lista (maior ordem do grupo + 1), a
        // menos que já tenha vindo com uma ordem explícita.
        let ordem = extra.ordem;
        if (ordem == null) {
            let query = sb.from('menu_itens').select('ordem').eq('tipo', tipo);
            query = extra.categoria_tipo
                ? query.eq('categoria_tipo', extra.categoria_tipo)
                : query.is('categoria_tipo', null);
            const { data: existentes } = await query.order('ordem', { ascending: false }).limit(1);
            ordem = (existentes && existentes[0] && existentes[0].ordem != null) ? existentes[0].ordem + 1 : 1;
        }

        const { error } = await sb
            .from('menu_itens')
            .insert({ tipo, nome, ordem, ...extra });

        if (error) throw error;
        mostrarNotificacao(`${nome} adicionado com sucesso!`, 'sucesso');
        return true;
    } catch (error) {
        console.error('Erro ao adicionar item:', error);
        const msg = error.code === '23505' ? 'Item já existe' : 'Erro ao adicionar item';
        mostrarNotificacao(msg, 'erro');
        return false;
    }
}

/**
 * Edita um item existente. `campos` = objeto com o que mudar
 * (nome, descricao, status, banco, dia_fechamento, ...).
 */
async function editarItemMenuAPI(linha, campos) {
    try {
        // Lançamentos guardam o NOME (método/categoria) como texto: se o nome/rótulo mudar,
        // os lançamentos antigos (e a fila de revisão) precisam acompanhar.
        const { data: antes } = await sb.from('menu_itens').select('*').eq('id', linha).maybeSingle();
        const { error } = await sb.from('menu_itens').update(campos).eq('id', linha);
        if (error) throw error;
        if (antes) await _propagarRenomeacaoMenu(antes, linha);
        mostrarNotificacao('Item atualizado com sucesso!', 'sucesso');
        return true;
    } catch (error) {
        console.error('Erro ao atualizar item:', error);
        mostrarNotificacao('Erro ao atualizar item', 'erro');
        return false;
    }
}

async function _recarregarAposRenomear() {
    if (typeof recarregarDados === 'function') await recarregarDados(); // os chips antigos acompanham o novo nome
    if (typeof atualizarUI === 'function') atualizarUI();
}

/** Depois de editar um item de menu: se o rótulo mudou, atualiza os lançamentos que usam o rótulo antigo. */
async function _propagarRenomeacaoMenu(antes, linha) {
    try {
        const { data: depois } = await sb.from('menu_itens').select('*').eq('id', linha).maybeSingle();
        if (!depois) return;
        const ant = mapearItemMenu(antes), dep = mapearItemMenu(depois);
        if (antes.tipo === 'Método') {
            const velho = rotuloMetodo(ant), novo = rotuloMetodo(dep);
            if (velho && novo && velho !== novo) {
                const { error } = await renomearMetodoNasTransacoesAPI(velho, novo);
                if (error) console.error('Erro ao atualizar lançamentos da forma de pagamento:', error);
                else await _recarregarAposRenomear();
            }
        } else if (antes.tipo === 'Categoria') {
            if (ant.nome && dep.nome && ant.nome !== dep.nome) {
                const { error } = await renomearCategoriaNasTransacoesAPI(ant.nome, dep.nome);
                if (error) console.error('Erro ao atualizar lançamentos da categoria:', error);
                await sb.from('transacoes_importadas').update({ categoria_sugerida: dep.nome }).eq('categoria_sugerida', ant.nome);
                if (!error) await _recarregarAposRenomear();
            }
        }
    } catch (e) {
        console.error('Falha ao propagar renomeação do menu:', e);
    }
}

/**
 * Remove um item (delete definitivo)
 */
async function removerItemMenuAPI(linha) {
    try {
        const { error } = await sb.from('menu_itens').delete().eq('id', linha);
        if (error) throw error;
        mostrarNotificacao('Item removido com sucesso!', 'sucesso');
        return true;
    } catch (error) {
        console.error('Erro ao remover item:', error);
        mostrarNotificacao('Erro ao remover item', 'erro');
        return false;
    }
}

/**
 * Desativa um item (status = Inativo)
 */
async function desativarItemMenuAPI(linha) {
    return _mudarStatusItem(linha, 'Inativo', 'Item desativado com sucesso!');
}

/**
 * Ativa um item (status = Ativo)
 */
async function ativarItemMenuAPI(linha) {
    return _mudarStatusItem(linha, 'Ativo', 'Item ativado com sucesso!');
}

/**
 * Salva uma nova ordem pra vários itens de uma vez (reordenar manual ou
 * "A→Z"). Sem notificação por item — só uma, no fim, feita por quem chama.
 * @param {{id:number, ordem:number}[]} atualizacoes
 */
async function salvarOrdemMenuAPI(atualizacoes) {
    try {
        for (const { id, ordem } of atualizacoes) {
            const { error } = await sb.from('menu_itens').update({ ordem }).eq('id', id);
            if (error) throw error;
        }
        return true;
    } catch (error) {
        console.error('Erro ao salvar ordem:', error);
        mostrarNotificacao('Erro ao salvar a ordem', 'erro');
        return false;
    }
}

async function _mudarStatusItem(linha, status, msgOk) {
    try {
        // Guarda QUANDO foi desativado (e limpa ao reativar): o que é inativo só vale a partir dessa data
        const { error } = await sb.from('menu_itens').update({ status, desativado_em: status === 'Inativo' ? new Date().toISOString() : null }).eq('id', linha);
        if (error) throw error;
        mostrarNotificacao(msgOk, 'sucesso');
        return true;
    } catch (error) {
        console.error('Erro ao mudar status do item:', error);
        mostrarNotificacao('Erro ao atualizar item', 'erro');
        return false;
    }
}
