// Edge Function: pluggy-webhook
//
// Chamada pela própria Pluggy (não pelo client) quando há novidade num
// item conectado (item/updated, transactions/created, ...). Sem
// verify_jwt — a Pluggy não manda um JWT nosso — protegida por um
// segredo próprio na query string (?wh=...) e NUNCA confia no corpo do
// payload: usa só o itemId como gatilho pra rebuscar os dados de
// verdade na API da Pluggy, com nossas credenciais.
//
// Roda com a service role key (não há sessão de usuário num webhook) —
// por isso resolve o usuário só a partir do itemId (que só existe em
// pluggy_contas de usuários reais), nunca de nada vindo do payload. A API
// key da Pluggy usada depois é a do PRÓPRIO dono da conta (ver
// getPluggyApiKey abaixo), não necessariamente a global.
//
// Segredos usados: PLUGGY_WEBHOOK_SECRET (sempre) e, só como fallback pra
// quem não cadastrou credencial própria em Configurações > Open Finance >
// Dados cadastrais, PLUGGY_CLIENT_ID/PLUGGY_CLIENT_SECRET.
// Ver plano da integração: memória "app-financeiro-pluggy-integracao".

import { createClient } from "npm:@supabase/supabase-js@2";
import { categoriaPorPalavraChave } from "../_shared/palavras-chave.ts";
import { enviarPush } from "../_shared/webpush.ts";
import { aplicarFaturaPluggy, compDaFatura, type FaturaBanco } from "../_shared/fatura-pluggy.ts";
import { ehTransferenciaPropria } from "../_shared/transferencia-propria.ts";
import { analisarParecidos, textoParecidos, tecladoParecidos, montarAvisoPluggy, competenciaAvisoPluggy } from "../_shared/parecidos.ts";

const PLUGGY_API_URL = "https://api.pluggy.ai";
const DIAS_HISTORICO_PRIMEIRA_SYNC = 30;
const DIAS_RETROATIVOS = 45;

// deno-lint-ignore no-explicit-any
type ClienteSupabase = any;

