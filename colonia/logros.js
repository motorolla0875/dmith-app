// ===== Logros de Google Play Juegos (solo en la app de Android) =====
// Cada 3 segundos mira cómo va la colonia y desbloquea el logro que corresponda.
// Los logros ganados se guardan en este celular y se vuelven a mandar al iniciar sesión.
(function () {
  var ACH = {
    first: "CgkI8_P40pUQEAIQAw",   // First Sprout: nace un Brotito
    pop25: "CgkI8_P40pUQEAIQBA",   // Little Village: 25 Brotitos
    pop100: "CgkI8_P40pUQEAIQBQ",  // Busy Town: 100 Brotitos
    pop300: "CgkI8_P40pUQEAIQBg",  // Big City: 300 Brotitos
    era1: "CgkI8_P40pUQEAIQBw",    // Brick Age
    era2: "CgkI8_P40pUQEAIQCA",    // Machine Age
    era3: "CgkI8_P40pUQEAIQCQ",    // Electric Age
    era4: "CgkI8_P40pUQEAIQCg",    // Space Age
    squash: "CgkI8_P40pUQEAIQCw",  // Oops!: aplastar un Brotito
    build10: "CgkI8_P40pUQEAIQDA"  // Master Builders: 10 edificios especiales
  };
  var CLAVE = "brotitos-logros";
  var C = window.Capacitor, PG = null;
  try { if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.PlayGames) PG = C.Plugins.PlayGames; } catch (e) {}

  var hechos = {};
  try { hechos = JSON.parse(localStorage.getItem(CLAVE) || "{}") || {}; } catch (e) {}
  function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(hechos)); } catch (e) {} }

  var ok = false, ocupado = false, intentos = 0;
  function revisar(P, pedir) { return (pedir ? P.signIn() : P.check()).then(function (r) { return !!(r && r.signedIn); }).catch(function () { return false; }); }
  function iniciar(pedir) {
    if (!PG || ok || ocupado) return Promise.resolve(ok);
    ocupado = true;
    return revisar(PG, false).then(function (s) { return s || (pedir || intentos === 0 ? revisar(PG, true) : false); }).then(function (s) {
      ocupado = false;
      if (s) { ok = true; Object.keys(hechos).forEach(function (k) { mandar(k); }); }
      else if (++intentos < 8) setTimeout(function () { iniciar(false); }, 4000);
      return ok;
    });
  }
  function mandar(k) { if (PG && ok && ACH[k]) PG.unlockAchievement({ id: ACH[k] }).catch(function () {}); }
  function ganar(k) { if (hechos[k]) return; hechos[k] = 1; guardar(); mandar(k); }

  function mirar() {
    var col = window.__col, E = col && col.E;
    if (!E) return;
    var n = E.bichos ? E.bichos.length : 0;
    if ((E.nacidos || 0) >= 2) ganar("first");
    if (n >= 25) ganar("pop25");
    if (n >= 100) ganar("pop100");
    if (n >= 300) ganar("pop300");
    var era = E.era || 0;
    if (era >= 1) ganar("era1");
    if (era >= 2) ganar("era2");
    if (era >= 3) ganar("era3");
    if (era >= 4) ganar("era4");
    if ((E.explotados || 0) >= 1) ganar("squash");
    if (Object.keys(E.hechos || {}).length >= 10) ganar("build10");
  }
  setInterval(mirar, 3000);

  if (!PG) return;
  // botón de logros (copa dibujada, sin emoji)
  function boton() {
    var esq = document.querySelector(".esquina");
    if (!esq) { setTimeout(boton, 500); return; }
    var b = document.createElement("button");
    b.id = "b-logros";
    b.title = { es: "Logros", en: "Achievements", pt: "Conquistas" }[window.IDIOMA] || "Achievements";
    b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#FFD23F" stroke="#8A5A00" stroke-width="1.2" d="M7 3h10v3h3v2a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 14.6V17h3v3H8v-3h3v-2.4A5 5 0 0 1 8.4 12H8a4 4 0 0 1-4-4V6h3zM6 8a2 2 0 0 0 1 1.7V8zm12 0v1.7A2 2 0 0 0 18 8z"/></svg>';
    b.onclick = function () { iniciar(true).then(function (s) { if (s) PG.showAchievements().catch(function () {}); }); };
    esq.insertBefore(b, esq.firstChild);
  }
  boton();
  setTimeout(function () { iniciar(false); }, 1500);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && !ok) iniciar(false); });
})();
