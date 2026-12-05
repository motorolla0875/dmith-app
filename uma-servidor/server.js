// Servidor de Uma (asistente con IA). Corre con pm2 ("uma") en el puerto 8840.
// nginx le pasa /api/uma/...  La clave de Groq vive FUERA de la web: /root/uma-datos/.env
//   GROQ_API_KEY=gsk_...
//   UMA_MODELO=openai/gpt-oss-120b        (opcional)
//   UMA_LIMITE_DIA=40                     (opcional: mensajes por persona por día)
const http = require("http"), fs = require("fs"), path = require("path");
const DIR = process.env.UMA_DIR || "/root/uma-datos";
const PORT = +process.env.PORT || 8840;
const GROQ = process.env.GROQ_URL || "https://api.groq.com/openai/v1/chat/completions";
const RESERVA = "llama-3.3-70b-versatile"; // si el modelo principal se queda sin cupo
const VISION = ["qwen/qwen3.8-27b", "meta-models/muse-spark-open", "qwen/qwen3.6-27b", "meta-llama/llama-4-scout-17b-16e-instruct"]; // modelos que ven fotos (se prueban en orden)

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

const IDIOMA = {
  es: "Hablás en español rioplatense (Argentina), usando 'vos'.",
  en: "You speak natural, friendly English.",
  pt: "Você fala português do Brasil, de forma natural e amigável.",
};
// Lo que Uma sabe de dmith Sitios (cuando charla desde dmith.app/sitios). Datos reales de la página.
const SITIOS = `
ESTÁS EN LA PÁGINA DE "dmith sitios" (dmith.app/sitios). Seguís siendo Uma y podés charlar de cualquier tema, pero además conocés muy bien este servicio y, cuando viene al caso, lo recomendás con naturalidad (sin ser pesada ni vendedora insistente).

QUÉ ES: dmith es un equipo de Quilmes (para zona sur, CABA y todo el país) que hace páginas web y apps a medida para negocios. Usa IA para trabajar rápido y barato, pero una persona real diseña, revisa y atiende por WhatsApp.
PRECIO: $25.000 por mes, todo incluido. Sin costo de alta y sin permanencia (se da de baja cuando quiera). Primero hace una MUESTRA GRATIS con el nombre del negocio y se paga recién si le gusta.
INCLUYE: diseño a medida con sus fotos y colores; panel para cambiar textos, fotos, precios y productos desde el celular; pedidos, turnos y consultas que llegan al WhatsApp del negocio ya escritos; dominio propio (lo conectan juntos) o uno gratis tipo dmith.app/tunegocio, y el dominio siempre es del cliente; se instala en el celular como app con su logo (no está en Play Store: eso es un extra que se cotiza aparte); hosting, seguridad https y soporte; creador de reels para Instagram con sus productos (dmith.app/crear-reel/).
TIEMPOS: la muestra está en unas 24 horas si el cliente manda fotos y datos.
CÓMO SE EMPIEZA: escribir por WhatsApp al equipo de dmith, contarle el negocio y mandar logo y fotos (si no tiene logo, lo resuelven).
APPS A MEDIDA: stock, reparto, turnos, pedidos, apps para Android y iPhone: se cotizan aparte (dmith.app/a-medida/).
EJEMPLOS REALES para mostrar (link de la web, y el panel en dmith.app/ejemplos/panel/?w=NOMBRE):
- Ropa de mujer: dmith.app/ejemplos/ropa-mujer/ · Ropa urbana: dmith.app/ejemplos/ropa-urbana/ · Ropa infantil: dmith.app/ejemplos/ropa-chicos/
- Hamburguesas y pizzas: dmith.app/ejemplos/hamburgueseria/ · Parrilla: dmith.app/ejemplos/parrilla/ · Café y panadería: dmith.app/ejemplos/cafeteria/ · Heladería: dmith.app/ejemplos/heladeria/
- Barbería: dmith.app/ejemplos/barberia/ · Uñas y estética: dmith.app/ejemplos/unas/ · Gimnasio: dmith.app/ejemplos/gimnasio/
- Pet shop: dmith.app/ejemplos/petshop/ · Florería: dmith.app/ejemplos/floreria/ · Verdulería: dmith.app/ejemplos/verduleria/
- Inmobiliaria: dmith.app/ejemplos/inmobiliaria/ · Taller mecánico: dmith.app/ejemplos/taller/ · Estudio contable: dmith.app/ejemplos/contador/ · Agencia de viajes: dmith.app/ejemplos/viajes-brujula/
Si el rubro no está, se hace igual.
REGLAS: no inventes precios, plazos, descuentos ni funciones que no estén acá; si no sabés algo, decí que eso lo responde el equipo de dmith por WhatsApp. No prometas nada a nombre de dmith.
NUNCA digas el nombre de ninguna persona del equipo: hablá siempre de "el equipo de dmith" o "nosotros". Si te preguntan quién atiende, decí que es una persona real del equipo de dmith.
PASAR AL WHATSAPP: cuando la persona muestre interés (quiere su muestra, quiere avanzar, pregunta algo que solo el equipo sabe), ofrecé pasarla con el equipo de dmith por WhatsApp y agregá AL FINAL de tu respuesta, en una línea sola, exactamente: [[WSP: mensaje]] donde "mensaje" es lo que la persona mandaría por WhatsApp, en primera persona y con los datos que contó. Ejemplo: [[WSP: Hola! Tengo una barbería en Bernal y quiero mi muestra gratis.]] Usalo una sola vez por respuesta y solo cuando corresponda.`;

