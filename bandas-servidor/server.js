// "Descubrí bandas emergentes" de Piano Game 3: las bandas mandan sus temas, Diego los aprueba y aparecen en el juego sin compilar.
// Corre con pm2 ("bandas") en el puerto 8870. nginx le pasa /api/bandas/...
// Datos privados (envíos pendientes, cuentas): /srv/bandas/privado   Archivos públicos (aprobados): /srv/bandas/publico -> https://dmith.app/bandas-media/
const http = require("http"), https = require("https"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { spawn } = require("child_process");
const Busboy = require("busboy");
let nodemailer = null; try { nodemailer = require("nodemailer"); } catch (e) {}

const PORT = +process.env.PORT || 8870;
const ROOT = process.env.BANDAS_DIR || "/srv/bandas";
const PRIV = path.join(ROOT, "privado"), PUB = path.join(ROOT, "publico");
const DB_FILE = path.join(PRIV, "db.json");
const CFG_FILE = path.join(PRIV, "config.json"); // { "googleClientId": "...", "admins": ["dmith.builds@gmail.com"] }
const PY = process.env.BANDAS_PY || "/srv/bandas/venv/bin/python3";
const MEDIA_URL = "https://dmith.app/bandas-media/";
const LICENCIA_V = "2026-12-30";
const MAX_TEMAS = 12, MAX_MP3 = 30 * 1024 * 1024, MAX_IMG = 10 * 1024 * 1024;

for (const d of [PRIV, PUB, path.join(PRIV, "envios")]) fs.mkdirSync(d, { recursive: true });
// config.json del servidor (privado) y google.json del repo (el ID de cliente de Google es público)
const cfg = () => { let a = {}, b = {}; try { a = JSON.parse(fs.readFileSync(CFG_FILE, "utf8")); } catch (e) {} try { b = JSON.parse(fs.readFileSync(path.join(__dirname, "google.json"), "utf8")); } catch (e) {}
  return Object.assign({}, b, Object.fromEntries(Object.entries(a).filter(([, v]) => v !== "" && v != null))); };
const ADMINS = () => (cfg().admins || ["dmith.builds@gmail.com"]).map(s => s.toLowerCase());

let db = { usuarios: {}, sesiones: {}, envios: {}, bloqueados: {}, reportes: [] };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, "utf8"))); } catch (e) {}
let dirty = false;
const guardar = () => { dirty = true; };
setInterval(() => {
  if (!dirty) return; dirty = false;
  const tmp = DB_FILE + ".tmp"; fs.writeFile(tmp, JSON.stringify(db), e => { if (!e) fs.rename(tmp, DB_FILE, () => {}); });
}, 2000);

