// Servidor del Corán para Adhani. Corre con pm2 ("quran") en el puerto 8850.
// nginx le pasa /api/quran/...  Las claves de Quran Foundation viven FUERA de la web: /root/quran-datos/.env
//   QF_CLIENT_ID=...
//   QF_CLIENT_SECRET=...
//   QF_ENV=prelive        (o production cuando Quran Foundation apruebe el acceso)
// Condiciones de Quran Foundation: el texto no se modifica, no se revende, los audios NO se vuelven a alojar
// (la app los reproduce desde sus enlaces) y nada se guarda más de 1 semana.
const http = require("http"), https = require("https"), fs = require("fs"), path = require("path");
const DIR = process.env.QURAN_DIR || "/root/quran-datos";
const PORT = +process.env.PORT || 8850;
const SCOPES = "content.quran.read content.translations.read content.audio.read content.metadata.read";
const MAX_AGE = 6 * 24 * 3600 * 1000; // menos de 1 semana

function env() {
  const o = {};
  try {
    for (const l of fs.readFileSync(path.join(DIR, ".env"), "utf8").split("\n")) {
      const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch (e) {}
  return o;
}
const hosts = e => e.QF_ENV === "production"
  ? { auth: "oauth2.quran.foundation", api: "apis.quran.foundation" }
  : { auth: "prelive-oauth2.quran.foundation", api: "apis-prelive.quran.foundation" };

function req(opts, body) {
  return new Promise((ok, no) => {
    const r = https.request(opts, res => {
      let d = ""; res.on("data", c => d += c);
      res.on("end", () => { if (res.statusCode >= 400) return no(new Error(res.statusCode + " " + d.slice(0, 200))); try { ok(JSON.parse(d)); } catch (e) { no(e); } });
    });
    r.on("error", no); r.setTimeout(15000, () => r.destroy(new Error("timeout")));
    if (body) r.write(body); r.end();
  });
}

let tok = null;
async function token() {
  if (tok && tok.exp > Date.now()) return tok.v;
  const e = env(), h = hosts(e);
  if (!e.QF_CLIENT_ID || !e.QF_CLIENT_SECRET) throw new Error("faltan las claves en " + DIR + "/.env");
  const body = "grant_type=client_credentials&scope=" + encodeURIComponent(SCOPES);
  const j = await req({ host: h.auth, path: "/oauth2/token", method: "POST", headers: {
    Authorization: "Basic " + Buffer.from(e.QF_CLIENT_ID + ":" + e.QF_CLIENT_SECRET).toString("base64"),
    "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } }, body);
  tok = { v: j.access_token, exp: Date.now() + ((j.expires_in || 3600) - 120) * 1000 };
  return tok.v;
}
async function api(p) {
  const e = env(), h = hosts(e), t = await token();
  return req({ host: h.api, path: "/content/api/v4" + p, method: "GET", headers: { "x-auth-token": t, "x-client-id": e.QF_CLIENT_ID, Accept: "application/json" } });
}

const cache = new Map();
async function cached(key, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < MAX_AGE) return c.v;
  const v = await fn(); cache.set(key, { at: Date.now(), v }); return v;
}
setInterval(() => { for (const [k, c] of cache) if (Date.now() - c.at > MAX_AGE) cache.delete(k); }, 3600 * 1000);

const clean = s => String(s || "").replace(/<sup[^>]*>.*?<\/sup>/g, "").replace(/<[^>]+>/g, "").trim();

const routes = [
  [/^\/api\/quran\/translations$/, async (m, q) => cached("tr:" + (q.get("lang") || ""), async () => {
    const j = await api("/resources/translations" + (q.get("lang") ? "?language=" + encodeURIComponent(q.get("lang")) : ""));
    return (j.translations || []).map(x => ({ id: x.id, name: x.translated_name ? x.translated_name.name : x.name, author: x.author_name, lang: x.language_name }));
  })],
  [/^\/api\/quran\/tr\/(\d+)\/(\d+)$/, async m => cached("v:" + m[1] + ":" + m[2], async () => {
    const out = []; let page = 1;
    for (;;) {
      const j = await api(`/verses/by_chapter/${m[2]}?translations=${m[1]}&per_page=50&page=${page}&fields=verse_key`);
      for (const v of j.verses || []) out.push({ k: v.verse_key, t: clean(v.translations && v.translations[0] && v.translations[0].text) });
      if (!j.pagination || !j.pagination.next_page) break; page = j.pagination.next_page;
    }
    return out;
  })],
  [/^\/api\/quran\/reciters$/, async () => cached("rec", async () => {
    const j = await api("/resources/chapter_reciters?language=en");
    return (j.reciters || []).map(x => ({ id: x.id, name: x.translated_name ? x.translated_name.name : x.name, style: x.style ? x.style.name : "" }));
  })],
  [/^\/api\/quran\/audio\/(\d+)\/(\d+)$/, async m => cached("a2:" + m[1] + ":" + m[2], async () => {
    const j = await api(`/chapter_recitations/${m[1]}/${m[2]}?segments=true`);
    const f = j.audio_file || {};
    // tiempos de cada versículo en milisegundos: [número, desde, hasta] (para resaltar el que se recita)
    const ts = (f.timestamps || []).map(x => [+String(x.verse_key || "").split(":")[1], x.timestamp_from, x.timestamp_to]).filter(x => x[0] && x[2] > x[1]);
    return { url: f.audio_url, ts };
  })]
];

// límite simple: 120 pedidos por minuto por IP
const hits = new Map();
setInterval(() => hits.clear(), 60000);

http.createServer(async (rq, rs) => {
  const send = (code, obj) => {
    rs.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": code === 200 ? "public, max-age=86400" : "no-store" });
    rs.end(JSON.stringify(obj));
  };
  if (rq.method === "OPTIONS") { rs.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET" }); return rs.end(); }
  const ip = rq.headers["x-real-ip"] || rq.headers["x-forwarded-for"] || rq.socket.remoteAddress;
  hits.set(ip, (hits.get(ip) || 0) + 1);
  if (hits.get(ip) > 120) return send(429, { error: "demasiados pedidos" });
  const u = new URL(rq.url, "http://x");
  for (const [re, fn] of routes) {
    const m = u.pathname.match(re);
    if (m) {
      try { return send(200, await fn(m, u.searchParams)); }
      catch (e) { console.error(u.pathname, e.message); return send(502, { error: "no disponible" }); }
    }
  }
  if (u.pathname === "/api/quran/ok") return send(200, { ok: true, env: env().QF_ENV || "prelive", claves: !!env().QF_CLIENT_ID });
  send(404, { error: "no existe" });
}).listen(PORT, "127.0.0.1", () => console.log("quran escuchando en", PORT));
