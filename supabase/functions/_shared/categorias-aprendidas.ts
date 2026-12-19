// Categoria aprendida com o que você já lançou: lançamento do banco (Pluggy) com a mesma descrição de um lançamento
// anterior (de qualquer origem: banco, SMS, bot, app) vem com a categoria que você deu a ele — inclusive quando você
// corrigiu "Outros" para outra. Usado no aviso em tempo real (pluggy-webhook) e no "Sincronizar agora" (pluggy-sync).

/** Chave de uma descrição para reconhecer o mesmo estabelecimento ("GUANABARA 0123" == "guanabara 4567",
 *  "MP*SEVERYNA" == "Mp*severyna"): minúsculas, sem acento, sem números/pontuação. Vazia se muito curta. */
export function chaveDescricaoBanco(d: string | null | undefined): string {
  const k = String(d ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  return k.length >= 4 ? k : "";
}

export interface LinhaAprendizado {
  tipo: string | null;
  categoria: string | null;
  descricao: string | null;
  dados_originais: { descricao_banco?: string | null } | null;
}

/** "tipo|chave" -> categoria. `linhas` do mais novo para o mais antigo: o mais recente vale. Cada lançamento ensina pela
 *  descrição do banco (quando veio da Pluggy) e pela descrição gravada (a que você vê/edita). */
export function mapaCategoriasAprendidas(linhas: LinhaAprendizado[]): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const t of linhas) {
    if (!t.categoria || !t.tipo) continue;
    for (const d of [t.dados_originais?.descricao_banco, t.descricao]) {
      const k = chaveDescricaoBanco(d);
      if (k && !mapa.has(`${t.tipo}|${k}`)) mapa.set(`${t.tipo}|${k}`, t.categoria);
    }
  }
  return mapa;
}

/** Categoria aprendida para essa descrição e tipo, se ela ainda existe entre as categorias ativas do tipo. */
export function categoriaAprendida(
  mapa: Map<string, string>, descricao: string | null | undefined, tipo: "entradas" | "saidas",
  categoriasApp: { nome: string; categoria_tipo: string | null }[],
): string | null {
  const k = chaveDescricaoBanco(descricao);
  const cat = k ? mapa.get(`${tipo}|${k}`) : undefined;
  return cat && categoriasApp.some((c) => c.nome === cat && c.categoria_tipo === tipo) ? cat : null;
}

/** Carrega os últimos lançamentos (qualquer origem, fora "a confirmar") e monta o mapa. Falhou: mapa vazio. */
export async function carregarCategoriasAprendidas(
  // deno-lint-ignore no-explicit-any
  cliente: any, userId: string,
): Promise<Map<string, string>> {
  try {
    const { data } = await cliente.from("transacoes").select("tipo, categoria, descricao, dados_originais")
      .eq("user_id", userId).eq("a_confirmar", false)
      .order("data", { ascending: false }).order("id", { ascending: false }).limit(3000);
    return mapaCategoriasAprendidas((data ?? []) as LinhaAprendizado[]);
  } catch (e) {
    console.error("Aprendizado de categorias indisponível:", e);
    return new Map();
  }
}