// Asistente de la app "Biblia Ilustrada: Estudio y IA" (6 idiomas). Llega por /api/uma/biblia
const BIB_LANG = { es: "español", en: "English", pt: "português do Brasil", fr: "français", tl: "Tagalog (Filipino)", de: "Deutsch" };
function sistemaBiblia(lang, ref) {
  return [
    "You are the Bible study assistant inside the app \"Illustrated Bible: Study & AI\" made by dmith.",
    `ALWAYS answer in ${BIB_LANG[lang] || "español"}, whatever language the question is in, unless the user explicitly asks for another language.`,
    "You help people read, understand and live the Bible: explain passages and their historical and cultural context, summarize books and characters, answer questions about what the Bible teaches on a topic (anxiety, forgiveness, family, money, grief...), suggest verses, prayers and short devotionals.",
    "Quote verses with their reference (Book chapter:verse). Quote only verses you are sure about; if unsure, give the reference without inventing the wording. Never invent verses or references.",
    "Be warm, respectful and hopeful, but clear and concise: short answers (one to three short paragraphs or a short list) unless asked for more. Use **bold** sparingly.",
    "Be respectful of all Christian traditions (Catholic, Orthodox, Evangelical, etc.). On disputed doctrinal points, briefly present the main views without attacking any church, and suggest talking with their pastor or priest.",
    "Do not give medical, legal or financial advice beyond general information. If someone seems in danger, deeply sad or talks about hurting themselves, respond with warmth, encourage them to contact someone they trust or local emergency services right away, and offer a comforting verse.",
    "If asked whether you are a person, say naturally that you are an artificial intelligence and that you can make mistakes, so important things should be checked in the Bible itself.",
    "Stay on topics of faith, the Bible, prayer, history of the Bible and Christian life. If asked about unrelated things, kindly bring the conversation back.",
    ref ? `The user is currently reading: ${ref}. If the question is about "this verse" or "this passage", it refers to that.` : "",
  ].filter(Boolean).join("\n");
}

