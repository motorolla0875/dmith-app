// ===== Anuncios y compra "Quitar anuncios" (solo en la app de Android) =====
// Mientras se juega, a los 3 minutos sale un anuncio de pantalla completa, a los 3 minutos otro,
// y después uno cada 5 minutos. 5 segundos antes aparece un cartelito chiquito con la cuenta regresiva.
// El reloj solo corre con la app abierta y a la vista. Quien compró "Quitar anuncios" no ve ninguno.
// En la web no hay anuncios; con ?anuncios=prueba se simulan para probar.
(function () {
  var ID_INTER = "ca-app-pub-2217401957684585/7074011821";   // AdMob: Brotitos (Android) - Intersticial
  var PRODUCTO = "sinanuncios";                               // producto único de Google Play
  var ESPERAS = [180, 180, 300];                              // segundos: 3 min, 3 min y después siempre 5
  var AVISO = 5;                                              // segundos de cuenta regresiva
  var CLAVE = "brotitos-sinanuncios";

  var k = { es: 0, en: 1, pt: 2 }[window.IDIOMA] || 0;
  var TX = {
    aviso: ["Anuncio en", "Ad in", "Anúncio em"],
    quitar: ["🚫 Quitar anuncios", "🚫 Remove ads", "🚫 Remover anúncios"],
    restaurar: ["Restaurar compra", "Restore purchase", "Restaurar compra"],
    gracias: ["¡Listo! Ya no vas a ver anuncios 🌱", "Done! No more ads 🌱", "Pronto! Sem mais anúncios 🌱"],
    nada: ["No hay compras para restaurar", "No purchases to restore", "Não há compras para restaurar"],
    error: ["No se pudo completar la compra", "The purchase could not be completed", "Não foi possível concluir a compra"],
    sinTienda: ["La tienda no está disponible", "The store is not available", "A loja não está disponível"],
    yaSin: ["✅ Sin anuncios", "✅ No ads", "✅ Sem anúncios"]
  };
  function t(c) { return TX[c][k]; }

  var C = window.Capacitor;
  var nativo = false;
  try { nativo = !!(C && C.isNativePlatform && C.isNativePlatform() && C.getPlatform() === "android"); } catch (e) {}
  var AdMob = nativo && C.Plugins ? C.Plugins.AdMob : null;
  var Tienda = nativo && C.Plugins ? C.Plugins.NativePurchases : null;
  var prueba = /[?&]anuncios=prueba/.test(location.search);
  if (prueba && /[?&]rapido/.test(location.search)) ESPERAS = [8, 8, 12];   // solo para probar

  var sinAnuncios = false;
  try { sinAnuncios = localStorage.getItem(CLAVE) === "1"; } catch (e) {}
  var precio = "";

  // ---------- cartelito de cuenta regresiva ----------
  var css = document.createElement("style");
  css.textContent =
    "#aviso-anuncio{position:fixed;top:calc(8px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:9999;" +
    "background:rgba(0,0,0,.55);color:#fff;font:600 13px/1 system-ui,sans-serif;padding:6px 11px;border-radius:14px;" +
    "pointer-events:none;opacity:0;transition:opacity .25s}#aviso-anuncio.ver{opacity:1}" +
    "#compra-anuncios{display:none;margin-top:10px;text-align:center}#compra-anuncios .btn{margin-top:6px}" +
    "#compra-anuncios a{display:block;margin-top:8px;color:inherit;opacity:.7;font-size:13px;text-decoration:underline;cursor:pointer}" +
    "#ad-prueba{position:fixed;inset:0;z-index:10000;background:#222;color:#fff;display:flex;flex-direction:column;" +
    "align-items:center;justify-content:center;gap:14px;font:600 18px system-ui}#ad-prueba button{font-size:16px;padding:8px 18px}";
  document.head.appendChild(css);
  var aviso = document.createElement("div");
  aviso.id = "aviso-anuncio";
  document.body.appendChild(aviso);

  // ---------- AdMob ----------
  var listo = false, iniciado = null;
  function iniciar() {
    if (!AdMob) return Promise.resolve(false);
    if (iniciado) return iniciado;
    iniciado = (async function () {
      try { var ci = await AdMob.requestConsentInfo(); if (ci && ci.isConsentFormAvailable && ci.status === "REQUIRED") await AdMob.showConsentForm(); } catch (e) {}
      await AdMob.initialize({});
      cargar();
      return true;
    })().catch(function () { iniciado = null; return false; });
    return iniciado;
  }
  function cargar() {
    if (!AdMob || sinAnuncios) return;
    AdMob.prepareInterstitial({ adId: ID_INTER }).then(function () { listo = true; })
      .catch(function () { listo = false; setTimeout(cargar, 45000); });
  }
  // muestra el anuncio; devuelve una promesa que se cumple al cerrarlo
  function mostrar() {
    return new Promise(async function (res) {
      if (prueba && !AdMob) {
        var o = document.createElement("div"); o.id = "ad-prueba";
        o.innerHTML = "<div>Anuncio de prueba</div><button>Cerrar</button>";
        document.body.appendChild(o);
        o.querySelector("button").onclick = function () { o.remove(); res(true); };
        return;
      }
      var fin = false, hs = [];
      function terminar(r) { if (fin) return; fin = true; hs.forEach(function (h) { try { h.remove(); } catch (e) {} }); listo = false; cargar(); res(r); }
      try {
        if (!(await iniciar()) || !listo) { cargar(); return res(false); }
        hs.push(await AdMob.addListener("interstitialAdDismissed", function () { terminar(true); }));
        hs.push(await AdMob.addListener("interstitialAdFailedToShow", function () { terminar(false); }));
        AdMob.showInterstitial().catch(function () { terminar(false); });
      } catch (e) { terminar(false); }
      setTimeout(function () { terminar(false); }, 90000);
    });
  }

  // ---------- reloj: 3 min, 3 min y después cada 5 min (solo con la app a la vista) ----------
  var paso = 0, falta = ESPERAS[0], mostrando = false;
  function activos() { return !sinAnuncios && (!!AdMob || prueba); }
  setInterval(async function () {
    if (!activos() || mostrando || document.hidden) return;
    falta--;
    if (falta > 0 && falta <= AVISO) { aviso.textContent = t("aviso") + " " + falta + "…"; aviso.classList.add("ver"); }
    if (falta > 0) return;
    aviso.classList.remove("ver");
    mostrando = true;
    var ok = await mostrar();
    mostrando = false;
    if (ok) { paso = Math.min(paso + 1, ESPERAS.length - 1); falta = ESPERAS[paso]; }
    else falta = 20;   // si todavía no cargó, se vuelve a intentar en 20 segundos
  }, 1000);
  if (AdMob && !sinAnuncios) iniciar();

  // ---------- compra "Quitar anuncios" (Google Play) ----------
  function activarSinAnuncios(avisar) {
    var antes = sinAnuncios;
    sinAnuncios = true; aviso.classList.remove("ver");
    try { localStorage.setItem(CLAVE, "1"); } catch (e) {}
    pintar();
    if (avisar && !antes) toast(t("gracias"));
  }
  function toast(msg) {
    var d = document.createElement("div");
    d.textContent = msg;
    d.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10001;background:rgba(0,0,0,.75);color:#fff;padding:10px 16px;border-radius:16px;font:600 15px system-ui";
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 3500);
  }
  function tieneLaCompra(lista) {
    return (lista || []).some(function (p) {
      return p && p.productIdentifier === PRODUCTO && (p.purchaseState === undefined || String(p.purchaseState) === "1");
    });
  }
  async function revisarCompras(avisar) {
    if (!Tienda) return false;
    try {
      var r = await Tienda.getPurchases({ productType: "inapp" });
      if (tieneLaCompra(r && r.purchases)) { activarSinAnuncios(avisar); return true; }
    } catch (e) {}
    return false;
  }
  async function comprar() {
    if (prueba && !Tienda) { activarSinAnuncios(true); return; }
    if (!Tienda) { toast(t("sinTienda")); return; }
    try {
      var tr = await Tienda.purchaseProduct({ productIdentifier: PRODUCTO, productType: "inapp", quantity: 1 });
      if (tr && tr.productIdentifier === PRODUCTO) activarSinAnuncios(true);
      else await revisarCompras(true);
    } catch (e) {
      var m = String((e && (e.message || e.code)) || "");
      if (/cancel/i.test(m)) return;
      if (!(await revisarCompras(true))) toast(t("error"));
    }
  }
  async function restaurar() {
    if (!Tienda) { toast(t("sinTienda")); return; }
    try { await Tienda.restorePurchases(); } catch (e) {}
    if (!(await revisarCompras(true))) toast(t("nada"));
  }

  // botones dentro de la ventana "Cómo se juega" (❔)
  var caja = document.createElement("div");
  caja.id = "compra-anuncios";
  caja.innerHTML = '<button class="btn" id="b-quitar-anuncios"></button><a id="b-restaurar"></a>';
  var ref = document.getElementById("reiniciar");
  if (ref && ref.parentNode) ref.parentNode.insertBefore(caja, ref.nextSibling);
  function pintar() {
    if (!(Tienda || prueba)) { caja.style.display = "none"; return; }
    caja.style.display = "block";
    var b = document.getElementById("b-quitar-anuncios"), a = document.getElementById("b-restaurar");
    if (sinAnuncios) { b.textContent = t("yaSin"); b.disabled = true; a.style.display = "none"; }
    else { b.textContent = t("quitar") + (precio ? " · " + precio : ""); b.disabled = false; a.textContent = t("restaurar"); a.style.display = "block"; }
  }
  document.getElementById("b-quitar-anuncios").onclick = comprar;
  document.getElementById("b-restaurar").onclick = restaurar;
  pintar();

  if (Tienda) {
    revisarCompras(false);   // por si ya la compró antes (otro celular o reinstalación)
    Tienda.getProducts({ productIdentifiers: [PRODUCTO], productType: "inapp" }).then(function (r) {
      var p = r && r.products && r.products[0];
      if (p && p.priceString) { precio = p.priceString; pintar(); }
    }).catch(function () {});
  }
})();
