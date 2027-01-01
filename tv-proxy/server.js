// Pasador de canales para "Mi Tele" (app personal de Diego).
// - Hace andar en el celular y en el Chromecast los canales que vienen por http, con permisos raros o sin CORS.
// - Prueba todas las señales de cada canal cada 30 minutos y anota cuáles andan, qué tan rápido y con qué video.
// - Si una señal tiene un video que el iPhone/Chromecast no muestra (pantalla negra), la convierte con ffmpeg.
// - Señales de YouTube: saca el link en vivo con yt-dlp.
// Solo pasa canales de canales.json (no es un proxy abierto).
// Corre con pm2 ("tvproxy") en el puerto 8880. nginx le pasa /api/tv/...
const http = require("http"), https = require("https"), fs = require("fs"), crypto = require("crypto"), path = require("path");
const { spawn, execFile } = require("child_process");
const PORT = +process.env.PORT || 8880;
const SECRET = process.env.TV_SECRET || crypto.createHash("sha256").update(__dirname + "mitele").digest("hex");
const TMP = "/tmp/mitele";
const ESTADO_F = path.join(__dirname, "..", "..", "mitele-estado.json"); // /var/www/mitele-estado.json (fuera del repo)
fs.mkdirSync(TMP, { recursive: true });

let CH = {};
let ESTADO = {}; // id -> [[ok(1/0), ms, codec, ancho, fecha], ...] (una por señal)
function cargar() {
  try {
    const n = {}; for (const c of JSON.parse(fs.readFileSync(path.join(__dirname, "canales.json"), "utf8"))) n[c.id] = c;
    // si cambió la lista, mantener lo que ya se sabe de cada señal por su link (no por su número)
    const porLink = {};
    for (const [id, c] of Object.entries(CH)) (c.u || []).forEach((s, i) => { if (ESTADO[id] && ESTADO[id][i]) porLink[s.u] = ESTADO[id][i]; });
    if (Object.keys(CH).length) { const nuevo = {}; for (const [id, c] of Object.entries(n)) nuevo[id] = (c.u || []).map(s => porLink[s.u] || null); ESTADO = nuevo; }
    CH = n;
  } catch (e) { console.log("canales.json", e.message); }
}
cargar();
try { ESTADO = JSON.parse(fs.readFileSync(ESTADO_F, "utf8")); } catch (e) {}
fs.watchFile(path.join(__dirname, "canales.json"), () => { cargar(); guardarEstado(); });
const guardarEstado = () => fs.writeFile(ESTADO_F, JSON.stringify(ESTADO), () => {});

// que un canal raro nunca tire abajo el servidor
process.on("uncaughtException", e => console.log("error", e && e.message));
process.on("unhandledRejection", e => console.log("rechazo", e && e.message));

