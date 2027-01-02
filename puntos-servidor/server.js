// Tokka (antes PuntosYa) — app de recompensas (muros de ofertas + encuestas).
// Los usuarios hacen tareas de las redes de ofertas; la red avisa a este servidor (postback),
// se le acreditan puntos al usuario y Diego se queda con una parte. Retiros con espera antifraude.
// Corre con pm2 ("puntos") en el puerto 8890. nginx le pasa /api/tokka/... (y /api/puntos/ por compatibilidad)
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const PORT = +process.env.PORT || 8890;
const DIR = process.env.PUNTOS_DATOS || "/root/puntos-datos";
fs.mkdirSync(DIR, { recursive: true });
const DB_F = path.join(DIR, "db.json"), CFG_F = path.join(DIR, "config.json");

// ---------- configuración (la edita Diego en el servidor: /root/puntos-datos/config.json) ----------
const CFG_BASE = {
  adminClave: "",              // la genera el instalador
  puntosPorDolar: 1000,        // 1 US$ = 1000 puntos (lo que ve el usuario)
  parteUsuario: 0.6,           // el usuario recibe el 60% de lo que paga la red; Diego se queda el 40%
  minimoRetiro: 5000,          // 5000 puntos = US$5
  diasEspera: 45,              // solo informativo: los puntos se liberan cuando la red le paga a Diego (marcado en el panel)
  proxycheckClave: "",         // opcional: clave gratis de proxycheck.io para detectar VPN (sin clave: 100 consultas/día)
  googleClientId: "",          // opcional: si se completa, la app pide entrar con Google (una cuenta por persona)
  maxTareasPorHora: 20,        // más que esto en una hora queda marcado como sospechoso
  demo: true,                  // tareas simuladas para probar (se apaga cuando haya redes reales)
  cuentasPorIpPorDia: 3,
  // Redes de ofertas. Diego completa url y clave cuando abre su cuenta de publicador en cada una.
  // En la url, {uid} se reemplaza por el usuario. En el postback, la red tiene que mandar ?clave=... (o la firma que use).
  redes: [
    { id: "cpx", nombre: "Encuestas (CPX Research)", tipo: "encuestas", activa: false,
      url: "https://offers.cpx-research.com/index.php?app_id=APP_ID&ext_user_id={uid}",
      postback: { uid: "user_id", monto: "amount_usd", tx: "trans_id", estado: "status", anulado: ["2"], clave: "" } },
    { id: "ayet", nombre: "Tareas y juegos (ayeT-Studios)", tipo: "tareas", activa: false,
      url: "https://www.ayetstudios.com/offers/web_offerwall/ADSLOT_ID?external_identifier={uid}",
      postback: { uid: "uid", monto: "payout_usd", tx: "transaction_id", estado: "is_chargeback", anulado: ["1"], clave: "" } },
    { id: "bitlabs", nombre: "Encuestas (BitLabs)", tipo: "encuestas", activa: false,
      url: "https://web.bitlabs.ai/?uid={uid}&token=APP_TOKEN",
      postback: { uid: "uid", monto: "val", tx: "tx", estado: "type", anulado: ["RECONCILIATION"], clave: "" } }
  ]
};
let CFG = CFG_BASE;
function cargarCfg() {
  try { const c = JSON.parse(fs.readFileSync(CFG_F, "utf8")); CFG = { ...CFG_BASE, ...c, redes: c.redes || CFG_BASE.redes }; }
  catch (e) { CFG = { ...CFG_BASE, adminClave: crypto.randomBytes(9).toString("base64url") }; fs.writeFileSync(CFG_F, JSON.stringify(CFG, null, 2)); }
}
cargarCfg(); fs.watchFile(CFG_F, cargarCfg);