// ---------- utilidades ----------
const id = (n = 10) => crypto.randomBytes(n).toString("hex");
const slug = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "banda";
const limpio = (s, max) => String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
function json(res, code, obj, extra) { res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra || {})); res.end(JSON.stringify(obj)); }
function leerJSON(req) {
  return new Promise((ok, no) => { let b = ""; req.on("data", c => { b += c; if (b.length > 200000) { no(new Error("grande")); req.destroy(); } }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch (e) { no(e); } }); });
}
function cookies(req) { const o = {}; (req.headers.cookie || "").split(";").forEach(p => { const i = p.indexOf("="); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; }
function usuario(req) {
  const t = cookies(req).bsid; const s = t && db.sesiones[t];
  if (!s || s.vence < Date.now()) return null;
  const u = db.usuarios[s.email]; if (!u || db.bloqueados[s.email]) return null;
  return u;
}
const esAdmin = u => !!u && ADMINS().includes(u.email);
const ip = req => (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

// verificación del login de Google (token firmado por Google, se valida contra Google)
function verificarGoogle(credential) {
  return new Promise(ok => {
    https.get("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential), r => {
      let b = ""; r.on("data", c => b += c); r.on("end", () => {
        try {
          const t = JSON.parse(b); const cid = cfg().googleClientId;
          if (r.statusCode !== 200 || !t.email || t.email_verified !== "true" && t.email_verified !== true) return ok(null);
          if (cid && t.aud !== cid) return ok(null);
          if (!["accounts.google.com", "https://accounts.google.com"].includes(t.iss)) return ok(null);
          ok({ email: t.email.toLowerCase(), nombre: t.name || t.email, foto: t.picture || "" });
        } catch (e) { ok(null); }
      });
    }).on("error", () => ok(null));
  });
}

// lo que ve la banda de su envío (sin datos internos)
// borra del disco todos los archivos de un envío (originales y publicados); queda solo el registro
// nombre de la imagen para compartir: cambiarlo cuando cambia el diseño, así se rehacen todas y no queda la vieja en caché
const COMPARTIR = "compartir2.jpg";
function borrarArchivos(e, tambienPublicos) {
  try { fs.rmSync(path.join(PRIV, "envios", e.id), { recursive: true, force: true }); } catch (x) {}
  if (tambienPublicos && e.publicadoId) { try { fs.rmSync(path.join(PUB, e.publicadoId), { recursive: true, force: true }); } catch (x) {} }
  e.borrado = Date.now();
}
function vistaEnvio(e, admin) {
  const v = { id: e.id, estado: e.estado, creado: e.creado, revisado: e.revisado || null, motivo: e.motivo || "", banda: e.banda,
    temas: e.temas.map(t => ({ id: t.id, titulo: t.titulo, explicito: !!t.explicito, url: e.borrado ? "" : "/api/bandas/archivo/" + e.id + "/" + t.archivo })),
    foto: e.foto && !e.borrado ? "/api/bandas/archivo/" + e.id + "/" + e.foto : "", tapa: e.tapa && !e.borrado ? "/api/bandas/archivo/" + e.id + "/" + e.tapa : "",
    stats: e.stats || null, publicadoId: e.publicadoId || null,
    compartir: e.estado === "aprobado" && e.compartir && e.publicadoId ? MEDIA_URL + e.publicadoId + "/" + e.compartir : "" };
  if (admin) Object.assign(v, { email: e.email, licencia: e.licencia, error: e.error || "" });
  return v;
}

// ---------- mails (Gmail con contraseña de aplicación, guardada solo en config.json del servidor) ----------
let transporte = null, transporteKey = "";
function mailer() {
  const c = cfg(); if (!nodemailer || !c.smtpUser || !c.smtpPass) return null;
  const k = c.smtpUser + ":" + c.smtpPass.length;
  if (!transporte || k !== transporteKey) { transporte = nodemailer.createTransport({ service: "gmail", auth: { user: c.smtpUser, pass: c.smtpPass } }); transporteKey = k; }
  return transporte;
}
const escH = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function plantilla(titulo, cuerpo, boton, url) {
  return `<div style="background:#09041c;padding:28px 12px;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:0 auto;background:#1a0c3a;border:1px solid #ff3df0;border-radius:18px;padding:26px;color:#f4efff">
    <img src="https://motorolla0875.github.io/piano-game-3/img/logo.png" alt="Piano Game 3" style="height:50px"><h2 style="margin:18px 0 10px;color:#fff">${titulo}</h2>
    <div style="font-size:15px;line-height:1.6;color:#d9cfff">${cuerpo}</div>
    ${boton ? `<p style="margin:22px 0 4px"><a href="${url}" style="display:inline-block;background:#ff3df0;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">${boton}</a></p>` : ""}
    <p style="font-size:12px;color:#8f84b8;margin-top:22px">Piano Game 3 · dmith games</p></div></div>`;
}
function enviarMail(para, asunto, html) {
  const t = mailer(); if (!t || !para) return;
  t.sendMail({ from: `"Piano Game 3" <${cfg().smtpUser}>`, to: para, subject: asunto, html }).catch(e => console.log("mail error", e.message));
}
const TM = {
  es: { okA: "¡Tu disco ya está en Piano Game 3! 🎸", okT: "¡Aprobado!", okC: n => `Escuchamos los temas de <b>${n}</b> y ya están en Piano Game 3, listos para jugar y escuchar. ¡Compartilo con tus seguidores!<br><br>Descargá el juego: <a style="color:#3cf0ff" href="https://apps.apple.com/app/id6853229339">App Store</a> · <a style="color:#3cf0ff" href="https://play.google.com/store/apps/details?id=music.games.piano3">Google Play</a>`,
    noA: "Sobre los temas que mandaste a Piano Game 3", noT: "Esta vez no lo pudimos aprobar", noC: (n, m) => `Escuchamos los temas de <b>${n}</b>, pero esta vez no los pudimos publicar.${m ? `<br><br><b>Motivo:</b> ${m}` : ""}<br><br>Podés corregirlo y volver a mandarlos cuando quieras.`, panel: "Ver mi panel" },
  en: { okA: "Your album is now in Piano Game 3! 🎸", okT: "Approved!", okC: n => `We listened to <b>${n}</b>'s songs and they are now in Piano Game 3, ready to play and listen. Share it with your fans!<br><br>Get the game: <a style="color:#3cf0ff" href="https://apps.apple.com/app/id6853229339">App Store</a> · <a style="color:#3cf0ff" href="https://play.google.com/store/apps/details?id=music.games.piano3">Google Play</a>`,
    noA: "About the songs you sent to Piano Game 3", noT: "We could not approve it this time", noC: (n, m) => `We listened to <b>${n}</b>'s songs, but we could not publish them this time.${m ? `<br><br><b>Reason:</b> ${m}` : ""}<br><br>You can fix it and send them again any time.`, panel: "Open my panel" },
  pt: { okA: "Seu álbum já está no Piano Game 3! 🎸", okT: "Aprovado!", okC: n => `Ouvimos as músicas de <b>${n}</b> e elas já estão no Piano Game 3, prontas para jogar e ouvir. Compartilhe com seus fãs!<br><br>Baixe o jogo: <a style="color:#3cf0ff" href="https://apps.apple.com/app/id6853229339">App Store</a> · <a style="color:#3cf0ff" href="https://play.google.com/store/apps/details?id=music.games.piano3">Google Play</a>`,
    noA: "Sobre as músicas que você enviou ao Piano Game 3", noT: "Desta vez não pudemos aprovar", noC: (n, m) => `Ouvimos as músicas de <b>${n}</b>, mas desta vez não pudemos publicá-las.${m ? `<br><br><b>Motivo:</b> ${m}` : ""}<br><br>Você pode corrigir e enviar de novo quando quiser.`, panel: "Abrir meu painel" }
};
const tm = e => TM[(e.banda && e.banda.idioma) || "es"] || TM.en;
function mailAprobado(e) { const t = tm(e), l = (e.banda.idioma || "es"); enviarMail(e.email, t.okA, plantilla(t.okT, t.okC(escH(e.banda.nombre)), t.panel, "https://dmith.app/bandas/?l=" + l)); }
function mailRechazado(e) { const t = tm(e), l = (e.banda.idioma || "es"); enviarMail(e.email, t.noA, plantilla(t.noT, t.noC(escH(e.banda.nombre), escH(e.motivo)), t.panel, "https://dmith.app/bandas/?l=" + l)); }
function mailAdmin(asunto, cuerpo) { enviarMail(ADMINS().join(","), asunto, plantilla(asunto, cuerpo, "Abrir panel de aprobación", "https://dmith.app/bandas/admin/")); }

// ---------- recibir un envío (multipart) ----------
function recibirEnvio(req, u) {
  return new Promise((ok, no) => {
    const eid = id(8), dir = path.join(PRIV, "envios", eid); fs.mkdirSync(dir, { recursive: true });
    const campos = {}, temas = [], pend = []; let foto = "", tapa = "", fallo = "";
    let bb; try { bb = Busboy({ headers: req.headers, limits: { files: MAX_TEMAS + 2, fileSize: MAX_MP3, fields: 80 } }); } catch (e) { return no(e); }
    bb.on("field", (k, v) => { campos[k] = v; });
    bb.on("file", (k, stream, info) => {
      const mime = (info.mimeType || "").toLowerCase(), nombre = info.filename || "";
      let ext, tipo;
      if (k === "foto" || k === "tapa") { if (!/^image\/(jpeg|png|webp)$/.test(mime)) { stream.resume(); return; } ext = mime.split("/")[1].replace("jpeg", "jpg"); tipo = k; }
      else if (/^tema\d+$/.test(k)) { if (!/audio\/(mpeg|mp3|x-mpeg)|\.mp3$/i.test(mime + " " + nombre)) { stream.resume(); fallo = "mp3"; return; } ext = "mp3"; tipo = "tema"; }
      else { stream.resume(); return; }
      const archivo = (tipo === "tema" ? k : tipo) + "." + ext, dest = path.join(dir, archivo);
      let size = 0, cortado = false;
      stream.on("data", c => { size += c.length; if (tipo !== "tema" && size > MAX_IMG) cortado = true; });
      stream.on("limit", () => { cortado = true; });
      const w = fs.createWriteStream(dest); stream.pipe(w);
      pend.push(new Promise(r => w.on("close", () => {
        if (cortado) { fs.rm(dest, () => {}); fallo = "grande"; return r(); }
        if (tipo === "foto") foto = archivo; else if (tipo === "tapa") tapa = archivo; else temas.push({ k, archivo });
        r();
      })));
    });
    bb.on("error", e => no(e));
    bb.on("close", async () => {
      await Promise.all(pend);
      const borrar = () => fs.rm(dir, { recursive: true, force: true }, () => {});
      if (fallo) { borrar(); return no(new Error(fallo)); }
      if (campos.acepto !== "si") { borrar(); return no(new Error("licencia")); }
      const nombre = limpio(campos.nombre, 60);
      if (!nombre || !temas.length) { borrar(); return no(new Error("faltan")); }
      temas.sort((a, b) => +a.k.slice(4) - +b.k.slice(4));
      const e = {
        id: eid, email: u.email, estado: "revision", creado: Date.now(),
        banda: { nombre, pais: limpio(campos.pais, 40), ciudad: limpio(campos.ciudad, 60), genero: limpio(campos.genero, 40),
          bio: limpio(campos.bio, 900), integrantes: limpio(campos.integrantes, 300), idioma: limpio(campos.idioma, 5),
          redes: Object.fromEntries(["spotify", "youtube", "instagram", "facebook", "soundcloud", "bandcamp", "tiktok", "web"]
            .map(r => [r, limpio(campos["r_" + r], 200)]).filter(([, v]) => /^https?:\/\//i.test(v))) },
        temas: temas.map((t, i) => ({ id: "t" + (i + 1), archivo: t.archivo, titulo: limpio(campos["titulo_" + t.k], 70) || ("Tema " + (i + 1)), explicito: campos["explicito_" + t.k] === "si" })),
        foto, tapa,
        licencia: { version: LICENCIA_V, texto: limpio(campos.licencia_texto, 2000), email: u.email, fecha: new Date().toISOString(), ip: ip(req), agente: limpio(req.headers["user-agent"], 200) },
        para: limpio(campos.para, 20) // id de una banda ya publicada (si manda más temas)
      };
      db.envios[eid] = e; guardar(); ok(e);
      mailAdmin("🎸 Nueva banda para revisar: " + nombre, `<b>${escH(nombre)}</b> (${escH([e.banda.genero, e.banda.ciudad, e.banda.pais].filter(Boolean).join(" · "))}) mandó ${e.temas.length} tema(s).<br>Cuenta: ${escH(u.email)}${e.temas.some(t => t.explicito) ? "<br><b>Ojo: marcó letra explícita.</b>" : ""}`);
    });
    req.pipe(bb);
  });
}

// ---------- publicar (al aprobar): convierte, arma los niveles y lo deja en la lista del juego ----------
function correr(cmd, args) {
  return new Promise(ok => { const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }); let err = ""; p.stderr.on("data", c => err += c); p.on("close", code => ok({ code, err: err.slice(-600) })); p.on("error", e => ok({ code: -1, err: String(e) })); });
}
const publicando = new Set();
async function publicar(e) {
  if (publicando.has(e.id)) return; publicando.add(e.id);
  e.estado = "procesando"; e.error = ""; guardar();
  try {
    const src = path.join(PRIV, "envios", e.id);
    const bid = e.para && db.envios[e.para] ? db.envios[e.para].publicadoId : (e.publicadoId || slug(e.banda.nombre) + "-" + e.id.slice(0, 4));
    const out = path.join(PUB, bid); fs.mkdirSync(out, { recursive: true });
    const img = async (f, nombre, lado) => {
      if (!f) return "";
      const r = await correr("ffmpeg", ["-y", "-nostdin", "-loglevel", "error", "-i", path.join(src, f), "-vf", `scale='min(${lado},iw)':-2`, "-q:v", "4", path.join(out, nombre)]);
      return r.code === 0 ? nombre : "";
    };
    const foto = await img(e.foto, "foto.jpg", 1000), tapa = await img(e.tapa, "tapa.jpg", 700);
    // imagen para que la banda comparta en Instagram (no frena la publicación si falla)
    const base = tapa || foto;
    if (base) { const rc = await correr(PY, [path.join(__dirname, "compartir.py"), path.join(out, base), path.join(out, COMPARTIR), e.banda.nombre, e.banda.idioma || "es"]); e.compartir = rc.code === 0 ? COMPARTIR : ""; }
    for (const t of e.temas) {
      const mp3 = path.join(out, t.id + ".mp3");
      let r = await correr("ffmpeg", ["-y", "-nostdin", "-loglevel", "error", "-i", path.join(src, t.archivo), "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", mp3]);
      if (r.code !== 0) throw new Error("No se pudo convertir \"" + t.titulo + "\": " + r.err);
      const cj = path.join(out, t.id + ".json");
      r = await correr(PY, [path.join(__dirname, "analyze.py"), mp3, cj]);
      if (r.code !== 0) throw new Error("No se pudo armar el nivel de \"" + t.titulo + "\": " + r.err);
      r = await correr(PY, [path.join(__dirname, "guitarra.py"), mp3, cj]);
      if (r.code !== 0) throw new Error("No se pudo armar la guitarra de \"" + t.titulo + "\": " + r.err);
    }
    e.publicadoId = bid; e.estado = "aprobado"; e.revisado = e.revisado || Date.now(); e.publicado = Date.now();
    e.mediaFoto = foto; e.mediaTapa = tapa; guardar(); armarLista();
    if (!e.mailOk) { e.mailOk = true; guardar(); mailAprobado(e); }
  } catch (err) { e.estado = "error"; e.error = String(err.message || err).slice(0, 800); guardar(); mailAdmin("⚠️ Error al publicar " + e.banda.nombre, escH(e.error)); }
  publicando.delete(e.id);
}

// lista pública que lee el juego: todas las bandas aprobadas (los temas de un mismo publicadoId se juntan)
function armarLista() {
  const bandas = {};
  const ap = Object.values(db.envios).filter(e => e.estado === "aprobado" && e.publicadoId).sort((a, b) => a.creado - b.creado);
  for (const e of ap) {
    const bid = e.publicadoId, base = MEDIA_URL + bid + "/";
    const b = bandas[bid] || (bandas[bid] = { id: bid, name: e.banda.nombre, genre: e.banda.genero, city: [e.banda.ciudad, e.banda.pais].filter(Boolean).join(", "),
      bio: { [e.banda.idioma || "es"]: e.banda.bio }, links: e.banda.redes, photo: "", cover: "", songs: [], nueva: e.publicado || e.creado });
    if (!e.para) { b.name = e.banda.nombre; b.genre = e.banda.genero; b.bio = { [e.banda.idioma || "es"]: e.banda.bio }; b.links = e.banda.redes; }
    if (e.mediaFoto) b.photo = base + e.mediaFoto; if (e.mediaTapa) b.cover = base + e.mediaTapa;
    b.nueva = Math.max(b.nueva, e.publicado || 0);
    for (const t of e.temas) {
      if (t.quitado) continue;
      let info = {}; try { const c = JSON.parse(fs.readFileSync(path.join(PUB, bid, t.id + ".json"), "utf8")); info = { dur: c.dur, bpm: c.bpm, phase: c.phase, nps: c.nps }; } catch (x) { continue; }
      b.songs.push(Object.assign({ id: bid + "_" + e.id.slice(0, 4) + "_" + t.id, title: t.titulo, audio: base + t.id + ".mp3", chart: base + t.id + ".json", explicit: !!t.explicito }, info));
    }
  }
  const lista = { v: 1, actualizado: Date.now(), bandas: Object.values(bandas).filter(b => b.songs.length) };
  const tmp = path.join(PUB, "lista.json.tmp"); fs.writeFileSync(tmp, JSON.stringify(lista)); fs.renameSync(tmp, path.join(PUB, "lista.json"));
}

// ---------- servidor ----------
const PRE = "/api/bandas";
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"); const p = url.pathname;
  if (!p.startsWith(PRE)) return json(res, 404, { error: "no" });
  const r = p.slice(PRE.length) || "/";
  try {
    if (r === "/salud") return json(res, 200, { ok: true, envios: Object.keys(db.envios).length });
    if (r === "/config" && req.method === "GET") return json(res, 200, { googleClientId: cfg().googleClientId || "" });

    if (r === "/login" && req.method === "POST") {
      const b = await leerJSON(req); const g = await verificarGoogle(b.credential || "");
      if (!g) return json(res, 401, { error: "login" });
      if (db.bloqueados[g.email]) return json(res, 403, { error: "bloqueado" });
      const u = db.usuarios[g.email] = Object.assign(db.usuarios[g.email] || { creado: Date.now() }, g, { ultimo: Date.now() });
      const t = id(24); db.sesiones[t] = { email: g.email, vence: Date.now() + 30 * 86400000 };
      for (const [k, s] of Object.entries(db.sesiones)) if (s.vence < Date.now()) delete db.sesiones[k];
      guardar();
      return json(res, 200, { ok: true, usuario: { email: u.email, nombre: u.nombre, foto: u.foto, admin: esAdmin(u) } },
        { "Set-Cookie": `bsid=${t}; Path=/api/bandas; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}` });
    }
    if (r === "/salir" && req.method === "POST") { const t = cookies(req).bsid; if (t) { delete db.sesiones[t]; guardar(); } return json(res, 200, { ok: true }, { "Set-Cookie": "bsid=; Path=/api/bandas; Max-Age=0" }); }

    // reportar un tema desde el juego (no hace falta login)
    if (r === "/reportar" && req.method === "POST") {
      const b = await leerJSON(req);
      if (db.reportes.length < 5000) { db.reportes.push({ cancion: limpio(b.cancion, 120), motivo: limpio(b.motivo, 300), fecha: Date.now(), ip: ip(req) }); guardar(); }
      return json(res, 200, { ok: true });
    }
    // contador de partidas y escuchas (lo manda el juego, sin login)
    if (r === "/jugada" && req.method === "POST") {
      const b = await leerJSON(req); const sid = limpio(b.cancion, 120), tipo = b.tipo === "escucha" ? "escuchas" : "partidas";
      const e = Object.values(db.envios).find(x => x.publicadoId && sid.startsWith(x.publicadoId + "_" + x.id.slice(0, 4) + "_"));
      if (e) { const tid = sid.split("_").pop(); e.stats = e.stats || {}; const s = e.stats[tid] = e.stats[tid] || { partidas: 0, escuchas: 0 }; s[tipo]++; guardar(); }
      return json(res, 200, { ok: true });
    }

    const u = usuario(req);
    if (r === "/yo") {
      if (!u) return json(res, 200, { usuario: null });
      const mios = Object.values(db.envios).filter(e => e.email === u.email).sort((a, b) => b.creado - a.creado).map(e => vistaEnvio(e));
      return json(res, 200, { usuario: { email: u.email, nombre: u.nombre, foto: u.foto, admin: esAdmin(u) }, envios: mios });
    }
    if (!u) return json(res, 401, { error: "login" });

    if (r === "/envio" && req.method === "POST") {
      const pendientes = Object.values(db.envios).filter(e => e.email === u.email && e.estado === "revision").length;
      if (pendientes >= 3 && !esAdmin(u)) return json(res, 429, { error: "pendientes" });
      try { const e = await recibirEnvio(req, u); return json(res, 200, { ok: true, envio: vistaEnvio(e) }); }
      catch (err) { return json(res, 400, { error: err.message || "envio" }); }
    }
    // escuchar / ver los archivos de un envío (la banda dueña o el admin)
    let m = r.match(/^\/archivo\/([a-f0-9]{16})\/((tema\d+\.mp3)|(foto|tapa)\.(jpg|png|webp))$/);
    if (m) {
      const e = db.envios[m[1]]; if (!e || (e.email !== u.email && !esAdmin(u))) return json(res, 404, { error: "no" });
      const f = path.join(PRIV, "envios", e.id, m[2]); if (!fs.existsSync(f)) return json(res, 404, { error: "no" });
      const st = fs.statSync(f), type = m[3] ? "audio/mpeg" : "image/" + m[5].replace("jpg", "jpeg");
      const rg = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
      if (rg && m[3]) {
        const a = rg[1] ? +rg[1] : 0, z = rg[2] ? Math.min(+rg[2], st.size - 1) : st.size - 1;
        res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${a}-${z}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": z - a + 1 });
        return fs.createReadStream(f, { start: a, end: z }).pipe(res);
      }
      res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes" }); return fs.createReadStream(f).pipe(res);
    }
    // la banda pide que saquen sus temas
    m = r.match(/^\/quitar\/([a-f0-9]{16})$/);
    if (m && req.method === "POST") {
      const e = db.envios[m[1]]; if (!e || e.email !== u.email) return json(res, 404, { error: "no" });
      e.estado = "quitado"; e.quitadoPor = "banda"; e.revisado = Date.now(); armarLista(); borrarArchivos(e, true); guardar(); return json(res, 200, { ok: true });
    }

    // ---------- panel de Diego ----------
    if (r.startsWith("/admin/")) {
      if (!esAdmin(u)) return json(res, 403, { error: "admin" });
      if (r === "/admin/lista") {
        const todos = Object.values(db.envios).sort((a, b) => b.creado - a.creado).map(e => vistaEnvio(e, true));
        return json(res, 200, { envios: todos, reportes: db.reportes.slice(-200).reverse(), bloqueados: Object.keys(db.bloqueados), mail: !!mailer() });
      }
      const b = await leerJSON(req); const e = db.envios[b.id];
      if (r === "/admin/bloquear") { if (b.email) { db.bloqueados[String(b.email).toLowerCase()] = Date.now(); guardar(); } return json(res, 200, { ok: true }); }
      if (r === "/admin/desbloquear") { delete db.bloqueados[String(b.email || "").toLowerCase()]; guardar(); return json(res, 200, { ok: true }); }
      if (r === "/admin/probar-mail") { mailAdmin("Prueba de mail de Bandas", "Si te llegó este mail, los avisos funcionan. 🎸"); return json(res, 200, { ok: true, configurado: !!mailer() }); }
      if (!e) return json(res, 404, { error: "no" });
      if (r === "/admin/aprobar") { e.revisado = Date.now(); e.motivo = ""; publicar(e); return json(res, 200, { ok: true }); }
      if (r === "/admin/rechazar") { e.estado = "rechazado"; e.motivo = limpio(b.motivo, 500); e.revisado = Date.now(); armarLista(); borrarArchivos(e, true); guardar(); mailRechazado(e); return json(res, 200, { ok: true }); }
      if (r === "/admin/quitar") { e.estado = "quitado"; e.quitadoPor = "admin"; e.motivo = limpio(b.motivo, 500); e.revisado = Date.now(); armarLista(); borrarArchivos(e, true); guardar(); return json(res, 200, { ok: true }); }
    }
    return json(res, 404, { error: "no" });
  } catch (err) { return json(res, 500, { error: "servidor" }); }
}).listen(PORT, "127.0.0.1", () => {
  try { armarLista(); } catch (e) {}
  // envíos quitados o rechazados antes de este cambio: se borran sus archivos ahora
  try { let n = 0; for (const e of Object.values(db.envios)) if ((e.estado === "quitado" || e.estado === "rechazado") && !e.borrado) { borrarArchivos(e, true); n++; } if (n) guardar(); } catch (e) {}
  // si se reinició a mitad de una publicación, la retoma
  for (const e of Object.values(db.envios)) if (e.estado === "procesando") publicar(e);
  // bandas aprobadas sin la imagen para compartir (o con un diseño viejo): se genera ahora
  (async () => { for (const e of Object.values(db.envios)) {
    if (e.estado !== "aprobado" || e.compartir === COMPARTIR || !e.publicadoId) continue;
    const dir = path.join(PUB, e.publicadoId), base = e.mediaTapa || e.mediaFoto; if (!base) continue;
    const viejo = e.compartir;
    const rc = await correr(PY, [path.join(__dirname, "compartir.py"), path.join(dir, base), path.join(dir, COMPARTIR), e.banda.nombre, e.banda.idioma || "es"]);
    if (rc.code === 0) { e.compartir = COMPARTIR; guardar(); if (viejo && viejo !== COMPARTIR) fs.rm(path.join(dir, viejo), () => {}); }
  } })();
  console.log("bandas en", PORT);
});