const firma = u => crypto.createHmac("sha256", SECRET).update(u).digest("base64url").slice(0, 16);
const b64 = s => Buffer.from(s).toString("base64url");
const unb64 = s => Buffer.from(s, "base64url").toString();
const cors = () => ({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" });
const UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

function traer(url, src, cb, n = 0) {
  let u; try { u = new URL(url); } catch (e) { return cb(e); }
  const mod = u.protocol === "https:" ? https : http;
  const h = { "User-Agent": src.a || UA, "Accept": "*/*" };
  if (src.r) { h.Referer = src.r; h.Origin = src.r.replace(/^(https?:\/\/[^/]+).*/, "$1"); }
  const req = mod.get(u, { headers: h, timeout: 12000, rejectUnauthorized: false }, r => {
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && n < 5) {
      r.resume(); return traer(new URL(r.headers.location, u).href, src, cb, n + 1);
    }
    cb(null, r, u.href);
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", cb);
  return req;
}
// Trae un texto/bytes con límite de tamaño
function traerTodo(url, src, max = 3e6) {
  return new Promise((ok, mal) => {
    traer(url, src, (e, r, final) => {
      if (e) return mal(e);
      if (r.statusCode >= 400) { r.resume(); return mal(new Error("http " + r.statusCode)); }
      const buf = []; let len = 0;
      r.on("data", d => { buf.push(d); len += d.length; if (len >= max) { r.destroy(); ok({ buf: Buffer.concat(buf), final, ct: r.headers["content-type"] || "" }); } });
      r.on("end", () => ok({ buf: Buffer.concat(buf), final, ct: r.headers["content-type"] || "" }));
      r.on("error", mal);
    });
  });
}

// ---------- YouTube ----------
const ytCache = {};
function linkYoutube(url) {
  const c = ytCache[url];
  if (c && Date.now() - c.t < 20 * 60e3) return Promise.resolve(c.u);
  return new Promise((ok, mal) => {
    execFile("yt-dlp", ["-g", "--no-warnings", "-f", "best[protocol*=m3u8]/best", url], { timeout: 40000 }, (e, out) => {
      const u = (out || "").trim().split("\n")[0];
      if (e || !u.startsWith("http")) return mal(e || new Error("sin link"));
      ytCache[url] = { u, t: Date.now() }; ok(u);
    });
  });
}
// Señales oficiales que devuelven el link del video en vez del video (ej. telefe.com/Api/...)
async function linkOficial(s) {
  try {
    const { buf, final } = await traerTodo(s.u, { ...s, r: s.r || "https://mitelefe.com/" }, 2e5);
    const txt = buf.toString();
    if (txt.startsWith("#EXTM3U")) return final;
    const m = txt.replace(/\\\//g, "/").match(/https?:\/\/[^"'\s<>]+?\.m3u8[^"'\s<>]*/);
    return m ? m[0] : s.u;
  } catch (e) { return s.u; }
}
const origen = s => s.t === "yt" ? linkYoutube(s.u) : /\/Api\/|GetSourceUrl/i.test(s.u) ? linkOficial(s) : Promise.resolve(s.u);

// ---------- pasar listas y pedacitos ----------
function reescribir(txt, base, c, i) {
  const link = abs => `/api/tv/s?c=${encodeURIComponent(c)}&i=${i}&u=${b64(abs)}&h=${firma(abs)}`;
  return txt.split(/\r?\n/).map(l => {
    const t = l.trim();
    if (!t) return l;
    try {
      if (t[0] === "#") return l.replace(/URI="([^"]+)"/g, (m, x) => `URI="${link(new URL(x, base).href)}"`);
      return link(new URL(t, base).href);
    } catch (e) { return l; }
  }).join("\n");
}
function pasar(res, url, c, i) {
  const src = CH[c].u[i];
  traer(url, src, (e, r, final) => {
    if (e) { res.writeHead(502, cors()); return res.end("error " + e.message); }
    if (r.statusCode >= 400) { r.resume(); res.writeHead(r.statusCode, cors()); return res.end(); }
    const ct = r.headers["content-type"] || "";
    const quizasLista = /mpegurl|m3u|text\/|json/i.test(ct) || /\.m3u8?(\?|$)/i.test(final) || !/video|octet|mp2t|audio|image/i.test(ct);
    if (quizasLista) {
      const buf = []; let len = 0;
      r.on("data", d => { len += d.length; if (len < 4e6) buf.push(d); });
      r.on("end", () => {
        const b = Buffer.concat(buf), txt = b.slice(0, 7).toString();
        if (txt !== "#EXTM3U") { res.writeHead(200, { ...cors(), "Content-Type": ct || "video/mp2t" }); return res.end(b); }
        res.writeHead(200, { ...cors(), "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-cache" });
        res.end(reescribir(b.toString(), final, c, i));
      });
    } else {
      const h = { ...cors(), "Content-Type": ct || "video/mp2t" };
      if (r.headers["content-length"]) h["Content-Length"] = r.headers["content-length"];
      res.writeHead(200, h); r.pipe(res);
      res.on("close", () => r.destroy());
    }
  });
}

// ---------- probar señales ----------
function sondear(buf) { // qué video tiene un pedacito
  return new Promise(ok => {
    const p = spawn("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,pix_fmt,profile,field_order", "-of", "json", "-i", "pipe:0"]);
    let out = ""; p.stdout.on("data", d => out += d); p.on("error", () => ok(null));
    const t = setTimeout(() => p.kill("SIGKILL"), 10000);
    p.on("close", () => { clearTimeout(t); try { const s = JSON.parse(out).streams || []; const v = s.find(x => x.codec_type === "video");
        if (!v) return ok(s.length ? ["audio", 0] : null);
        let c = v.codec_name;
        // video que el iPhone/Chromecast no dibuja bien (se escucha pero se ve negro): entrelazado, 10 bits, 4:2:2
        if (c === "h264" && ((v.pix_fmt && !/^yuvj?420p$/.test(v.pix_fmt)) || /tt|bb|tb|bt/.test(v.field_order || "") || /10|422|444/.test(v.profile || ""))) c = "h264x";
        ok([c, v.width || 0]); } catch (e) { ok(null); } });
    p.stdin.on("error", () => {}); p.stdin.end(buf);
  });
}
async function probarSenal(s) {
  const t0 = Date.now();
  let url = await origen(s);
  let { buf, final } = await traerTodo(url, s, 1e6);
  let txt = buf.toString();
  if (!txt.startsWith("#EXTM3U")) throw new Error("no es lista");
  if (/#EXT-X-STREAM-INF/.test(txt)) { // lista maestra: elegir la variante del medio
    const vars = []; const ls = txt.split(/\r?\n/);
    ls.forEach((l, k) => { if (l.startsWith("#EXT-X-STREAM-INF")) { const bw = +(l.match(/BANDWIDTH=(\d+)/) || [0, 0])[1]; const u = ls.slice(k + 1).find(x => x && x[0] !== "#"); if (u) vars.push([bw, new URL(u.trim(), final).href]); } });
    vars.sort((a, b) => a[0] - b[0]);
    const elegida = (vars.filter(v => v[0] <= 3.5e6).pop() || vars[0])[1];
    ({ buf, final } = await traerTodo(elegida, s, 1e6)); txt = buf.toString();
  }
  const segs = txt.split(/\r?\n/).filter(l => l.trim() && l[0] !== "#");
  if (!segs.length) throw new Error("lista vacía");
  const seg = new URL(segs[segs.length - 1].trim(), final).href;
  const r = await traerTodo(seg, s, 400e3);
  if (r.buf.length < 2000) throw new Error("pedacito vacío");
  const ms = Date.now() - t0;
  const v = await sondear(r.buf);
  return [1, ms, v ? v[0] : "?", v ? v[1] : 0];
}
let probando = false;
async function probarTodo(ids) {
  if (probando && !ids) return; if (!ids) probando = true;
  const tareas = [];
  for (const id of ids || Object.keys(CH)) (CH[id].u || []).forEach((s, i) => tareas.push([id, i]));
  let k = 0;
  async function obrero() {
    while (k < tareas.length) {
      const [id, i] = tareas[k++]; const s = CH[id] && CH[id].u[i]; if (!s) continue;
      let r; try { r = await probarSenal(s); } catch (e) { r = [0, 0, String(e.message || e).slice(0, 30), 0]; }
      (ESTADO[id] = ESTADO[id] || [])[i] = [...r, Date.now()];
    }
  }
  await Promise.all(Array.from({ length: ids ? 8 : 6 }, obrero));
  guardarEstado(); if (!ids) probando = false;
}
setTimeout(() => probarTodo(), 3000);
setInterval(() => probarTodo(), 30 * 60e3);

// ---------- convertir video (cuando la señal se ve negra) ----------
const conv = {}; // clave -> {p, ultimo}
function convertir(c, i) {
  const key = (c + "_" + i).replace(/[^\w.-]/g, "_"), dir = path.join(TMP, key);
  const x = conv[key];
  if (x) { x.ultimo = Date.now(); return key; }
  const vivos = Object.entries(conv).sort((a, b) => a[1].ultimo - b[1].ultimo);
  while (vivos.length >= 2) { const [k, v] = vivos.shift(); v.p.kill("SIGKILL"); delete conv[k]; }
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const entrada = `http://127.0.0.1:${PORT}/api/tv/c?id=${encodeURIComponent(c)}&i=${i}`;
  const p = spawn("ffmpeg", ["-loglevel", "error", "-fflags", "+genpts+discardcorrupt", "-i", entrada,
    "-map", "0:v:0?", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-vf", "yadif=0:-1:1,scale=-2:'min(720,ih)',format=yuv420p",
    "-g", "60", "-b:v", "2200k", "-maxrate", "2500k", "-bufsize", "4000k", "-c:a", "aac", "-b:a", "128k", "-ac", "2",
    "-f", "hls", "-hls_time", "4", "-hls_list_size", "6", "-hls_flags", "delete_segments+omit_endlist", path.join(dir, "index.m3u8")]);
  p.on("close", () => { if (conv[key] && conv[key].p === p) delete conv[key]; });
  p.on("error", () => { delete conv[key]; });
  conv[key] = { p, ultimo: Date.now() };
  return key;
}
setInterval(() => { for (const [k, v] of Object.entries(conv)) if (Date.now() - v.ultimo > 45e3) { v.p.kill("SIGKILL"); delete conv[k]; } }, 10e3);

function servirConvertido(res, key, file) {
  const f = path.join(TMP, key, file);
  if (conv[key]) conv[key].ultimo = Date.now();
  fs.readFile(f, (e, b) => {
    if (e) { res.writeHead(404, cors()); return res.end(); }
    const tipo = file.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : file.endsWith(".m4s") ? "video/iso.segment" : file.endsWith(".mp4") ? "video/mp4" : "video/mp2t";
    res.writeHead(200, { ...cors(), "Content-Type": tipo, "Cache-Control": "no-cache" });
    res.end(b);
  });
}

// ---------- subida desde el celular ----------
// La app del iPhone baja el canal desde Argentina y sube los pedacitos acá; el Chromecast los toma por https.
const SUBE = path.join(TMP, "sube");
fs.mkdirSync(SUBE, { recursive: true });
const subidas = {}; // sesion -> ultimo uso
const firmaSube = ses => crypto.createHash("sha256").update(ses + "mitele-sube-2026").digest("hex").slice(0, 16);
setInterval(() => {
  for (const [k, t] of Object.entries(subidas)) if (Date.now() - t > 120e3) { fs.rmSync(path.join(SUBE, k), { recursive: true, force: true }); delete subidas[k]; }
}, 30e3);
function recibirSubida(req, res, ses, file) {
  if (req.headers["x-firma"] !== firmaSube(ses)) { res.writeHead(403, cors()); return res.end(); }
  const dir = path.join(SUBE, ses); fs.mkdirSync(dir, { recursive: true });
  const buf = []; let len = 0;
  req.on("data", d => { len += d.length; if (len < 25e6) buf.push(d); });
  req.on("end", () => {
    subidas[ses] = Date.now();
    const tmp = path.join(dir, file + ".tmp");
    fs.writeFile(tmp, Buffer.concat(buf), e => {
      if (e) { res.writeHead(500, cors()); return res.end(); }
      fs.rename(tmp, path.join(dir, file), () => {
        if (/\.(ts|m4s)$/.test(file)) { // borrar pedacitos viejos
          fs.readdir(dir, (e2, fs2) => { const ts = (fs2 || []).filter(f => /^\d+\.(ts|m4s)$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b)); ts.slice(0, -12).forEach(f => fs.unlink(path.join(dir, f), () => {})); });
        }
        res.writeHead(200, cors()); res.end("ok");
      });
    });
  });
}
function servirSubida(res, ses, file) {
  if (subidas[ses]) subidas[ses] = Date.now();
  fs.readFile(path.join(SUBE, ses, file), (e, b) => {
    if (e) { res.writeHead(404, cors()); return res.end(); }
    const tipo = file.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : file.endsWith(".m4s") ? "video/iso.segment" : file.endsWith(".mp4") ? "video/mp4" : "video/mp2t";
    res.writeHead(200, { ...cors(), "Content-Type": tipo, "Cache-Control": "no-cache" });
    res.end(b);
  });
}

// ---------- servidor ----------
const json = (res, o) => { res.writeHead(200, { ...cors(), "Content-Type": "application/json", "Cache-Control": "no-cache" }); res.end(JSON.stringify(o)); };
http.createServer(async (req, res) => {
  const q = new URL(req.url, "http://x"), p = q.pathname;
  if (req.method === "OPTIONS") { res.writeHead(204, cors()); return res.end(); }
  if (p.endsWith("/salud")) return json(res, { ok: true, canales: Object.keys(CH).length, probando, convirtiendo: Object.keys(conv).length });
  if (p.endsWith("/estado")) return json(res, ESTADO);
  const ms = p.match(/\/(sube|vivo)\/([a-f0-9]{16})\/(index\.m3u8|\d+\.ts|init\.mp4|\d+\.m4s)$/);
  if (ms && ms[1] === "sube" && req.method === "POST") return recibirSubida(req, res, ms[2], ms[3]);
  if (ms && ms[1] === "vivo") return servirSubida(res, ms[2], ms[3]);
  const mt = p.match(/\/t\/([\w.-]+)\/([\w.-]+\.(m3u8|ts))$/);
  if (mt) return servirConvertido(res, mt[1], mt[2]);
  const c = q.searchParams.get("c") || q.searchParams.get("id"), i = +q.searchParams.get("i") || 0;
  if (!CH[c] || !CH[c].u[i]) { res.writeHead(404, cors()); return res.end("canal desconocido"); }
  if (p.endsWith("/probar")) { await probarTodo([c]); return json(res, { [c]: ESTADO[c] }); }
  if (p.endsWith("/c")) {
    try { return pasar(res, await origen(CH[c].u[i]), c, i); }
    catch (e) { res.writeHead(502, cors()); return res.end("sin señal"); }
  }
  if (p.endsWith("/s")) {
    let u; try { u = unb64(q.searchParams.get("u") || ""); } catch (e) {}
    if (!u || firma(u) !== q.searchParams.get("h")) { res.writeHead(403, cors()); return res.end(); }
    return pasar(res, u, c, i);
  }
  if (p.endsWith("/t")) { // arrancar conversión y esperar a que haya video
    const key = convertir(c, i), f = path.join(TMP, key, "index.m3u8");
    const t0 = Date.now();
    const esperar = () => {
      let ok = false; try { ok = (fs.readFileSync(f, "utf8").match(/#EXTINF/g) || []).length >= 2; } catch (e) {}
      if (ok) { res.writeHead(302, { ...cors(), Location: `/api/tv/t/${key}/index.m3u8` }); return res.end(); }
      if (!conv[key] || Date.now() - t0 > 25000) { res.writeHead(504, cors()); return res.end("no se pudo convertir"); }
      setTimeout(esperar, 500);
    };
    return esperar();
  }
  res.writeHead(404, cors()); res.end();
}).listen(PORT, "127.0.0.1", () => console.log("tvproxy en", PORT));