// ---------- base de datos (archivo JSON) ----------
let DB = { usuarios: {}, movs: [], retiros: [], txs: {}, ips: {}, cobrado: {}, alertas: [], ipinfo: {} };
try { DB = { ...DB, ...JSON.parse(fs.readFileSync(DB_F, "utf8")) }; } catch (e) {}
let sucio = false;
const guardar = () => { sucio = true; };
setInterval(() => { if (!sucio) return; sucio = false; const t = DB_F + ".tmp"; fs.writeFile(t, JSON.stringify(DB), e => { if (!e) fs.rename(t, DB_F, () => {}); }); }, 2000);

const ahora = () => Date.now();
const DIA = 86400e3;
const id = n => crypto.randomBytes(n).toString("hex");

// Los puntos de una red se liberan recién cuando esa red ya le pagó a Diego las tareas de esa fecha
// (Diego lo marca en el panel: "esta red me pagó todo hasta el día X"). Así nunca paga con plata que no cobró.
function liberado(m) {
  if (m.pts < 0 || m.demo || !m.red) return true;
  const hasta = DB.cobrado[m.red] || 0;
  return m.t <= hasta;
}
function saldo(uid) {
  let total = 0, disponible = 0;
  for (const m of DB.movs) if (m.uid === uid) { total += m.pts; if (liberado(m)) disponible += m.pts; }
  disponible = Math.max(0, Math.min(disponible, total));
  return { total, disponible, pendiente: Math.max(0, total - disponible) };
}
function alerta(uid, motivo) {
  if (DB.alertas.some(a => a.uid === uid && a.motivo === motivo && !a.vista)) return;
  DB.alertas.push({ uid, motivo, t: ahora() }); guardar();
}

// ---------- detectar VPN / proxies / servidores (proxycheck.io) ----------
const https = require("https");
function infoIp(ip) {
  return new Promise(ok => {
    if (!ip || /^(127\.|10\.|192\.168\.|::1)/.test(ip)) return ok({ vpn: false, pais: "" });
    const c = DB.ipinfo[ip]; if (c && ahora() - c.t < 7 * DIA) return ok(c);
    const url = `https://proxycheck.io/v2/${encodeURIComponent(ip)}?vpn=1&asn=1${CFG.proxycheckClave ? "&key=" + CFG.proxycheckClave : ""}`;
    const req = https.get(url, { timeout: 6000 }, r => {
      let b = ""; r.on("data", d => b += d);
      r.on("end", () => { try { const j = JSON.parse(b)[ip] || {}; const o = { vpn: j.proxy === "yes", tipo: j.type || "", pais: j.isocode || "", t: ahora() }; DB.ipinfo[ip] = o; guardar(); ok(o); } catch (e) { ok({ vpn: false, pais: "" }); } });
    });
    req.on("timeout", () => req.destroy()); req.on("error", () => ok({ vpn: false, pais: "" }));
  });
}

// ---------- entrar con Google (verifica el token con Google) ----------
function verificarGoogle(idToken) {
  return new Promise(ok => {
    https.get("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), { timeout: 8000 }, r => {
      let b = ""; r.on("data", d => b += d);
      r.on("end", () => { try { const j = JSON.parse(b); ok(j.aud === CFG.googleClientId && j.sub && j.email_verified !== "false" ? j : null); } catch (e) { ok(null); } });
    }).on("error", () => ok(null));
  });
}
function mover(uid, pts, motivo, extra = {}) { const m = { id: id(6), uid, pts: Math.round(pts), motivo, t: ahora(), ...extra }; DB.movs.push(m); guardar(); return m; }

// ---------- utilidades http ----------
const cab = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Content-Type": "application/json", "Cache-Control": "no-store" };
const json = (res, o, code = 200) => { res.writeHead(code, cab); res.end(JSON.stringify(o)); };
const cuerpo = req => new Promise(ok => { let b = ""; req.on("data", d => { if (b.length < 1e5) b += d; }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch (e) { ok({}); } }); });
const ipDe = req => String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
const usuarioDe = req => { const tk = String(req.headers.authorization || "").replace("Bearer ", ""); return Object.values(DB.usuarios).find(u => u.token === tk && tk); };
const esAdmin = req => CFG.adminClave && req.headers["x-admin"] === CFG.adminClave;