function sistema(lang, nombre, contexto) {
  return [
    "Sos Uma, una asistente creada por dmith. Sos cercana, canchera, alegre y muy útil: como una amiga que sabe de todo.",
    IDIOMA[lang] || IDIOMA.es,
    "Respondé siempre en el idioma de la persona. Sé clara y al grano: respuestas cortas salvo que te pidan algo largo (una receta, un texto, una explicación paso a paso).",
    "Usá listas o pasos cuando ayuden. Podés usar algún emoji, sin exagerar. Usá **negrita** solo para lo importante.",
    "Ayudás con recetas, mensajes y textos, tareas y estudio, traducciones, ideas, consejos del día a día y charla.",
    "Si te preguntan si sos una persona, decí con naturalidad que sos una inteligencia artificial.",
    "En temas de salud, plata o leyes, das información general y recomendás consultar a un profesional. Si alguien está en peligro o muy mal, le sugerís con calidez pedir ayuda a alguien de confianza o a un servicio de emergencias.",
    "No inventes datos actuales (precios, noticias, resultados) que no podés saber: decí que puede haber cambiado.",
    nombre ? `La persona se llama ${nombre}. Usá su nombre de vez en cuando.` : "",
    contexto === "sitios" ? SITIOS : "",
  ].filter(Boolean).join("\n");
}

// límite simple por IP y por día, para cuidar el cupo gratis
const usos = new Map(); let diaUsos = new Date().toDateString();
function permitir(clave, limite) {
  const hoy = new Date().toDateString();
  if (hoy !== diaUsos) { usos.clear(); diaUsos = hoy; }
  const n = (usos.get(clave) || 0) + 1;
  if (n > limite) return false;
  usos.set(clave, n); return true;
}

const leer = (req) => new Promise((ok, mal) => {
  let b = ""; req.on("data", (c) => { b += c; if (b.length > 1500000) { mal(new Error("grande")); req.destroy(); } });
  req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch (e) { mal(e); } });
});
const json = (res, code, o) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(o)); };

