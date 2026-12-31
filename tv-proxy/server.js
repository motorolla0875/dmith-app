// Pasador de canales para "Mi Tele" (app personal de Diego).
// Hace que los canales que vienen por http, con permisos raros o sin CORS se puedan ver
// en el celular y en el Chromecast. Solo pasa canales de canales.json (no es un proxy abierto).
// Corre con pm2 ("tvproxy") en el puerto 8870. nginx le pasa /api/tv/...
const http = require("http"), https = require("https"), fs = require("fs"), crypto = require("crypto"), path = require("path");
const PORT = +process.env.PORT || 8870;
const SECRET = crypto.randomBytes(16).toString("hex"); // cambia en cada reinicio
let CH = {};
function cargar() {
  try { for (const c of JSON.parse(fs.readFileSync(path.join(__dirname, "canales.json"), "utf8"))) CH[c.id] = c; }
  catch (e) { console.log("canales.json", e.message); }
}
cargar(); fs.watchFile(path.join(__dirname, "canales.json"), cargar);

const firma = u => crypto.createHmac("sha256", SECRET).update(u).digest("base64url").slice(0, 16);
const b64 = s => Buffer.from(s).toString("base64url");
const unb64 = s => Buffer.from(s, "base64url").toString();

function traer(url, src, cb, n = 0) {
  let u; try { u = new URL(url); } catch (e) { return cb(e); }
  const mod = u.protocol === "https:" ? https : http;
  const h = { "User-Agent": src.a || "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36", "Accept": "*/*" };
  if (src.r) { h.Referer = src.r; h.Origin = src.r.replace(/\/$/, "").replace(/^(https?:\/\/[^/]+).*/, "$1"); }
  const req = mod.get(u, { headers: h, timeout: 15000, rejectUnauthorized: false }, r => {
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && n < 5) {
      r.resume(); return traer(new URL(r.headers.location, u).href, src, cb, n + 1);
    }
    cb(null, r, u.href);
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", cb);
}

function reescribir(txt, base, c, i) {
  const link = abs => `/api/tv/s?c=${encodeURIComponent(c)}&i=${i}&u=${b64(abs)}&h=${firma(abs)}`;
  return txt.split(/\r?\n/).map(l => {
    const t = l.trim();
    if (!t) return l;
    if (t[0] === "#") return l.replace(/URI="([^"]+)"/g, (m, x) => `URI="${link(new URL(x, base).href)}"`);
    return link(new URL(t, base).href);
  }).join("\n");
}

function pasar(res, url, c, i) {
  const src = (CH[c] && CH[c].u[i]) || {};
  traer(url, src, (e, r, final) => {
    if (e) { res.writeHead(502, cors()); return res.end("error " + e.message); }
    const ct = r.headers["content-type"] || "";
    const esLista = /mpegurl|m3u/i.test(ct) || /\.m3u8?(\?|$)/i.test(final) || (/text\/plain/i.test(ct));
    if (r.statusCode >= 400) { r.resume(); res.writeHead(r.statusCode, cors()); return res.end(); }
    if (esLista) {
      let buf = []; let len = 0;
      r.on("data", d => { len += d.length; if (len < 3e6) buf.push(d); });
      r.on("end", () => {
        const txt = Buffer.concat(buf).toString();
        if (!txt.startsWith("#EXTM3U")) { res.writeHead(200, { ...cors(), "Content-Type": ct || "application/octet-stream" }); return res.end(Buffer.concat(buf)); }
        res.writeHead(200, { ...cors(), "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-cache" });
        res.end(reescribir(txt, final, c, i));
      });
    } else {
      const h = { ...cors(), "Content-Type": ct || "video/mp2t" };
      if (r.headers["content-length"]) h["Content-Length"] = r.headers["content-length"];
      res.writeHead(200, h); r.pipe(res);
    }
  });
}

const cors = () => ({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" });

http.createServer((req, res) => {
  const q = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") { res.writeHead(204, cors()); return res.end(); }
  if (q.pathname.endsWith("/salud")) { res.writeHead(200, { ...cors(), "Content-Type": "application/json" }); return res.end(JSON.stringify({ ok: true, canales: Object.keys(CH).length })); }
  const c = q.searchParams.get("c") || q.searchParams.get("id"), i = +q.searchParams.get("i") || 0;
  if (!CH[c] || !CH[c].u[i]) { res.writeHead(404, cors()); return res.end("canal desconocido"); }
  if (q.pathname.endsWith("/c")) return pasar(res, CH[c].u[i].u, c, i);
  if (q.pathname.endsWith("/s")) {
    let u; try { u = unb64(q.searchParams.get("u") || ""); } catch (e) {}
    if (!u || firma(u) !== q.searchParams.get("h")) { res.writeHead(403, cors()); return res.end(); }
    return pasar(res, u, c, i);
  }
  res.writeHead(404, cors()); res.end();
}).listen(PORT, "127.0.0.1", () => console.log("tvproxy en", PORT));
