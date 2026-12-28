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


// ---------- Jugadores de relleno (para que el ranking no arranque vacío) ----------
// Cuando haya jugadores reales suficientes, poner FALSOS = false y reiniciar (pm2 restart piano3rank).
const FALSOS = true;
const PAISES = {
  AR: [["Lucas","Mateo","Valen","Sofi","Cami","Agus","Nico","Juli","Fran","Tomi","Rocío","Bauti","Mili","Facu"],["Gómez","Pérez","Romero","Sosa","Díaz","Álvarez","Benítez","Acosta"]],
  MX: [["Diego","Ximena","Emiliano","Fer","Regina","Santi","Itzel","Leo","Andrea","Jorge","Dani","Majo"],["Hernández","García","Martínez","López","Ramírez","Cruz","Flores"]],
  ES: [["Pablo","Lucía","Álvaro","Marta","Hugo","Paula","Iker","Carla","Sergio","Nerea","Adri","Irene"],["Sánchez","Ruiz","Moreno","Navarro","Torres","Gil"]],
  CO: [["Juan","Valentina","Andrés","Laura","Camilo","Mariana","Sebas","Isa","Felipe"],["Rodríguez","Castro","Vargas","Rojas","Ortiz"]],
  CL: [["Benja","Josefa","Vicente","Trini","Martín","Antonia","Cristóbal"],["Muñoz","Soto","Contreras","Silva","Fuentes"]],
  PE: [["Luis","Ana","Renzo","Kiara","Bruno","Fiorella","Piero"],["Quispe","Flores","Chávez","Huamán","Mendoza"]],
  UY: [["Facundo","Florencia","Joaquín","Martina","Gonzalo"],["Rodríguez","Fernández","Pereira","Núñez"]],
  VE: [["José","María","Gabriel","Daniela","Luis","Andreína"],["González","Rivas","Marcano","Briceño"]],
  BR: [["Gabriel","Ana","Pedro","Júlia","Lucas","Beatriz","Rafael","Larissa","Thiago","Bruna","Caio","Lívia","Enzo","Duda"],["Silva","Santos","Oliveira","Souza","Costa","Lima","Ferreira","Almeida"]],
  PT: [["João","Inês","Tiago","Mariana","Rui","Leonor"],["Pereira","Rodrigues","Martins","Carvalho"]],
  US: [["Jake","Emily","Tyler","Madison","Ryan","Ashley","Brandon","Chloe","Kevin","Hannah","Jason","Olivia","Ethan","Ava"],["Smith","Johnson","Brown","Miller","Davis","Wilson","Moore","Taylor"]],
  GB: [["Oliver","Amelia","Harry","Isla","Jack","Poppy","George","Freya"],["Clarke","Wright","Hughes","Evans","Walker"]],
  CA: [["Liam","Emma","Noah","Charlotte","Owen","Léa"],["Tremblay","Roy","Campbell","Martin"]],
  FR: [["Lucas","Chloé","Hugo","Manon","Louis","Inès","Théo","Camille","Nathan","Léa"],["Martin","Bernard","Dubois","Moreau","Laurent","Lefebvre"]],
  DE: [["Lukas","Mia","Leon","Hannah","Finn","Lena","Jonas","Emilia","Paul","Lea"],["Müller","Schmidt","Schneider","Fischer","Weber","Becker"]],
  IT: [["Marco","Giulia","Luca","Sofia","Matteo","Chiara","Andrea","Martina","Davide"],["Rossi","Russo","Ferrari","Esposito","Bianchi","Romano"]],
  RU: [["Artem","Anya","Dima","Masha","Ivan","Katya","Sasha","Nastya","Maks","Polina"],["Ivanov","Petrova","Smirnov","Kuznetsova","Popov"]],
  UA: [["Andriy","Oksana","Taras","Iryna","Bohdan"],["Shevchenko","Kovalenko","Bondar"]],
  TR: [["Emre","Elif","Mehmet","Zeynep","Can","Ayşe","Burak","Defne","Kerem"],["Yılmaz","Kaya","Demir","Şahin","Çelik","Aydın"]],
  SA: [["Abdullah","Noura","Faisal","Reem","Khalid"],["Alharbi","Alotaibi","Alqahtani"]],
  EG: [["Omar","Mariam","Youssef","Nour","Ahmed","Salma"],["Hassan","Mahmoud","Ibrahim","Fathy"]],
  MA: [["Yassine","Imane","Amine","Salma","Hamza"],["Benali","Alaoui","Idrissi"]],
  AE: [["Hamdan","Mira","Saeed","Latifa"],["Almansoori","Alnuaimi"]],
  ID: [["Rizky","Putri","Adi","Ayu","Bagus","Dewi","Fajar","Sinta","Yoga","Nadia"],["Pratama","Saputra","Wijaya","Lestari","Hidayat"]],
  KR: [["Minjun","Seoyeon","Jiho","Haeun","Doyun","Jiwoo","Hyun","Yuna"],["Kim","Lee","Park","Choi","Jung","Kang"]],
  JP: [["Haruto","Yui","Sota","Hina","Ren","Sakura","Yuto","Aoi","Kenta"],["Sato","Suzuki","Takahashi","Tanaka","Ito"]],
  PH: [["Paolo","Andrea","Miguel","Bea","Carlo","Jasmine","Joshua"],["Reyes","Santos","Cruz","Bautista","Garcia"]],
  IN: [["Arjun","Priya","Rohan","Ananya","Aditya","Sneha","Karan","Isha"],["Sharma","Patel","Singh","Gupta","Kumar"]],
  VN: [["Minh","Linh","Huy","Trang","Duc"],["Nguyen","Tran","Le","Pham"]],
  TH: [["Krit","Ploy","Nat","Fah"],["Srisuk","Wong","Chai"]],
  PL: [["Kuba","Zuzia","Kacper","Ola","Bartek"],["Nowak","Kowalski","Wiśniewski"]],
  NL: [["Daan","Sanne","Bram","Fleur"],["de Jong","Jansen","Visser"]],
  AU: [["Mitchell","Sienna","Cooper","Ruby"],["Thompson","White","Kelly"]],
  NG: [["Chinedu","Amaka","Tunde","Ngozi"],["Okafor","Adeyemi","Eze"]],
  PY: [["Rodrigo","Lorena","Matías"],["Benítez","Giménez","Duarte"]],
  BO: [["Álex","Wara","Diego"],["Mamani","Choque","Vargas"]],
  EC: [["Kevin","Dayana","Bryan"],["Morales","Zambrano","Vera"]],
  DO: [["Wilmer","Yaritza","Ángel"],["Peña","Jiménez","Polanco"]],
  GT: [["Kevin","Lesly","Mynor"],["López","Ajú","Pérez"]]
};
// cuántos de cada país (más donde está el juego)
const PESO = { AR:7, MX:8, BR:10, US:9, ES:5, CO:4, CL:3, PE:3, UY:1, VE:2, PT:1, GB:3, CA:2, FR:4, DE:4, IT:3, RU:5, UA:1, TR:4, SA:2, EG:2, MA:1, AE:1, ID:6, KR:3, JP:2, PH:3, IN:3, VN:1, TH:1, PL:1, NL:1, AU:1, NG:1, PY:1, BO:1, EC:1, DO:1, GT:1 };
const BOLSA = []; for (const c in PESO) for (let i = 0; i < PESO[c]; i++) BOLSA.push(c);
function azar(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hashTxt(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
const quitarTildes = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ł/g, "l");
function nombreFalso(r) {
  const cc = BOLSA[Math.floor(r() * BOLSA.length)], [nom, ape] = PAISES[cc];
  const n = nom[Math.floor(r() * nom.length)], a = ape[Math.floor(r() * ape.length)], num = Math.floor(r() * 100), y = 90 + Math.floor(r() * 20);
  const sin = quitarTildes(n), as = quitarTildes(a).replace(/\s/g, "");
  const forma = Math.floor(r() * 10);
  let name = [n + " " + a, sin.toLowerCase() + "_" + as.toLowerCase(), sin + num, n + " " + a[0] + ".", sin.toLowerCase() + "." + as.toLowerCase(), sin + "_" + (y % 100), n, sin.toLowerCase() + as.toLowerCase().slice(0, 3) + num, sin.toUpperCase(), n + " " + a][forma];
  return { n: name.slice(0, 22), cc };
}
const cacheFalsos = {};
function falsos(k) {
  if (!FALSOS) return [];
  const notas = (db.__n && db.__n[k]) || 0; if (!notas) return [];
  if (cacheFalsos[k]) return cacheFalsos[k];
  const r = azar(hashTxt(k)), diff = k.split("|")[1];
  const perfecto = notas * 300 * 3.6;                     // un puntaje casi perfecto para esta canción
  const techo = { easy: 0.86, normal: 0.8, hard: 0.72 }[diff] || 0.8; // el mejor de relleno queda por debajo de lo perfecto, así se puede llegar al #1
  const cant = Math.floor(({ easy: 70, normal: 110, hard: 45 }[diff] || 80) * (0.55 + r() * 0.9));
  const out = [];
  for (let i = 0; i < cant; i++) {
    const x = Math.pow(r(), 1.8);                          // muchos en el medio, pocos arriba
    const s = Math.round(perfecto * (techo - x * (techo - 0.08)) / 10) * 10 + Math.floor(r() * 10);
    const f = nombreFalso(r);
    // 1 de cada 3 "sigue jugando": mejora de a saltos cada algunos días, hasta un techo (así a veces te pasan)
    const activo = r() < 0.34, cada = (1 + r() * 4) * 864e5, fase = r() * cada, paso = 0.012 + r() * 0.03;
    const tope = perfecto * Math.min(0.93, techo + 0.06 + r() * 0.08);
    out.push({ id: "f:" + i, b: Math.max(500, s), n: f.n, cc: f.cc, t: 1766000000000 + Math.floor(r() * 3e9), activo, cada, fase, paso, tope });
  }
  return (cacheFalsos[k] = out);
}
const INICIO = Date.UTC(2026, 11, 28);
function puntajeFalso(e, ahora) {
  if (!e.activo) return e.b;
  const saltos = Math.max(0, Math.floor((ahora - INICIO + e.fase) / e.cada));
  if (!saltos || e.b >= e.tope) return e.b;
  const s = Math.min(e.tope, e.b * Math.pow(1 + e.paso, saltos));
  return Math.max(e.b, Math.round(s / 10) * 10 + (e.b % 10));
}

function firma(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
const horaCache = {};
function lista(k) {
  const hora = Math.floor(Date.now() / 36e5);
  if (horaCache[k] !== hora) { delete sorted[k]; horaCache[k] = hora; } // los de relleno cambian con el tiempo
  if (!sorted[k]) {
    const ahora = Date.now();
    const b = db[k] || {};
    sorted[k] = Object.keys(b).map(id => ({ id, s: b[id][0], n: b[id][1], t: b[id][2], cc: b[id][3] || "" })).concat(falsos(k).map(e => ({ id: e.id, s: puntajeFalso(e, ahora), n: e.n, cc: e.cc, t: e.t }))).sort((a, c) => c.s - a.s || a.t - c.t);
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
  if (req.method === "GET" && url === "/api/piano3/salud") return responder(res, 200, { ok: true, rankings: Object.keys(db).filter(k => k !== "__n").length });
  if (req.method === "POST" && url === "/api/piano3/puestos") { // tus puestos en varias canciones de una vez (para la lista)
    let body = ""; req.on("data", d => { body += d; if (body.length > 20000) req.destroy(); });
    return req.on("end", () => {
      let q; try { q = JSON.parse(body); } catch (e) { return responder(res, 400, { error: "json" }); }
      const id = String(q.id || ""); if (!/^[gaw]:[A-Za-z0-9_.:|-]{3,90}$/.test(id)) return responder(res, 400, { error: "jugador" });
      const out = {};
      (Array.isArray(q.keys) ? q.keys : []).slice(0, 400).forEach(k => {
        k = String(k); if (!/^[a-z0-9_-]{1,48}\|(easy|normal|hard)$/i.test(k) || !db[k] || !db[k][id]) return;
        const L = lista(k); out[k] = [L.findIndex(e => e.id === id) + 1, L.length];
      });
      responder(res, 200, { r: out });
    });
  }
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
    const name = limpiarNombre(q.name), cc = /^[A-Z]{2}$/.test(q.cc || "") ? q.cc : "";
    if (!db.__n) db.__n = {};
    if (!db.__n[k]) { db.__n[k] = notes; delete sorted[k]; dirty = true; } // cantidad de notas de la canción (para los puntajes de relleno)
    let L = lista(k);
    const antes = b[id] ? L.findIndex(e => e.id === id) + 1 : 0;
    if (score > 0 && (!b[id] || score > b[id][0])) { b[id] = [score, name, Date.now(), cc]; delete sorted[k]; dirty = true; }
    else if (b[id] && (b[id][1] !== name || (cc && b[id][3] !== cc))) { b[id][1] = name; if (cc) b[id][3] = cc; delete sorted[k]; dirty = true; }
    L = lista(k);
    const rank = b[id] ? L.findIndex(e => e.id === id) + 1 : 0;
    if (!rank) return responder(res, 200, { rank: 0, total: L.length, list: [] });
    // tu puesto y los 10 de alrededor (5 arriba y 5 abajo, o corrido si estás cerca de una punta)
    let ini = Math.max(0, rank - 1 - 5); const fin = Math.min(L.length, ini + 11); ini = Math.max(0, fin - 11);
    const list = L.slice(ini, fin).map((e, i) => ({ r: ini + i + 1, n: e.n, s: e.s, c: e.cc || "", me: e.id === id }));
    responder(res, 200, { rank, prev: antes, total: L.length, best: b[id][0], list });
  });
}).listen(PORT, "127.0.0.1", () => console.log("ranking piano3 escuchando en", PORT));