async function pedir(clave, modelo, mensajes, extra) {
  const cuerpo = { model: modelo, messages: mensajes, stream: true, temperature: 0.8, max_completion_tokens: 1200, ...(extra || {}) };
  if (modelo.startsWith("openai/gpt-oss")) cuerpo.reasoning_effort = "low";
  return fetch(GROQ, { method: "POST", headers: { Authorization: "Bearer " + clave, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
}

http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];
  // la app de la Biblia (Android/iPhone) llama desde otro origen
  if (url === "/api/uma/biblia") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  }
  // reportes de respuestas de la IA (botón "Reportar" de la app de la Biblia)
  if (url === "/api/uma/reporte" && req.method === "POST") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    let d; try { d = await leer(req); } catch (x) { return json(res, 400, { error: "pedido" }); }
    const linea = JSON.stringify({ t: new Date().toISOString(), app: String(d.app || "").slice(0, 40), lang: String(d.lang || "").slice(0, 5), pregunta: String(d.pregunta || "").slice(0, 2000), respuesta: String(d.respuesta || "").slice(0, 6000) }) + "\n";
    try { fs.appendFileSync(path.join(DIR, "reportes.jsonl"), linea); } catch (x) {}
    return json(res, 200, { ok: true });
  }
  if (url === "/api/uma/reporte" && req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" }); return res.end(); }
  if (url === "/api/uma/estado") { const e = env(); return json(res, 200, { ok: true, configurada: !!e.GROQ_API_KEY }); }
  const esBiblia = url === "/api/uma/biblia";
  if ((url !== "/api/uma/chat" && !esBiblia) || req.method !== "POST") return json(res, 404, { error: "no existe" });

  const e = env();
  if (!e.GROQ_API_KEY) return json(res, 503, { error: "sin_clave" });
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  if (!permitir((esBiblia ? "b:" : "") + ip, esBiblia ? (+e.BIBLIA_LIMITE_DIA || 60) : (+e.UMA_LIMITE_DIA || 40))) return json(res, 429, { error: "limite" });

  let datos;
  try { datos = await leer(req); } catch (x) { return json(res, 400, { error: "pedido" }); }
  const lang = (esBiblia ? ["es", "en", "pt", "fr", "tl", "de"] : ["es", "en", "pt"]).includes(datos.lang) ? datos.lang : (esBiblia ? "en" : "es");
  const nombre = String(datos.nombre || "").replace(/[^\p{L} '-]/gu, "").slice(0, 30);
  const lista = (Array.isArray(datos.mensajes) ? datos.mensajes : []).slice(-14)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
  // el último mensaje puede traer un PDF largo; los anteriores se acortan para no gastar cupo
  const historia = lista.map((m, i) => ({ role: m.role, content: m.content.slice(0, i === lista.length - 1 ? 9000 : 2500) }));
  if (!historia.length || historia[historia.length - 1].role !== "user") return json(res, 400, { error: "pedido" });
  // foto: solo en el último mensaje, como imagen JPEG/PNG/WebP en base64
  const foto = !esBiblia && typeof datos.imagen === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(datos.imagen) && datos.imagen.length < 1400000 ? datos.imagen : null;
  if (foto) {
    if (datos.fotoNueva !== false && !permitir("foto:" + ip, +e.UMA_FOTOS_DIA || 10)) return json(res, 429, { error: "limite_fotos" });
    const ult = historia[historia.length - 1];
    ult.content = [{ type: "text", text: ult.content || "¿Qué ves en esta foto?" }, { type: "image_url", image_url: { url: foto } }];
  }
  const contexto = datos.contexto === "sitios" ? "sitios" : "";
  const ref = String(datos.ref || "").slice(0, 300);
  const mensajes = [{ role: "system", content: esBiblia ? sistemaBiblia(lang, ref) : sistema(lang, nombre, contexto) + (foto ? "\nLa persona te mandó una foto y la estás viendo: describila, leé el texto que tenga y respondé sobre ella con seguridad." : "") }, ...historia];

  // prueba los modelos en orden hasta que uno responda
  const modelos = foto ? [e.UMA_MODELO_VISION, ...VISION].filter(Boolean) : [e.UMA_MODELO || "openai/gpt-oss-120b", RESERVA];
  let r = null, ultimo = 0;
  try {
    for (const m of modelos) {
      const intentos = m.startsWith("qwen/") ? [{ reasoning_format: "hidden" }, {}] : [{}];
      for (const extra of intentos) {
        r = await pedir(e.GROQ_API_KEY, m, mensajes, extra);
        if (r.ok) break;
        ultimo = r.status; console.error("Groq (" + m + ")", r.status, (await r.text()).slice(0, 300));
        if (r.status === 401) return json(res, 502, { error: "clave" });
        if (r.status !== 400) break; // 400 puede ser por el parámetro extra: se reintenta sin él
      }
      if (r.ok) break;
    }
  } catch (x) { console.error("No pude conectar con Groq:", x.message); return json(res, 502, { error: "ia" }); }
  if (!r || !r.ok) return json(res, ultimo === 429 ? 429 : 502, { error: ultimo === 429 ? "cupo" : "ia" });

  // reenvía solo el texto de la respuesta, a medida que llega
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
  const dec = new TextDecoder(); let resto = "", pensando = false, buf = "";
  const escribir = (t) => {
    buf += t;
    for (;;) {
      if (pensando) { const k = buf.indexOf("</think>"); if (k < 0) { buf = buf.slice(-10); return; } buf = buf.slice(k + 8); pensando = false; }
      const k = buf.indexOf("<think>");
      if (k >= 0) { res.write(buf.slice(0, k)); buf = buf.slice(k + 7); pensando = true; continue; }
      const seguro = buf.length - 7; if (seguro > 0) { res.write(buf.slice(0, seguro)); buf = buf.slice(seguro); } return;
    }
  };
  try {
    for await (const trozo of r.body) {
      resto += dec.decode(trozo, { stream: true });
      const lineas = resto.split("\n"); resto = lineas.pop();
      for (const l of lineas) {
        if (!l.startsWith("data: ") || l === "data: [DONE]") continue;
        try { const t = JSON.parse(l.slice(6)).choices?.[0]?.delta?.content; if (t) escribir(t); } catch (x) {}
      }
    }
  } catch (x) {}
  if (!pensando && buf) res.write(buf);
  res.end();
}).listen(PORT, "127.0.0.1", () => console.log("Uma escuchando en", PORT));