// Credencial da Pluggy a usar pra um usuário: a PRÓPRIA (Configurações >
// Open Finance > Dados cadastrais, tabela pluggy_credenciais) se ele tiver
// cadastrado uma; senão os secrets globais da função. Duplicado em cada
// função Pluggy de propósito — são deployadas de forma independente.
async function getPluggyApiKey(cliente: ClienteSupabase, userId: string): Promise<string> {
  const { data } = await cliente
    .from("pluggy_credenciais")
    .select("client_id, client_secret")
    .eq("user_id", userId)
    .maybeSingle();
  let clientId = data?.client_id as string | undefined;
  let clientSecret = data?.client_secret as string | undefined;
  if (!clientId || !clientSecret) {
    clientId = Deno.env.get("PLUGGY_CLIENT_ID");
    clientSecret = Deno.env.get("PLUGGY_CLIENT_SECRET");
  }
  if (!clientId || !clientSecret) {
    throw new Error(
      "Nenhuma credencial da Pluggy disponível (nem própria em Configurações > Open Finance > Dados cadastrais, nem os secrets globais da função)",
    );
  }
  const resp = await fetch(`${PLUGGY_API_URL}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, clientSecret }),
  });
  if (!resp.ok) {
    throw new Error(`Pluggy /auth falhou (${resp.status}): ${await resp.text()}`);
  }
  const authData = await resp.json();
  return authData.apiKey as string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Duplicado aqui de propósito — funções Pluggy são deployadas de forma
// independente.
interface ItemNovoTelegram {
  id: number;
  tipo: "entradas" | "saidas";
  valor: number;
  data: string;
  descricao_banco: string | null;
  categoria_sugerida: string | null;
  metodo_sugerido: number | null;
  parcela_num?: number | null;
  parcelas_total?: number | null;
}

/** Texto vindo do banco sem endereço de site ("apple.com/bill" -> "Apple"): o Telegram transformava em link com pré-visualização. */
function limparLinks(t: string): string {
  return String(t ?? "").replace(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+)\.(?:com|net|org|io|app|co|me|tv|gov|edu|br)(?:\.[a-z]{2})?(?:\/\S*)?/gi, (_m, nome: string) => nome.charAt(0).toUpperCase() + nome.slice(1));
}

async function enviarMensagemTelegram(token: string, chatId: number, texto: string, botoes: unknown[][], html = true) {
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: texto,
        ...(html ? { parse_mode: "HTML" } : {}),
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: botoes },
      }),
    });
    if (!resp.ok) console.error("Telegram sendMessage falhou:", resp.status, await resp.text());
  } catch (e) {
    console.error("Erro ao chamar Telegram sendMessage:", e);
  }
}

// Só avisa transação do MÊS VIGENTE — a sincronização olha 45 dias atrás (e a 1ª sync de uma conta nova
// traz tudo), mas lançamentos de meses anteriores entram só na fila do app, sem aviso no Telegram.

async function notificarTelegramNovas(
  supabaseAdmin: ClienteSupabase,
  userId: string,
  itens: ItemNovoTelegram[],
): Promise<void> {
  const mesVigente = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 7); // mês de hoje em Brasília
  itens = itens.filter((i) => String(i.data).slice(0, 7) === mesVigente);
  if (!itens.length) return;
  const { data: tgUser } = await supabaseAdmin
    .from("telegram_users")
    .select("chat_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!tgUser) {
    // Sem Telegram: um aviso só no aparelho (Web Push) — as movimentações ficam para revisar em Open Finance
    const n = itens.length;
    const primeira = limparLinks(itens[0].descricao_banco || "Lançamento do banco");
    await enviarPush(supabaseAdmin, userId, {
      titulo: "🏦 Banco: " + (n === 1 ? "1 movimentação nova" : n + " movimentações novas"),
      corpo: (n === 1 ? primeira + " · R$ " + Number(itens[0].valor).toFixed(2).replace(".", ",") : "Inclui: " + primeira) + "\nRevise no app em ⚙️ Configurações > 🏦 Open Finance.",
      url: "./", tag: "pluggy",
    });
    return;
  }
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return;

  const metodoIds = [...new Set(itens.map((i) => i.metodo_sugerido).filter((x): x is number => x != null))];
  const { data: metodos } = metodoIds.length
    ? await supabaseAdmin.from("menu_itens").select("id, nome, metodo_kind, banco").in("id", metodoIds)
    : { data: [] as { id: number; nome: string; metodo_kind: string | null; banco: string | null }[] };

  const metodoDoItem = (id: number | null) => {
    if (!id) return null;
    const m = (metodos ?? []).find((x: { id: number }) => x.id === id);
    return m ? { rotulo: rotuloMetodo(m), kind: m.metodo_kind } : null;
  };

  for (const item of itens) {
    // Antes de avisar, a mesma busca de qualquer lançamento automático: se já existe algo parecido, pergunta (mesmas opções das outras origens).
    try {
      const { casada, parecidos } = await analisarParecidos(supabaseAdmin, userId, { tipo: item.tipo, valor: Number(item.valor), data: String(item.data).slice(0, 10), texto: String(item.descricao_banco ?? "") });
      const achados = casada ? [casada] : parecidos;
      if (achados.length) {
        await enviarMensagemTelegram(token, tgUser.chat_id, textoParecidos({ origem: "pluggy", titulo: limparLinks(item.descricao_banco || "Lançamento do banco"), tipo: item.tipo === "entradas" ? "entradas" : "saidas", valor: Number(item.valor), data: String(item.data).slice(0, 10), parecidos: achados }), tecladoParecidos("pluggy", item.id).inline_keyboard, false);
        continue;
      }
    } catch (e) { console.error("parecidos (pluggy):", e); }
    const metodo = metodoDoItem(item.metodo_sugerido);
    const competencia = await competenciaAvisoPluggy(supabaseAdmin, userId, String(item.data), metodo);
    const { texto, botoes } = montarAvisoPluggy(item, metodo, limparLinks, competencia);
    await enviarMensagemTelegram(token, tgUser.chat_id, texto, botoes);
  }
}

/** Avisa no Telegram (todos os chats vinculados) que algo falhou em segundo plano — no
 *  máximo 1 alerta por hora para a mesma chave (tabela alertas_bot), pra não virar spam. */
async function avisarErroTelegram(
  supabaseAdmin: ClienteSupabase,
  chave: string,
  texto: string,
): Promise<void> {
  try {
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    if (!token) return;
    const { data } = await supabaseAdmin.from("alertas_bot").select("enviado_em").eq("chave", chave).maybeSingle();
    if (data && Date.now() - new Date(data.enviado_em).getTime() < 60 * 60 * 1000) return;
    await supabaseAdmin.from("alertas_bot").upsert({ chave, enviado_em: new Date().toISOString() });
    const { data: users } = await supabaseAdmin.from("telegram_users").select("chat_id");
    for (const u of (users ?? []) as { chat_id: number }[]) {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: u.chat_id, text: String(texto).slice(0, 900) }),
      }).catch(() => {});
    }
  } catch (e) {
    console.error("Falha ao avisar erro:", e);
  }
}

/** Movimentos que só trocam o dinheiro de lugar (resgate/aplicação, saldo
 *  reservado, pagamento da fatura do cartão) — não são receita nem despesa de
 *  verdade. Entram na fila já como "ignorada" (visível em "Já ignoradas",
 *  com ↺ pra reativar), sem avisar no Telegram. */
function ehMovimentoInterno(operationType: string | null | undefined): boolean {
  const op = String(operationType ?? "").toUpperCase();
  return op === "RESGATE_APLIC_FINANCEIRA" || op.startsWith("APLIC")
    || op === "TRANSFERENCIA_SALDO_RESERVADO" || op === "PAGAMENTO_FATURA";
}

/** Guarda as faturas do banco (pluggy_faturas) de um cartão — usadas no app pra
 *  conferir o total lançado com o total da fatura e, aqui, pra confirmar o fechamento
 *  (ver _shared/fatura-pluggy.ts). Devolve as faturas lidas; não derruba o sync. */
async function guardarFaturasBanco(
  // deno-lint-ignore no-explicit-any
  cliente: any, userId: string, contaId: number, accountId: string, apiKey: string,
): Promise<FaturaBanco[]> {
  try {
    const bills = await pluggyGet(`/bills?accountId=${accountId}`, apiKey);
    const faturas = (bills.results ?? []).filter((b: { id?: string }) => b?.id).map((b: Record<string, unknown>) => ({
      user_id: userId, conta_id: contaId, bill_id: b.id,
      vencimento: b.dueDate ? String(b.dueDate).slice(0, 10) : null,
      fechamento: b.billClosingDate ? String(b.billClosingDate).slice(0, 10) : null,
      total: typeof b.totalAmount === "number" ? b.totalAmount : null,
      minimo: typeof b.minimumPaymentAmount === "number" ? b.minimumPaymentAmount : null,
      atualizado_em: new Date().toISOString(),
    }));
    if (faturas.length) await cliente.from("pluggy_faturas").upsert(faturas, { onConflict: "user_id,bill_id" });
    return faturas.map((f: { bill_id: string; fechamento: string | null; vencimento: string | null }) => ({ bill_id: f.bill_id, fechamento: f.fechamento, vencimento: f.vencimento }));
  } catch (e) {
    console.error(`Faturas indisponíveis (conta ${contaId}):`, e);
    return [];
  }
}

/** Mesmo rótulo do formulário do app (js/menus-api.js:rotuloMetodo). */
/** Chave de uma descrição do banco pra reconhecer o mesmo estabelecimento ("GUANABARA 0123" ==
 *  "guanabara 4567"): minúsculas, sem acento, sem números/pontuação. Vazia se muito curta. */
function chaveDescricaoBanco(d: string | null | undefined): string {
  const k = String(d ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  return k.length >= 4 ? k : "";
}

/** O que você JÁ corrigiu antes: descrição do banco -> categoria final do lançamento
 *  (a mais recente vale). Usado no lugar da sugestão automática. */
async function carregarCategoriasAprendidas(
  // deno-lint-ignore no-explicit-any
  cliente: any, userId: string,
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  try {
    const { data } = await cliente.from("transacoes").select("categoria, dados_originais, data")
      .eq("user_id", userId).eq("origem", "pluggy").order("data", { ascending: false }).limit(3000);
    for (const t of (data ?? []) as { categoria: string; dados_originais: { descricao_banco?: string } | null }[]) {
      const k = chaveDescricaoBanco(t.dados_originais?.descricao_banco);
      if (k && t.categoria && !mapa.has(k)) mapa.set(k, t.categoria);
    }
  } catch (e) {
    console.error("Aprendizado de categorias indisponível:", e);
  }
  return mapa;
}

/** "PIX" e "PIX <banco>" são a mesma forma de pagamento (tudo é PIX). */
function mesmaFormaPgto(a: string, b: string): boolean {
  const pix = (x: string) => /^pix(\s|$)/i.test(x.trim());
  return a === b || (pix(a) && pix(b));
}

function rotuloMetodo(m: { nome: string; metodo_kind: string | null; banco: string | null }): string {
  if (!m.metodo_kind || m.metodo_kind === "Dinheiro") return m.nome;
  return m.banco ? `${m.metodo_kind} ${m.banco}` : m.metodo_kind;
}

/** Concilia, ANTES de avisar no Telegram, as transações novas do banco com
 *  lançamentos que o usuário já fez (à mão ou pelo bot): mesmo tipo e valor,
 *  data a até 2 dias e, quando os dois lados têm forma de pgto., a mesma. Um
 *  pra um (o mesmo lançamento nunca concilia 2 transações do banco). A linha
 *  do banco vira 'confirmada' ligada a ele — mesma conciliação que o app faz na
 *  revisão (js/pluggy.js:_marcarDuplicatasPluggy). Devolve os ids conciliados
 *  (não devem gerar aviso). Falhar aqui só significa avisar como antes. */
async function conciliarComExistentes(
  // deno-lint-ignore no-explicit-any
  cliente: any,
  userId: string,
  itens: { id: number; tipo: string; valor: number; data: string; metodo_sugerido: number | null }[],
): Promise<Set<number>> {
  const conciliados = new Set<number>();
  if (!itens.length) return conciliados;
  try {
    const dia = (iso: string) => Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
    const diffDias = (a: string, b: string) => Math.abs(dia(a) - dia(b)) / 86400000;
    const somaDias = (iso: string, d: number) => new Date(dia(iso) + d * 86400000).toISOString().slice(0, 10);
    const datas = itens.map((i) => String(i.data).slice(0, 10)).sort();

    const { data: existentes } = await cliente.from("transacoes")
      .select("id, tipo, valor, data, metodo, origem")
      .eq("user_id", userId)
      .gte("data", somaDias(datas[0], -2)).lte("data", somaDias(datas[datas.length - 1], 2));
    const candidatos = (existentes ?? []).filter((t: { origem: string | null }) => t.origem !== "pluggy");
    if (!candidatos.length) return conciliados;

    const { data: ligados } = await cliente.from("transacoes_importadas")
      .select("transacao_id").eq("user_id", userId)
      .in("transacao_id", candidatos.map((c: { id: number }) => c.id));
    const jaLigados = new Set((ligados ?? []).map((l: { transacao_id: number }) => l.transacao_id));

    const metodoIds = [...new Set(itens.map((i) => i.metodo_sugerido).filter((x): x is number => x != null))];
    const rotulos = new Map<number, string>();
    if (metodoIds.length) {
      const { data: ms } = await cliente.from("menu_itens").select("id, nome, metodo_kind, banco").in("id", metodoIds);
      for (const m of ms ?? []) rotulos.set(m.id, rotuloMetodo(m));
    }

    const usados = new Set<number>();
    const ordenados = [...itens].sort((a, b) => String(a.data).localeCompare(String(b.data)) || a.id - b.id);
    for (const item of ordenados) {
      const rot = item.metodo_sugerido != null ? rotulos.get(item.metodo_sugerido) ?? null : null;
      const cands = candidatos
        .filter((t: { id: number; tipo: string; valor: string | number; data: string; metodo: string | null }) =>
          !usados.has(t.id) && !jaLigados.has(t.id) && t.tipo === item.tipo &&
          Math.abs(Math.abs(Number(t.valor)) - Math.abs(Number(item.valor))) < 0.005 &&
          diffDias(t.data, item.data) <= 2 && (!rot || !t.metodo || mesmaFormaPgto(t.metodo, rot)))
        .sort((a: { data: string; metodo: string | null }, b: { data: string; metodo: string | null }) =>
          ((rot && b.metodo && mesmaFormaPgto(b.metodo, rot)) ? 1 : 0) - ((rot && a.metodo && mesmaFormaPgto(a.metodo, rot)) ? 1 : 0) ||
          diffDias(a.data, item.data) - diffDias(b.data, item.data));
      if (!cands.length) continue;
      const { error } = await cliente.from("transacoes_importadas")
        .update({ status: "confirmada", transacao_id: cands[0].id }).eq("id", item.id);
      if (error) { console.error("Conciliação:", error); continue; }
      usados.add(cands[0].id);
      conciliados.add(item.id);
    }
  } catch (e) {
    console.error("Conciliação automática indisponível:", e);
  }
  return conciliados;
}

async function pluggyGet(path: string, apiKey: string) {
  const resp = await fetch(`${PLUGGY_API_URL}${path}`, {
    headers: { "X-API-KEY": apiKey },
  });
  if (!resp.ok) {
    throw new Error(`Pluggy ${path} falhou (${resp.status}): ${await resp.text()}`);
  }
  return resp.json();
}

// Mesma taxonomia/dicionário de js pluggy-sync (docs.pluggy.ai/docs/transaction-categories).
// Duplicado aqui de propósito — as duas funções são deployadas de forma
// independente; ver nota na memória do projeto sobre extrair um módulo
// compartilhado se isso crescer mais.
const TRADUCAO_CATEGORIA_PLUGGY: Record<string, string> = {
  "income": "Receita", "loans and financing": "Empréstimos e financiamento",
  "investments": "Investimentos", "same person transfer": "Transferência entre contas próprias",
  "transfers": "Transferências", "legal obligations": "Obrigações legais",
  "services": "Serviços", "shopping": "Compras", "digital services": "Serviços digitais",
  "groceries": "Mercado", "food and drinks": "Alimentação", "travel": "Viagem",
  "donations": "Doações", "gambling": "Jogos de azar", "taxes": "Impostos",
  "bank fees": "Tarifas bancárias", "housing": "Casa", "healthcare": "Saúde",
  "transportation": "Transporte", "insurance": "Seguro", "leisure": "Lazer", "other": "Outro",
  "salary": "Salário", "retirement": "Aposentadoria",
  "entrepreneurial activities": "Atividade autônoma", "government aid": "Auxílio governamental",
  "non-recurring income": "Receita eventual",
  "late payment and overdraft costs": "Juros por atraso", "interests charged": "Juros cobrados",
  "loans": "Empréstimo", "financing": "Financiamento",
  "automatic investment": "Investimento automático", "fixed income": "Renda fixa",
  "mutual funds": "Fundos de investimento", "variable income": "Renda variável",
  "margin": "Margem", "proceeds interests and dividends": "Rendimentos e dividendos",
  "pension": "Previdência",
  "same person transfer - cash": "Transferência própria em dinheiro",
  "same person transfer - pix": "Transferência própria via PIX",
  "same person transfer - ted": "Transferência própria via TED",
  "transfer - bank slip (boleto)": "Pagamento de boleto", "transfer - cash": "Transferência em dinheiro",
  "transfer - check": "Transferência por cheque", "transfer - doc": "Transferência DOC",
  "transfer - foreign exchange": "Câmbio", "transfer - internal": "Transferência interna",
  "transfer - pix": "PIX", "transfer - ted": "TED",
  "credit card payment": "Pagamento de fatura do cartão", "third-party transfers": "Transferência a terceiros",
  "blocked balances": "Saldo bloqueado", "alimony": "Pensão alimentícia",
  "telecommunications": "Telecomunicações", "education": "Educação",
  "wellness and fitness": "Bem-estar e academia", "tickets": "Ingressos",
  "online shopping": "Compras online", "electronics": "Eletrônicos",
  "pet supplies and vet": "Pet shop e veterinário", "clothing": "Roupas",
  "kids and toys": "Infantil e brinquedos", "bookstore": "Livraria",
  "sports goods": "Artigos esportivos", "office supplies": "Material de escritório",
  "cashback": "Cashback",
  "gaming": "Jogos", "video streaming": "Streaming de vídeo", "music streaming": "Streaming de música",
  "eating out": "Restaurante", "food delivery": "Delivery de comida",
  "airport and airlines": "Aeroporto e companhias aéreas", "accommodation": "Hospedagem",
  "mileage programs": "Programa de milhas", "bus tickets": "Passagem de ônibus",
  "lottery": "Loteria", "online bet": "Aposta online",
  "income taxes": "Imposto de renda", "taxes on investments": "Imposto sobre investimentos",
  "tax on financial operations": "IOF",
  "account fees": "Tarifa de conta", "wire transfer fees and atm fees": "Tarifa de TED/saque",
  "credit card fees": "Tarifa de cartão de crédito",
  "rent": "Aluguel", "houseware": "Utilidades domésticas",
  "urban land and building tax": "IPTU", "utilities": "Contas de casa",
  "dentist": "Dentista", "pharmacy": "Farmácia", "optometry": "Oftalmologia",
  "hospital clinics and labs": "Hospital e laboratório",
  "taxi and ride-hailing": "Transporte por app", "public transportation": "Transporte público",
  "car rental": "Aluguel de carro", "bicycle": "Bicicleta", "automotive": "Automotivo",
  "life insurance": "Seguro de vida", "home insurance": "Seguro residencial",
  "health insurance": "Seguro saúde", "vehicle insurance": "Seguro veicular",
  "real estate financing": "Financiamento imobiliário", "vehicle financing": "Financiamento de veículo",
  "student loan": "Financiamento estudantil",
  "internet": "Internet", "mobile": "Celular", "tv": "TV",
  "online courses": "Cursos online", "university": "Faculdade", "school": "Escola",
  "kindergarten": "Creche",
  "gyms and fitness centers": "Academia", "sports practice": "Prática esportiva",
  "wellness": "Bem-estar",
  "stadiums and arenas": "Estádios e arenas", "landmarks and museums": "Pontos turísticos e museus",
  "cinema, theater and concerts": "Cinema, teatro e shows",
  "bank slip": "Boleto", "debt card": "Cartão de débito", "doc": "DOC",
  "water": "Água", "electricity": "Energia elétrica", "gas": "Gás",
  "gas stations": "Posto de gasolina", "parking": "Estacionamento",
  "tolls and in-vehicle payment": "Pedágio",
  "vehicle ownership taxes and fees": "IPVA e taxas", "vehicle maintenance": "Manutenção veicular",
  "traffic tickets": "Multas de trânsito",
};

function traduzirCategoriaPluggy(categoriaPluggy: string): string {
  return TRADUCAO_CATEGORIA_PLUGGY[categoriaPluggy.trim().toLowerCase()] ?? categoriaPluggy;
}

/** Ver nota equivalente em pluggy-sync sobre a ordem de prioridade:
 *  (1) categoria com nome exatamente igual à descrição do banco;
 *  (2) heurística por palavra-chave do estabelecimento;
 *  (3) categoria da Pluggy já traduzida. */
function sugerirCategoria(
  categoriaTraduzida: string | null,
  descricaoBanco: string | null | undefined,
  tipo: "entradas" | "saidas",
  categoriasApp: { nome: string; categoria_tipo: string | null; palavras_chave?: string[] | null }[],
): string | null {
  const candidatas = categoriasApp.filter((c) => c.categoria_tipo === tipo);

  const descNorm = (descricaoBanco || "").trim().toLowerCase();
  if (descNorm) {
    const exataDescricao = candidatas.find((c) => c.nome.toLowerCase() === descNorm);
    if (exataDescricao) return exataDescricao.nome;
  }

  const porPalavraChave = categoriaPorPalavraChave(descricaoBanco, candidatas);
  if (porPalavraChave) return porPalavraChave.nome;

  if (categoriaTraduzida) {
    const alvo = categoriaTraduzida.trim().toLowerCase();
    const exata = candidatas.find((c) => c.nome.toLowerCase() === alvo);
    if (exata) return exata.nome;
    const parcial = candidatas.find(
      (c) => alvo.includes(c.nome.toLowerCase()) || c.nome.toLowerCase().includes(alvo),
    );
    if (parcial) return parcial.nome;
  }

  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return json({ error: "Método não suportado" }, 405);
  }

  try {
    // Segredo próprio na query string — a Pluggy não manda JWT nosso, então
    // esta é a única barreira antes de gastar chamadas na API da Pluggy.
    const url = new URL(req.url);
    const secretRecebido = url.searchParams.get("wh");
    const secretEsperado = Deno.env.get("PLUGGY_WEBHOOK_SECRET");
    if (!secretEsperado || secretRecebido !== secretEsperado) {
      return json({ error: "Não autorizado" }, 401);
    }

    // O corpo é tratado como não confiável: só usamos o itemId como
    // gatilho, nunca valores como amount/description/category dele.
    let payload: { itemId?: string; event?: string } = {};
    try {
      payload = await req.json();
    } catch {
      // corpo vazio/inválido — ainda assim tenta seguir (alguns eventos
      // de teste do dashboard da Pluggy mandam corpo vazio).
    }
    const itemId = payload?.itemId;
    if (!itemId) {
      return json({ ok: true, ignorado: "payload sem itemId" });
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: contas, error: contasError } = await supabaseAdmin
      .from("pluggy_contas")
      .select("*")
      .eq("item_id", itemId)
      .in("status", ["ativo", "erro"]);
    if (contasError) {
      console.error(contasError);
      return json({ error: "Falha ao carregar contas" }, 500);
    }
    if (!contas || !contas.length) {
      // itemId de outro ambiente, conta desconectada, etc. — não é erro.
      return json({ ok: true, ignorado: "item não encontrado ou sem contas ativas" });
    }

    const userId = contas[0].user_id;

    // Só sincroniza conta ligada a uma forma de pagamento ATIVA (em "Selecione..." ou ligada a uma
    // forma desativada não roda): avisa no Telegram e pula.
    const metodoIds = [...new Set(contas.map((c: { metodo_id: number | null }) => c.metodo_id).filter(Boolean))];
    const { data: metodosAtivos } = metodoIds.length
      ? await supabaseAdmin.from("menu_itens").select("id").in("id", metodoIds).eq("status", "Ativo")
      : { data: [] as { id: number }[] };
    const idsAtivos = new Set((metodosAtivos ?? []).map((m: { id: number }) => m.id));
    const contasSemForma = contas.filter((c: { metodo_id: number | null }) => !c.metodo_id || !idsAtivos.has(c.metodo_id));
    for (const c of contasSemForma) {
      await avisarErroTelegram(supabaseAdmin, `pluggy-sem-forma-${c.id}`, `⚠️ A conta ${c.nome_conta ?? c.id} chegou do Open Finance mas está sem forma de pagamento ativa (Selecione...). Isso só se resolve no app: abra Configurações > Open Finance e ligue essa conta a uma forma de pagamento pra ela voltar a sincronizar.`);
    }
    const contasOk = contas.filter((c: { metodo_id: number | null }) => c.metodo_id && idsAtivos.has(c.metodo_id));
    if (!contasOk.length) return json({ ok: true, ignorado: "contas sem forma de pagamento ativa" });
    const { data: categoriasApp } = await supabaseAdmin
      .from("menu_itens")
      .select("nome, categoria_tipo, palavras_chave")
      .eq("tipo", "Categoria")
      .eq("status", "Ativo")
      .eq("user_id", userId);

    const apiKey = await getPluggyApiKey(supabaseAdmin, userId);
    const aprendidas = await carregarCategoriasAprendidas(supabaseAdmin, userId);
    let novasNoTotal = 0;

    for (const conta of contasOk) {
      // Janela retroativa: a Pluggy publica compras do cartão dias DEPOIS, com a data da compra. Começar em
      // ultimo_sync (que anda a cada sincronização) deixava essas compras de fora pra sempre — por isso sempre
      // olha os últimos DIAS_RETROATIVOS dias (o upsert ignora o que já existe).
      const desdeUltimoSync = conta.ultimo_sync
        ? String(conta.ultimo_sync).slice(0, 10)
        : new Date(Date.now() - DIAS_HISTORICO_PRIMEIRA_SYNC * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const retroativo = new Date(Date.now() - DIAS_RETROATIVOS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const dateFrom = desdeUltimoSync < retroativo ? desdeUltimoSync : retroativo;

      try {
        const linhas: Record<string, unknown>[] = [];
        const billPorTransacao = new Map<string, string>(); // pluggy_transaction_id -> billId (fatura em que o banco pôs a compra)
        const transfPropria = new Set<string>(); // pluggy_transaction_id de transferências entre contas próprias: sem aviso
        let path: string | null =
          `/v2/transactions?accountId=${conta.account_id}&dateFrom=${dateFrom}`;
        while (path) {
          const resp = await pluggyGet(path, apiKey);
          for (const t of resp.results ?? []) {
            // Ver nota equivalente em pluggy-sync: CREDIT = entrada, DEBIT =
            // saída pra conta e cartão igual — a inversão pro cartão que
            // existia aqui antes só valia pro conector sandbox de teste.
            const tipo: "entradas" | "saidas" = t.type === "CREDIT" ? "entradas" : "saidas";
            const categoriaTraduzida = t.category ? traduzirCategoriaPluggy(t.category) : null;
            // "Rendimentos e dividendos" (juros de conta remunerada etc.) nunca
            // entra na fila nem manda aviso — são muitos e minúsculos, sem
            // toggle aqui (diferente do "Sincronizar agora" do app): sempre
            // ignorado no aviso em tempo real do bot.
            if (categoriaTraduzida === "Rendimentos e dividendos") continue;
            const descricaoBanco = t.description || t.descriptionRaw || "";
            if (t.creditCardMetadata?.billId) billPorTransacao.set(t.id, String(t.creditCardMetadata.billId));
            if (ehTransferenciaPropria(t)) transfPropria.add(String(t.id));
            linhas.push({
              pluggy_transaction_id: t.id,
              conta_id: conta.id,
              data: String(t.date ?? "").slice(0, 10),
              valor: Math.abs(Number(t.amount) || 0),
              tipo,
              descricao_banco: descricaoBanco,
              categoria_pluggy: categoriaTraduzida,
              categoria_sugerida: (() => {
                const aprendida = aprendidas.get(chaveDescricaoBanco(descricaoBanco));
                const existe = aprendida && (categoriasApp ?? []).some((c: { nome: string; categoria_tipo: string | null }) => c.nome === aprendida && c.categoria_tipo === tipo);
                return existe ? aprendida : sugerirCategoria(categoriaTraduzida, descricaoBanco, tipo, categoriasApp ?? []);
              })(),
              metodo_sugerido: conta.metodo_id ?? null,
              parcela_num: Number(t.creditCardMetadata?.totalInstallments) > 1 && Number(t.creditCardMetadata?.installmentNumber) >= 1
                ? Number(t.creditCardMetadata.installmentNumber) : null,
              parcelas_total: Number(t.creditCardMetadata?.totalInstallments) > 1 && Number(t.creditCardMetadata?.installmentNumber) >= 1
                ? Number(t.creditCardMetadata.totalInstallments) : null,
              status: ehMovimentoInterno(t.operationType) ? "ignorada" : "pendente",
              user_id: conta.user_id,
            });
          }
          path = resp.next ? `/v2/transactions?${String(resp.next).replace(/^\?/, "")}` : null;
        }

        if (linhas.length) {
          const { data: inseridas, error: upsertError } = await supabaseAdmin
            .from("transacoes_importadas")
            .upsert(linhas, { onConflict: "user_id,pluggy_transaction_id", ignoreDuplicates: true })
            .select("id, pluggy_transaction_id, tipo, valor, data, descricao_banco, categoria_sugerida, metodo_sugerido, parcela_num, parcelas_total, status");
          if (upsertError) throw upsertError;
          const pendentes = (inseridas ?? []).filter((i) => i.status === "pendente");
          // Já existe lançamento igual (manual/bot)? Concilia e não avisa.
          const conciliados = await conciliarComExistentes(supabaseAdmin, conta.user_id, pendentes);
          // Transferência entre contas próprias / PIX de você para você: fica na fila do app, mas sem aviso no Telegram
          const paraAvisar = pendentes.filter((i) => !conciliados.has(i.id) && !transfPropria.has(String(i.pluggy_transaction_id)));
          novasNoTotal += paraAvisar.length;
          // conta que já sincronizou antes: compra publicada com atraso (data antiga) também avisa; 1ª sync: só o recente
          await notificarTelegramNovas(supabaseAdmin, conta.user_id, paraAvisar);
        }

        if (conta.tipo_conta === "CREDIT") {
          const faturasBanco = await guardarFaturasBanco(supabaseAdmin, conta.user_id, conta.id, conta.account_id, apiKey);
          // Fatura de cada compra (billId -> mês da fatura). O upsert acima ignora o que já existe, e o banco costuma
          // só ligar a compra à fatura depois que ela fecha: por isso atualiza também as importações antigas.
          const compPorBill = new Map(faturasBanco.map((f) => [f.bill_id, compDaFatura(f)] as const));
          const porComp = new Map<string, string[]>();
          for (const [ptid, bill] of billPorTransacao) {
            const comp = compPorBill.get(bill);
            if (comp) porComp.set(comp, [...(porComp.get(comp) ?? []), ptid]);
          }
          for (const [comp, ids] of porComp) {
            await supabaseAdmin.from("transacoes_importadas").update({ competencia_fatura: comp })
              .eq("user_id", conta.user_id).eq("conta_id", conta.id).in("pluggy_transaction_id", ids);
          }
          // Fechamento confirmado pelo banco: marca a caixinha "Fatura fechada", corrige o mês do que estiver na
          // fatura errada e avisa no bot (ver _shared/fatura-pluggy.ts)
          const hojeBR = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
          await aplicarFaturaPluggy(supabaseAdmin, Deno.env.get("TELEGRAM_BOT_TOKEN"), conta, faturasBanco, hojeBR);
        }

        let saldoAtual: number | null = null;
        try {
          const acc = await pluggyGet(`/accounts/${conta.account_id}`, apiKey);
          if (typeof acc?.balance === "number") saldoAtual = acc.balance;
        } catch (e) {
          console.error(`Saldo indisponível (conta ${conta.id}):`, e);
        }
        await supabaseAdmin
          .from("pluggy_contas")
          .update({ ultimo_sync: new Date().toISOString(), status: "ativo", ...(saldoAtual !== null ? { saldo: saldoAtual } : {}) })
          .eq("id", conta.id);
      } catch (e) {
        console.error(`Erro sincronizando conta ${conta.id} via webhook:`, e);
        await avisarErroTelegram(supabaseAdmin, `pluggy-conta-${conta.id}`, `⚠️ Falha ao sincronizar a conta ${conta.nome_conta ?? conta.id} pelo Open Finance: ${String(e instanceof Error ? e.message : e).slice(0, 250)}`);
        await supabaseAdmin.from("pluggy_contas").update({ status: "erro" }).eq("id", conta.id);
      }
    }

    return json({ ok: true, novas: novasNoTotal, contasProcessadas: contasOk.length });
  } catch (e) {
    console.error(e);
    try {
      const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      await avisarErroTelegram(admin, "pluggy-webhook", `⚠️ Erro no webhook da Pluggy: ${String(e instanceof Error ? e.message : e).slice(0, 250)}`);
    } catch (_) { /* melhor esforço */ }
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
