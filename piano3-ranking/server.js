// Ranking mundial de Piano Game 3: uno por canción y dificultad, juntos Android, iPhone y web.
// Corre con pm2 ("piano3rank") en el puerto 8860. nginx le pasa /api/piano3/...
// Datos en /root/piano3-datos/ranking.json  ->  { "cancion|dificultad": { idJugador: [puntaje, nombre, fecha] } }
const http = require("http"), fs = require("fs"), path = require("path");
const DIR = process.env.PG3_DIR || "/root/piano3-datos";
const FILE = path.join(DIR, "ranking.json");
const PORT = +process.env.PORT || 8860;
const SAL = "pg3-ranking-2026";

fs.mkdirSync(DIR, { recursive: true });
let db = {};
try { db = JSON.parse(fs.readFileSync(FILE, "utf8")) || {}; } catch (e) { db = {}; }
const sorted = {}; // cache de cada ranking ordenado
let dirty = false;
setInterval(() => {
  if (!dirty) return; dirty = false;
  const tmp = FILE + ".tmp";
  fs.writeFile(tmp, JSON.stringify(db), e => { if (!e) fs.rename(tmp, FILE, () => {}); });
}, 5000);

function firma(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
function lista(k) {
  if (!sorted[k]) {
    const b = db[k] || {};
    sorted[k] = Object.keys(b).map(id => ({ id, s: b[id][0], n: b[id][1], t: b[id][2] })).sort((a, c) => c.s - a.s || a.t - c.t);
  }
  return sorted[k];
}
function limpiarNombre(n) {
  n = String(n || "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim();
  return Array.from(n).slice(0, 22).join("") || "Player";
}

// límite simple: 40 pedidos por minuto por IP
const ips = new Map();
setInterval(() => ips.clear(), 60000);

function responder(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  if (req.method === "OPTIONS") return responder(res, 204, {});
  const url = req.url.split("?")[0];
  if (req.method === "GET" && url === "/api/piano3/salud") return responder(res, 200, { ok: true, rankings: Object.keys(db).length });
  if (req.method !== "POST" || url !== "/api/piano3/puntaje") return responder(res, 404, { error: "no" });
  const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "";
  const c = (ips.get(ip) || 0) + 1; ips.set(ip, c);
  if (c > 40) return responder(res, 429, { error: "muchos" });
  let body = "";
  req.on("data", d => { body += d; if (body.length > 4000) req.destroy(); });
  req.on("end", () => {
    let q; try { q = JSON.parse(body); } catch (e) { return responder(res, 400, { error: "json" }); }
    const song = String(q.song || ""), diff = String(q.diff || ""), id = String(q.id || "");
    const score = Math.floor(+q.score || 0), notes = Math.floor(+q.notes || 0);
    if (!/^[a-z0-9_-]{1,48}$/i.test(song) || !["easy", "normal", "hard"].includes(diff)) return responder(res, 400, { error: "cancion" });
    if (!/^[gaw]:[A-Za-z0-9_.:|-]{3,90}$/.test(id)) return responder(res, 400, { error: "jugador" });
    if (score < 0 || notes < 1 || notes > 6000 || score > notes * 3000) return responder(res, 400, { error: "puntaje" });
    if (q.sig !== firma([song, diff, id, score, notes, SAL].join("|"))) return responder(res, 400, { error: "firma" });
    const k = song + "|" + diff, b = db[k] || (db[k] = {});
    const name = limpiarNombre(q.name);
    let L = lista(k);
    const antes = b[id] ? L.findIndex(e => e.id === id) + 1 : 0;
    if (score > 0 && (!b[id] || score > b[id][0])) { b[id] = [score, name, Date.now()]; delete sorted[k]; dirty = true; }
    else if (b[id] && b[id][1] !== name) { b[id][1] = name; delete sorted[k]; dirty = true; }
    L = lista(k);
    const rank = b[id] ? L.findIndex(e => e.id === id) + 1 : 0;
    if (!rank) return responder(res, 200, { rank: 0, total: L.length, list: [] });
    // tu puesto y los 10 de alrededor (5 arriba y 5 abajo, o corrido si estás cerca de una punta)
    let ini = Math.max(0, rank - 1 - 5); const fin = Math.min(L.length, ini + 11); ini = Math.max(0, fin - 11);
    const list = L.slice(ini, fin).map((e, i) => ({ r: ini + i + 1, n: e.n, s: e.s, me: e.id === id }));
    responder(res, 200, { rank, prev: antes, total: L.length, best: b[id][0], list });
  });
}).listen(PORT, "127.0.0.1", () => console.log("ranking piano3 escuchando en", PORT));