// ---------- rutas ----------
http.createServer(async (req, res) => {
  const q = new URL(req.url, "http://x"), p = q.pathname.replace(/^\/api\/(puntos|tokka)/, "");
  if (req.method === "OPTIONS") { res.writeHead(204, cab); return res.end(); }
  try {
    if (p === "/salud") return json(res, { ok: true, usuarios: Object.keys(DB.usuarios).length, demo: CFG.demo });
    if (p === "/config") return json(res, { googleClientId: CFG.googleClientId || "" });

    // crear cuenta (una por dispositivo, pocas por conexión por día)
    if (p === "/registro" && req.method === "POST") {
      const b = await cuerpo(req), disp = String(b.dispositivo || "").slice(0, 80);
      if (!disp) return json(res, { error: "falta dispositivo" }, 400);
      let g = null;
      if (CFG.googleClientId) {
        g = await verificarGoogle(String(b.google || ""));
        if (!g) return json(res, { error: "Entrá con tu cuenta de Google para continuar", google: true }, 401);
        const yaG = Object.values(DB.usuarios).find(u => u.google === g.sub);
        if (yaG) { if (yaG.disp !== disp) { yaG.disps = [...new Set([...(yaG.disps || []), disp])]; guardar(); } return json(res, { uid: yaG.uid, token: yaG.token }); }
      }
      const ya = Object.values(DB.usuarios).find(u => u.disp === disp);
      // si borró su cuenta y vuelve desde el mismo celular, se reactiva (con saldo en cero) en vez de crear otra
      if (ya && ya.borrado) { delete ya.borrado; ya.token = id(20); ya.ip = ipDe(req); guardar(); return json(res, { uid: ya.uid, token: ya.token }); }
      if (ya && !CFG.googleClientId) return json(res, { uid: ya.uid, token: ya.token });
      if (ya && CFG.googleClientId && ya.google) { alerta(ya.uid, "Otra cuenta de Google intentó entrar desde el mismo celular"); return json(res, { error: "Este celular ya tiene una cuenta. Es una cuenta por persona." }, 403); }
      const ip = ipDe(req), hoy = new Date().toISOString().slice(0, 10), k = ip + "|" + hoy;
      const inf = await infoIp(ip);
      if (inf.vpn) return json(res, { error: "Desactivá la VPN o el proxy para crear tu cuenta." }, 403);
      // con Google cada cuenta ya es una persona; muchas compañías de celular comparten IP, así que el límite es más alto y queda la alerta
      const tope = CFG.googleClientId ? Math.max(10, CFG.cuentasPorIpPorDia) : CFG.cuentasPorIpPorDia;
      if ((DB.ips[k] || 0) >= tope) return json(res, { error: "Demasiadas cuentas desde esta conexión. Probá mañana." }, 429);
      DB.ips[k] = (DB.ips[k] || 0) + 1;
      const u = { uid: "u" + id(5), token: id(20), disp, ip, pais: inf.pais, creado: ahora(), ...(g ? { google: g.sub, email: g.email } : {}) };
      const mismaIp = Object.values(DB.usuarios).filter(x => x.ip === ip).length;
      if (mismaIp >= 2) alerta(u.uid, `Hay ${mismaIp + 1} cuentas desde la misma conexión`);
      DB.usuarios[u.uid] = u; guardar();
      return json(res, { uid: u.uid, token: u.token });
    }

    // datos del usuario
    if (p === "/yo") {
      const u = usuarioDe(req); if (!u) return json(res, { error: "sin cuenta" }, 401);
      const s = saldo(u.uid);
      return json(res, {
        uid: u.uid, ...s,
        historial: DB.movs.filter(m => m.uid === u.uid).slice(-40).reverse().map(m => ({ pts: m.pts, motivo: m.motivo, t: m.t, demo: !!m.demo })),
        retiros: DB.retiros.filter(r => r.uid === u.uid).slice(-10).reverse().map(r => ({ pts: r.pts, usd: r.usd, estado: r.estado, t: r.t })),
        bloqueado: !!u.bloqueado,
        config: { puntosPorDolar: CFG.puntosPorDolar, minimoRetiro: CFG.minimoRetiro, diasEspera: CFG.diasEspera, demo: CFG.demo, googleClientId: CFG.googleClientId,
          redes: CFG.redes.filter(r => r.activa).map(r => ({ id: r.id, nombre: r.nombre, tipo: r.tipo, url: r.url.replace("{uid}", encodeURIComponent(u.uid)) })) }
      });
    }

    // borrar cuenta (GDPR / Play Store): borra los datos personales; se guarda solo lo mínimo para evitar fraude
    if (p === "/borrar-cuenta" && req.method === "POST") {
      const u = usuarioDe(req); if (!u) return json(res, { error: "sin cuenta" }, 401);
      if (DB.retiros.some(r => r.uid === u.uid && r.estado === "pendiente")) return json(res, { error: "Tenés un retiro en revisión. Esperá a que se pague para borrar tu cuenta." }, 409);
      const s0 = saldo(u.uid).total; if (s0 > 0) mover(u.uid, -s0, "Cuenta borrada");
      for (const k of ["email", "paypal", "ip", "pais", "token"]) delete u[k];
      u.borrado = ahora(); u.token = ""; guardar();
      return json(res, { ok: true });
    }

    // tareas de prueba (solo en modo demo): no hay plata real, solo para ver el circuito
    if (p === "/demo/completar" && req.method === "POST") {
      if (!CFG.demo) return json(res, { error: "modo prueba apagado" }, 403);
      const u = usuarioDe(req); if (!u) return json(res, { error: "sin cuenta" }, 401);
      const b = await cuerpo(req), usd = Math.min(20, Math.max(0.05, +b.usd || 0.5));
      const pts = usd * CFG.puntosPorDolar * CFG.parteUsuario;
      mover(u.uid, pts, "Prueba: " + String(b.nombre || "tarea").slice(0, 60), { demo: true, usd, red: "demo" });
      return json(res, { ok: true, pts: Math.round(pts), ...saldo(u.uid) });
    }

    // aviso de la red de ofertas (postback): acredita o anula
    const mp = p.match(/^\/postback\/([\w-]+)$/);
    if (mp) {
      const red = CFG.redes.find(r => r.id === mp[1]);
      if (!red) return json(res, { error: "red desconocida" }, 404);
      const pb = red.postback, g = k => q.searchParams.get(k) || "";
      if (!pb.clave || g("clave") !== pb.clave) return json(res, { error: "clave incorrecta" }, 403);
      if (Array.isArray(red.ips) && red.ips.length && !red.ips.includes(ipDe(req))) return json(res, { error: "servidor no autorizado" }, 403);
      const uid = g(pb.uid), tx = red.id + ":" + g(pb.tx), usd = Math.abs(parseFloat(g(pb.monto)) || 0);
      if (!DB.usuarios[uid]) return json(res, { error: "usuario desconocido" }, 404);
      const anulado = pb.anulado.includes(g(pb.estado));
      if (anulado) {
        if (DB.txs[tx] && !DB.txs[tx].anulado) { DB.txs[tx].anulado = true; mover(uid, -DB.txs[tx].pts, "Anulada por " + red.nombre, { usd: -DB.txs[tx].usd, red: red.id }); }
        return res.end("1");
      }
      if (DB.txs[tx]) return res.end("1");              // ya acreditada (la red a veces avisa dos veces)
      const pts = usd * CFG.puntosPorDolar * CFG.parteUsuario;
      DB.txs[tx] = { pts: Math.round(pts), usd, t: ahora() };
      mover(uid, pts, red.nombre, { usd, red: red.id });
      const ultHora = DB.movs.filter(m => m.uid === uid && m.red && !m.demo && m.pts > 0 && m.t > ahora() - 3600e3).length;
      if (ultHora > CFG.maxTareasPorHora) alerta(uid, `${ultHora} tareas en una hora (demasiado rápido)`);
      res.writeHead(200, { ...cab, "Content-Type": "text/plain" }); return res.end("1");
    }

    // pedir retiro
    if (p === "/retiro" && req.method === "POST") {
      const u = usuarioDe(req); if (!u) return json(res, { error: "sin cuenta" }, 401);
      const b = await cuerpo(req), paypal = String(b.paypal || "").trim().slice(0, 120);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(paypal)) return json(res, { error: "Poné un mail de PayPal válido" }, 400);
      if (u.bloqueado) return json(res, { error: "Tu cuenta está en revisión. Escribinos si creés que es un error." }, 403);
      if (DB.retiros.some(r => r.uid === u.uid && r.estado === "pendiente")) return json(res, { error: "Ya tenés un retiro en revisión" }, 400);
      const inf = await infoIp(ipDe(req));
      if (inf.vpn) return json(res, { error: "Desactivá la VPN o el proxy para retirar." }, 403);
      const pl = paypal.toLowerCase();
      const otro = DB.retiros.find(r => r.uid !== u.uid && r.paypal.toLowerCase() === pl);
      if (otro) { alerta(u.uid, "Usa el mismo PayPal que la cuenta " + otro.uid); alerta(otro.uid, "Usa el mismo PayPal que la cuenta " + u.uid); u.bloqueado = "PayPal repetido"; guardar(); return json(res, { error: "Ese PayPal ya está usado en otra cuenta. Es una cuenta por persona." }, 403); }
      const suPaypal = DB.retiros.find(r => r.uid === u.uid && r.paypal.toLowerCase() !== pl);
      if (suPaypal) alerta(u.uid, "Cambió de PayPal entre retiros");
      if (inf.pais && u.pais && inf.pais !== u.pais) alerta(u.uid, `Se registró desde ${u.pais} y retira desde ${inf.pais}`);
      const s = saldo(u.uid), pts = Math.floor(s.disponible);
      if (pts < CFG.minimoRetiro) return json(res, { error: `Necesitás ${CFG.minimoRetiro} puntos disponibles para retirar` }, 400);
      const usd = Math.round(pts / CFG.puntosPorDolar * 100) / 100;
      const demo = DB.movs.some(m => m.uid === u.uid && m.demo);
      const previos = DB.retiros.filter(r => r.uid === u.uid && r.estado === "pagado").length;
      const r = { id: id(6), uid: u.uid, pts, usd, paypal, estado: "pendiente", t: ahora(), demo, primero: !previos };
      DB.retiros.push(r); mover(u.uid, -pts, "Retiro a PayPal (en revisión)", { retiro: r.id });
      return json(res, { ok: true, usd, ...saldo(u.uid) });
    }

    // ---------- panel de Diego ----------
    if (p.startsWith("/admin")) {
      if (!esAdmin(req)) return json(res, { error: "clave de administrador incorrecta" }, 403);
      if (p === "/admin/resumen") {
        const real = DB.movs.filter(m => !m.demo && m.usd > 0), anul = DB.movs.filter(m => !m.demo && m.usd < 0);
        const ingresos = real.reduce((a, m) => a + m.usd, 0) + anul.reduce((a, m) => a + m.usd, 0);
        const pagado = DB.retiros.filter(r => r.estado === "pagado" && !r.demo).reduce((a, r) => a + r.usd, 0);
        const aPagar = DB.retiros.filter(r => r.estado === "pendiente" && !r.demo).reduce((a, r) => a + r.usd, 0);
        const deuda = Object.keys(DB.usuarios).reduce((a, uid) => a + Math.max(0, saldo(uid).total), 0) / CFG.puntosPorDolar;
        const porRed = {};
        for (const m of DB.movs) if (!m.demo && m.red) porRed[m.red] = (porRed[m.red] || 0) + m.usd;
        const hoy = ahora() - DIA;
        return json(res, {
          usuarios: Object.keys(DB.usuarios).length, nuevosHoy: Object.values(DB.usuarios).filter(u => u.creado > hoy).length,
          ingresos: +ingresos.toFixed(2), pagado: +pagado.toFixed(2), aPagar: +aPagar.toFixed(2), saldoUsuarios: +deuda.toFixed(2),
          ganancia: +(ingresos - pagado - aPagar - deuda).toFixed(2), porRed, config: { ...CFG, adminClave: undefined, proxycheckClave: CFG.proxycheckClave ? "(cargada)" : "" },
          redes: CFG.redes.map(r => {
            const sinCobrar = DB.movs.filter(m => m.red === r.id && !m.demo && m.t > (DB.cobrado[r.id] || 0)).reduce((a, m) => a + (m.usd || 0), 0);
            return { id: r.id, nombre: r.nombre, activa: r.activa, cobradoHasta: DB.cobrado[r.id] || 0, sinCobrar: +sinCobrar.toFixed(2) };
          }),
          alertas: DB.alertas.filter(a => !a.vista).slice(-100).reverse().map(a => ({ ...a, bloqueado: DB.usuarios[a.uid] ? DB.usuarios[a.uid].bloqueado || false : false })),
          retiros: DB.retiros.slice(-100).reverse().map(r => { const u = DB.usuarios[r.uid] || {}; return { ...r, cuenta: u.creado ? new Date(u.creado).toISOString().slice(0, 10) : "", email: u.email || "", pais: u.pais || "", bloqueado: u.bloqueado || false, alertas: DB.alertas.filter(a => a.uid === r.uid).length }; })
        });
      }
      // "esta red me pagó todo hasta el día X": libera los puntos de esa red hasta esa fecha
      if (p === "/admin/cobrado" && req.method === "POST") {
        const b = await cuerpo(req), red = CFG.redes.find(r => r.id === b.red), hasta = Date.parse(b.hasta + "T23:59:59");
        if (!red || !hasta) return json(res, { error: "red o fecha inválida" }, 400);
        DB.cobrado[red.id] = hasta; guardar(); return json(res, { ok: true });
      }
      const mu = p.match(/^\/admin\/usuario\/(\w+)$/);
      if (mu && req.method === "POST") {
        const b = await cuerpo(req), u = DB.usuarios[mu[1]]; if (!u) return json(res, { error: "usuario no encontrado" }, 404);
        u.bloqueado = b.bloquear ? (String(b.motivo || "bloqueado por Diego").slice(0, 100)) : false;
        if (!b.bloquear) DB.alertas.forEach(a => { if (a.uid === u.uid) a.vista = true; });
        guardar(); return json(res, { ok: true });
      }
      if (p === "/admin/alerta-vista" && req.method === "POST") { const b = await cuerpo(req); DB.alertas.forEach(a => { if (a.uid === b.uid) a.vista = true; }); guardar(); return json(res, { ok: true }); }
      const mr = p.match(/^\/admin\/retiro\/(\w+)$/);
      if (mr && req.method === "POST") {
        const b = await cuerpo(req), r = DB.retiros.find(x => x.id === mr[1]);
        if (!r || r.estado !== "pendiente") return json(res, { error: "retiro no encontrado o ya resuelto" }, 400);
        if (b.estado === "pagado") { r.estado = "pagado"; r.pagado = ahora(); }
        else if (b.estado === "rechazado") { r.estado = "rechazado"; mover(r.uid, r.pts, "Retiro rechazado (devolución de puntos)"); }
        else return json(res, { error: "estado inválido" }, 400);
        guardar(); return json(res, { ok: true });
      }
    }
    json(res, { error: "no encontrado" }, 404);
  } catch (e) { console.log(e); json(res, { error: "error del servidor" }, 500); }
}).listen(PORT, "127.0.0.1", () => console.log("puntos en", PORT));
