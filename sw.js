// Service worker do app (copiado para dist/sw.js pelo build, com a lista de arquivos e a versão preenchidas).
// Objetivo: o app abre na hora nas visitas seguintes (JS/CSS vêm do aparelho) e abre até sem internet (os DADOS é que precisam de rede).
//  - Páginas (index.html, mini app): REDE PRIMEIRO (sempre pega a versão nova quando há internet; com rede lenta, em 3 s abre a guardada).
//  - app.<hash>.js/css, mod.<hash>.js e vendor.<hash>.js (supabase-js, Pluggy): nome com hash = nunca muda → CACHE PRIMEIRO.
//    As telas baixadas sob demanda (mod.*) também são guardadas ao instalar, e os caches das 2 versões anteriores ficam: quem está com o
//    app aberto durante uma publicação continua abrindo todas as telas da versão dele (no servidor, os arquivos antigos já não existem).
//  - Imagens e CSS soltos: usa o guardado e atualiza em segundo plano.
//  - Todo o resto (API do Supabase, Telegram, etc.) passa direto, sem cache.
const VERSAO = "351cdd2f47";
const CACHE = "ctrlfin-" + VERSAO;
const PRECACHE = ["vendor.supabase.4ec3b7e87b.js","app.f04c3a9628.js","app.465d3d106f.css","img/icon-192.png","img/favicon.svg","img/logo-header.svg"];
const SOB_DEMANDA = ["mod.docs.e4bf35b17b.js","mod.anual.4703ac421b.js","mod.dados.81c5ea303a.js","mod.pluggy-credenciais.2fb3326aea.js","mod.pluggy-revisao.8d878dd6b0.js","mod.emails-contas.b74ccc0ae5.js","mod.push.cc20f55b61.js","mod.categorias.78b7edd43a.js","mod.limites.a2778c490e.js","mod.anual.2ff3d4abf1.css","mod.docs.4f7bdf6155.css","vendor.pluggy.6c3079c79b.js"];
const VERSOES_ANTERIORES = 2;
const INDEX = new URL("./index.html", self.location).href;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const guardar = (u) => c.add(new Request(u, { cache: "reload" }));
    await Promise.all([...PRECACHE.map(guardar), guardar(INDEX), ...SOB_DEMANDA.map((u) => guardar(u).catch(() => {}))]); // sem uma tela sob demanda, instala assim mesmo
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const antigos = (await caches.keys()).filter((k) => k.startsWith("ctrlfin-") && k !== CACHE); // do mais antigo para o mais novo
    for (const k of antigos.slice(0, -VERSOES_ANTERIORES)) await caches.delete(k);
    await self.clients.claim();
  })());
});

// A página pergunta a versão para saber se há uma mais nova que a dela (js/versao.js)
self.addEventListener("message", (e) => { if (e.data === "versao" && e.ports[0]) e.ports[0].postMessage(VERSAO); });

const guardavel = (res) => res && (res.ok || res.type === "opaque");

async function cachePrimeiro(req) {
  const c = await caches.open(CACHE);
  const guardado = await c.match(req);
  if (guardado) return guardado;
  for (const k of await caches.keys()) { // página aberta numa versão anterior
    const antigo = k.startsWith("ctrlfin-") && k !== CACHE && await (await caches.open(k)).match(req);
    if (antigo) return antigo;
  }
  const res = await fetch(req);
  if (guardavel(res)) c.put(req, res.clone());
  return res;
}

async function atualizaEmSegundoPlano(req) {
  const c = await caches.open(CACHE);
  const guardado = await c.match(req);
  const rede = fetch(req).then((res) => { if (guardavel(res)) c.put(req, res.clone()); return res; });
  if (guardado) { rede.catch(() => {}); return guardado; }
  return rede;
}

async function paginaRedePrimeiro(req) {
  const c = await caches.open(CACHE);
  const url = new URL(req.url);
  const ehIndex = req.mode === "navigate" && (url.pathname.endsWith("/") || url.pathname.endsWith("/index.html"));
  const chave = ehIndex ? INDEX : req; // qualquer endereço do app (com ?code= do login, por exemplo) usa o mesmo index guardado
  const rede = fetch(req, { cache: "no-cache" }).then((res) => { if (res.ok) c.put(chave, res.clone()); return res; });
  const demora = new Promise((resolve) => setTimeout(resolve, 3000, null));
  try {
    const res = await Promise.race([rede, demora]);
    if (res) return res;
    return (await c.match(chave)) || rede; // rede lenta: abre a versão guardada (a nova fica guardada para a próxima)
  } catch (_) {
    return (await c.match(chave)) || Response.error(); // sem internet
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === "navigate" || url.pathname.endsWith(".html")) return e.respondWith(paginaRedePrimeiro(req));
    if (/\/(app|mod|vendor)\.[^/]+\.(js|css)$/.test(url.pathname)) return e.respondWith(cachePrimeiro(req));
    return e.respondWith(atualizaEmSegundoPlano(req));
  }
});

// Notificação no aparelho (Web Push, para quem não usa o Telegram): o servidor manda {titulo, corpo, url, tag}
// (supabase/functions/_shared/webpush.ts); tocar nela abre o app (ou traz para frente a aba já aberta).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { corpo: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.titulo || "Controle Financeiro", {
    body: d.corpo || "", tag: d.tag || undefined, renotify: !!d.tag,
    icon: "img/icon-192.png", badge: "img/icon-192.png", data: { url: d.url || "./" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.url) || "./", self.location).href;
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const aba = abertas.find((c) => c.url.startsWith(new URL("./", self.location).href));
    if (aba) { await aba.focus(); return; }
    await self.clients.openWindow(alvo);
  })());
});
