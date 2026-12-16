// Edge Function: recorrencias
//
// Botão "Gerar recorrências" do app (usuário logado), com { mes: "YYYY-MM" }: cria em `transacoes` as ocorrências do mês
// que ainda não existem (ver _shared/ocorrencias.ts) e devolve quantas o mês tem e quais foram criadas.
// Sem `mes` (versões antigas do app, que chamavam ao abrir): só a manutenção — nada é lançado sozinho.

import { createClient } from "npm:@supabase/supabase-js@2";
import { gerarOcorrenciasDoMes, manutencaoOcorrencias } from "../_shared/ocorrencias.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não suportado" }, 405);
  try {
    const cliente = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } },
    );
    const { data: { user }, error: authError } = await cliente.auth.getUser();
    if (authError || !user) return json({ error: "Não autenticado" }, 401);
    const hoje = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10); // data em Brasília
    const corpo = await req.json().catch(() => ({})) as { mes?: string };
    if (!corpo.mes || !/^\d{4}-\d{2}$/.test(corpo.mes)) {
      await manutencaoOcorrencias(cliente, hoje, user.id);
      return json({ ok: true, criadas: 0 });
    }
    const r = await gerarOcorrenciasDoMes(cliente, user.id, corpo.mes, hoje);
    return json({ ok: true, mes: r.mes, esperadas: r.esperadas, criadas: r.criadas.length, lista: r.criadas });
  } catch (e) {
    console.error(e);
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
