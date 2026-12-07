// bandeja.js — Pantalla «Mails» (v10.2): los mails de facturación de la cuenta de Gmail del puente (acción «mails»,
// puente v8). Solo se leen: la página no manda, borra ni archiva mails.
//   · Lista de conversaciones (las de Cook Master, Grupo L y las que hablan de OC, facturas, remitos, recepciones…),
//     con filtros (sin leer, para responder, por cliente), buscador y cuántos días para atrás.
//   · Al abrir una conversación: cada mail con lo nuevo arriba y lo citado plegado, los adjuntos (se abren desde el
//     puente) y botones para ir a la OC y período de la página. Abrirla la marca como leída en Gmail.
//   · Para la pantalla «Factura»: Bandeja.seccion(u) arma la lista de los mails de esa OC y período.
// Los mails quedan solo en la memoria de la página (no se guardan en el dispositivo).
(() => {
  "use strict";
  const A = window.App, Co = window.Correos, P = window.Period, $ = (id) => document.getElementById(id);
  const esc = A.esc, ICON = (n) => '<svg class="i"><use href="#i-' + n + '"/></svg>';
  const Dt = () => window.Datos;
  const VIEJA = 5 * 60000;                                    // se vuelve a leer Gmail al entrar si pasaron 5 minutos
  const MAX_ADJ = 15 * 1024 * 1024;                           // como en el puente
  const state = { at: 0, cuenta: "", dominios: null, crudos: [], hilos: [], mas: false, siguiente: 0, busy: false, error: "", buscado: "" };
  let dias = 60, vista = "todos", cliente = "todos", q = "", sel = "", listaY = 0;
  const abiertos = new Set();                                 // mails viejos que se desplegaron
  const adjCache = new Map();                                 // "idMail|i" → {url, nombre, tipo}
  const leyendo = new Set(), noSeMarco = new Set();           // conversaciones que se están marcando como leídas / que fallaron
  let recargar = false;                                       // se cambió algo mientras se leía: volver a leer al terminar
  const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
  const ancho = () => window.matchMedia && matchMedia("(min-width: 900px)").matches;

  // ================================================================ datos
  function analizar() {
    let units = [];
    try { units = Dt().units(); } catch (e) { units = []; }
    state.hilos = Co.analizarTodos(state.crudos, { dominios: state.dominios || Co.DOMINIOS, units, cuenta: state.cuenta });
  }
  // opts: {siVieja (ms), mas (traer los siguientes), buscar (palabras: busca en Gmail en el último año)}
  async function cargar(opts) {
    opts = opts || {};
    if (!A.bridgeReady()) return;
    if (state.busy) { if (opts.forzar) recargar = true; return; }
    if (opts.siVieja && (state.error === "puente" || (state.at && Date.now() - state.at < opts.siVieja))) return;
    state.busy = true; render();
    try {
      const buscar = opts.mas ? state.buscado : (opts.buscar || "");
      const r = await window.Puente.call({ action: "mails", dias: buscar ? 365 : dias, max: 40, desde: opts.mas ? state.siguiente : 0, buscar }, 150000);
      if (!Array.isArray(r.hilos)) throw new Error("El puente es de una versión anterior");
      state.cuenta = r.cuenta || state.cuenta; state.dominios = r.clientes || state.dominios;
      if (opts.mas) { const ya = new Set(state.crudos.map((h) => h.id)); state.crudos = state.crudos.concat(r.hilos.filter((h) => !ya.has(h.id))); }
      else state.crudos = r.hilos;
      state.buscado = buscar; state.mas = !!r.mas; state.siguiente = r.siguiente || 0; state.at = Date.now(); state.error = "";
      analizar();
    } catch (e) {
      state.error = /versi[oó]n anterior/i.test(e.message || "") ? "puente" : (e.message || String(e));
    } finally {
      state.busy = false; render(); A.emit("correos");
      if (recargar) { recargar = false; cargar(); }
    }
  }
  // Marca como leída en Gmail la conversación abierta (como cualquier programa de correo)
  async function marcarLeido(h) {
    if (!h.sinLeer || leyendo.has(h.id) || noSeMarco.has(h.id)) return;
    leyendo.add(h.id);
    try {
      await window.Puente.call({ action: "mailLeido", mensaje: h.mensajes[0].id }, 60000);
      const c = state.crudos.find((x) => x.id === h.id);
      if (c) { c.sinLeer = false; (c.mensajes || []).forEach((m) => { m.sinLeer = false; }); }
      analizar(); render(); A.emit("correos");
    } catch (e) { noSeMarco.add(h.id); console.warn("No se pudo marcar como leído:", e); }
    finally { leyendo.delete(h.id); }
  }
  const sinLeer = () => state.hilos.filter((h) => h.sinLeer).length;
  const porResponder = () => state.hilos.filter((h) => h.estado === "responder").length;

  // ================================================================ lista
  const CLI = { cookmaster: ["cm", "CM", "Cook Master"], grupol: ["gl", "GL", "Grupo L"] };
  function cliBadge(h, big) {
    const c = CLI[h.cliente] || (h.interno ? ["lag", "LAG", "Interno (LAG)"] : ["otro", "@", "Otro"]);
    return '<span class="cli ' + c[0] + (big ? " big-cli" : "") + '" title="' + esc(c[2]) + '">' + c[1] + "</span>";
  }
  const personas = (h) => h.personas.slice(0, 3).map((p) => (p === "yo" ? "Vos" : p)).join(", ") + (h.personas.length > 3 ? "…" : "");
  function estadoTag(h) {
    if (h.estado === "responder") return '<span class="tag warn">' + ICON("reply") + "Para responder</span>";
    if (h.estado === "enviado") return '<span class="tag">Enviado</span>';
    return "";
  }
  function filtrados() {
    let hs = state.hilos;
    if (vista === "sinleer") hs = hs.filter((h) => h.sinLeer);
    else if (vista === "responder") hs = hs.filter((h) => h.estado === "responder");
    if (cliente === "otros") hs = hs.filter((h) => !CLI[h.cliente]);
    else if (cliente !== "todos") hs = hs.filter((h) => h.cliente === cliente);
    return Co.buscar(hs, q);
  }
  function item(h) {
    const tags = estadoTag(h) + h.ocs.slice(0, 3).map((o) => '<span class="tag wine">OC ' + esc(o.numero) + "</span>").join("") +
      h.tipos.slice(0, 3).map((t) => '<span class="tag ' + t.cls + '">' + esc(t.label) + "</span>").join("") +
      (h.adjuntos ? '<span class="ml-clip" title="' + h.adjuntos + ' adjunto(s)">' + ICON("clip") + h.adjuntos + "</span>" : "");
    return '<a class="ml-item' + (h.sinLeer ? " unread" : "") + (h.id === sel ? " sel" : "") + '" href="#correos/' + encodeURIComponent(h.id) + '"' + (h.id === sel ? ' aria-current="true"' : "") + ">" + cliBadge(h) +
      '<div class="ml-main"><div class="ml-top"><span class="ml-who">' + esc(personas(h)) + (h.n > 1 ? " <small>" + h.n + "</small>" : "") + '</span><time datetime="' + new Date(h.fecha).toISOString() + '">' + esc(Co.fechaCorta(h.fecha)) + "</time></div>" +
      '<div class="ml-subj">' + esc(h.asunto) + '</div><div class="ml-snip">' + esc(h.resumen || "(sin texto)") + "</div>" + (tags ? '<div class="ml-tags">' + tags + "</div>" : "") + "</div></a>";
  }
  function vacio(titulo, sub, boton) {
    return '<div class="empty mail-empty">' + ICON("mail").replace('class="i"', 'class="i big"') + "<p>" + esc(titulo) + "</p>" + (sub ? "<small>" + esc(sub) + "</small>" : "") + (boton || "") + "</div>";
  }
  function renderLista() {
    const box = $("mailList");
    if (!A.bridgeReady()) { box.innerHTML = vacio("Falta conectar Google.", "En Ajustes poné la dirección y la clave del puente de Google (INSTRUCCIONES-PUENTE.txt).", '<button type="button" class="btn primary js-ajustes">Configurar el puente</button>'); return; }
    if (state.error === "puente") { box.innerHTML = vacio("Hay que actualizar el puente de Google.", "Para leer los mails la página necesita el puente versión 8 (INSTRUCCIONES-PUENTE.txt)."); return; }
    if (!state.at) { box.innerHTML = state.busy ? '<div class="mail-loading"><span class="spin"></span>Leyendo los mails de Gmail…</div>' : vacio("Todavía no se leyeron los mails.", state.error ? "No se pudo leer Gmail: " + state.error : "", '<button type="button" class="btn primary js-cargar">Leer los mails</button>'); return; }
    const hs = filtrados();
    let h = "";
    if (state.buscado) h += '<div class="ml-banner">' + ICON("search") + "<span>Resultados de Gmail para «" + esc(state.buscado) + "» (último año)</span>" + '<button type="button" class="btn ghost small js-volver">Volver a la bandeja</button></div>';
    if (!hs.length) {
      const t = q ? "No hay mails con «" + q + "»." : vista === "sinleer" ? "No hay mails sin leer ✔" : vista === "responder" ? "No hay mails para responder ✔" : "No hay mails de facturación en estos días.";
      h += vacio(t, q && !state.buscado ? "Se buscó en los mails de los últimos " + dias + " días." : "", "");
    } else h += hs.map(item).join("");
    if (q && !state.buscado) h += '<button type="button" class="btn soft small ml-more js-buscar">' + ICON("search") + "Buscar «" + esc(q) + "» en Gmail (último año)</button>";
    if (state.mas && !q) h += '<button type="button" class="btn ghost small ml-more js-mas"' + (state.busy ? " disabled" : "") + ">Ver mails más viejos</button>";
    box.innerHTML = h;
  }

  // ================================================================ una conversación
  // Texto de un mail, con los enlaces que se pueden tocar
  function textoHtml(s) {
    return esc(s).replace(/https?:\/\/[^\s<>"']+/g, (u) => {
      const t = (/[.,;:)\]]+$/.exec(u) || [""])[0], url = t ? u.slice(0, -t.length) : u;
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + (url.length > 70 ? url.slice(0, 67) + "…" : url) + "</a>" + t;
    });
  }
  const iniciales = (d) => { const n = Co.nombreDe(d).replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ ]/g, " ").trim().split(/\s+/); return ((n[0] || "?")[0] + (n.length > 1 ? n[n.length - 1][0] : "")).toUpperCase(); };
  const quien = (ds) => ds.map((d) => '<span title="' + esc(d.email) + '">' + esc(Co.nombreDe(d)) + "</span>").join(", ");
  function adjuntosHtml(m) {
    const as = m.adjuntos.filter((a) => !a.firma);
    if (!as.length) return "";
    return '<div class="msg-adj">' + as.map((a) => {
      const grande = (a.tam || 0) > MAX_ADJ, f = a.factura;
      const info = Co.tamano(a.tam) + (f ? " · " + f.label + " " + f.short : "") + (grande ? " · abrilo en Gmail" : "");
      return '<button type="button" class="adj' + (f ? " fact" : "") + '" data-msg="' + esc(m.id) + '" data-i="' + a.i + '"' + (grande ? " disabled" : "") + ">" + ICON(f ? "receipt" : "file") +
        '<span class="adj-txt"><span class="adj-n">' + esc(a.nombre) + "</span><small>" + esc(info) + "</small></span></button>";
    }).join("") + "</div>";
  }
  function mensajeHtml(m, h, i) {
    const ultimo = i === h.mensajes.length - 1, plegado = !ultimo && !(m.sinLeer && !m.enviado) && !abiertos.has(m.id);
    const de = m.enviado ? "Vos" : Co.nombreDe(m.deDir);
    const head = '<button type="button" class="msg-head" data-msg-toggle="' + esc(m.id) + '" aria-expanded="' + !plegado + '"><span class="avatar' + (m.enviado ? " yo" : "") + '">' + esc(m.enviado ? "Yo" : iniciales(m.deDir)) + "</span>" +
      '<span class="msg-who"><b>' + esc(de) + "</b>" + (m.deDir.email ? " <small>" + esc(m.deDir.email) + "</small>" : "") +
      (plegado ? '<span class="msg-snip">' + esc(m.resumen) + "</span>" : '<span class="msg-to">para ' + quien(m.paraDirs) + (m.ccDirs.length ? " · cc " + quien(m.ccDirs) : "") + "</span>") + "</span>" +
      "<time>" + esc(Co.fechaLarga(m.fecha)) + "</time></button>";
    if (plegado) return '<article class="msg plegado">' + head + "</article>";
    return '<article class="msg' + (m.sinLeer && !m.enviado ? " nuevo" : "") + '">' + head +
      '<div class="msg-txt">' + (m.limpio.nuevo ? textoHtml(m.limpio.nuevo) : '<span class="hint">(sin texto)</span>') + "</div>" +
      (m.cortado ? '<p class="hint">El mail sigue: miralo completo en Gmail.</p>' : "") +
      (m.limpio.citado ? '<details class="msg-cita"><summary>Ver lo anterior</summary><div class="msg-txt">' + textoHtml(m.limpio.citado) + "</div></details>" : "") +
      adjuntosHtml(m) + "</article>";
  }
  // Botones a la OC y período de la página
  function ocLinks(h) {
    let units = [];
    try { units = Dt().units(); } catch (e) { units = []; }
    const byKey = new Map(units.map((u) => [u.key, u]));
    return h.ocs.map((o) => {
      let us = o.unidades.map((k) => byKey.get(k)).filter(Boolean);
      if (!us.length && o.conocida) {                                         // sin período claro: el último de esa OC
        const deOc = units.filter((u) => P.cleanOc(u.oc.numero) === o.numero && u.started);
        if (deOc.length) us = [deOc.find((u) => window.Flujo.esActual(u, new Date())) || deOc[deOc.length - 1]];
      }
      if (!us.length) return '<span class="tag wine" title="Esa OC no está en los meses leídos de Drive">OC ' + esc(o.numero) + "</span>";
      return us.map((u) => '<button type="button" class="btn soft small" data-go="factura" data-unit="' + esc(u.key) + '">OC ' + esc(o.numero) + " · " + esc(P.text(u.periodo) + "/" + u.periodo.month) +
        (u.progreso && u.progreso.completa ? " ✔" : "") + ICON("arrow") + "</button>").join("");
    }).join("");
  }
  const gmailUrl = (h) => "https://mail.google.com/mail/" + (state.cuenta ? "?authuser=" + encodeURIComponent(state.cuenta) : "") + (h ? "#all/" + encodeURIComponent(h.id) : "");
  function renderHilo() {
    const box = $("mailRead"), h = state.hilos.find((x) => x.id === sel);
    if (!sel) {
      box.innerHTML = !state.at ? "" : '<div class="empty mail-empty">' + ICON("mail").replace('class="i"', 'class="i big"') + "<p>Elegí un mail de la lista para leerlo.</p><small>" +
        esc(sinLeer() + (sinLeer() === 1 ? " conversación sin leer" : " conversaciones sin leer") + " · " + porResponder() + " para responder") + "</small></div>";
      return;
    }
    if (!h) {
      box.innerHTML = state.busy && !state.at ? '<div class="mail-loading"><span class="spin"></span>Leyendo los mails de Gmail…</div>'
        : vacio("No encontré esa conversación.", "Puede ser de hace más de " + dias + " días o no ser de facturación.", '<a class="btn secondary" href="#correos">' + ICON("left") + "Volver a la lista</a>");
      return;
    }
    const tipos = h.tipos.map((t) => '<span class="tag ' + t.cls + '">' + esc(t.label) + "</span>").join("");
    box.innerHTML = '<div class="mr-head">' + cliBadge(h, true) + '<div class="mr-tit"><h2>' + esc(h.asunto) + "</h2>" +
      '<p class="hint">' + esc(h.n + (h.n === 1 ? " mail" : " mails") + " · " + (CLI[h.cliente] ? CLI[h.cliente][2] : h.interno ? "Interno (LAG)" : "Otro") + (h.rango ? " · período " + h.rango.desde.d + "/" + h.rango.desde.m + " al " + h.rango.hasta.d + "/" + h.rango.hasta.m : "")) + "</p></div>" +
      '<a class="btn ghost small mr-gmail" href="' + esc(gmailUrl(h)) + '" target="_blank" rel="noopener">' + ICON("external") + '<span class="hide-sm">Abrir en Gmail</span></a></div>' +
      ((h.ocs.length || tipos || h.estado === "responder") ? '<div class="mr-links">' + estadoTag(h) + ocLinks(h) + tipos + "</div>" : "") +
      '<div class="msgs">' + h.mensajes.map((m, i) => mensajeHtml(m, h, i)).join("") + "</div>" +
      (h.estado === "responder" ? '<p class="hint mr-pie">Para responder, abrilo en Gmail (la página solo lee los mails).</p>' : "");
    if (h.sinLeer) setTimeout(() => { const x = state.hilos.find((y) => y.id === sel); if (x && x.sinLeer && A.current() === "correos") marcarLeido(x); }, 1200);
  }

  // ================================================================ pantalla
  function renderTop() {
    const tot = state.hilos.length, nl = sinLeer(), pr = porResponder();
    let sum;
    if (!A.bridgeReady()) sum = "Configurá el puente a Google (Ajustes) para leer los mails.";
    else if (state.busy && !state.at) sum = "Leyendo los mails de Gmail…";
    else if (state.error === "puente") sum = "El puente de Google es de una versión anterior.";
    else if (!state.at) sum = state.error ? "No se pudo leer Gmail: " + state.error : "Tocá «Actualizar» para leer los mails.";
    else sum = (state.cuenta ? state.cuenta + " · " : "") + tot + (tot === 1 ? " conversación" : " conversaciones") + (state.buscado ? " encontradas" : " de los últimos " + dias + " días") +
      " · " + nl + " sin leer · " + pr + " para responder · " + (state.busy ? "actualizando…" : "leídos a las " + hhmm(state.at));
    $("mailSummary").textContent = sum;
    const av = $("mailAviso");
    av.hidden = !(A.bridgeReady() && state.error);
    av.textContent = state.error === "puente" ? "Para ver los mails de facturación hay que actualizar el puente de Google a la versión 8 (INSTRUCCIONES-PUENTE.txt, «Actualizar el puente que ya tenés»). Lo demás de la página sigue funcionando."
      : "No se pudo leer Gmail: " + state.error + (state.at ? ". Se muestra lo de la última lectura." : "");
    const b = $("mailSync");
    b.classList.toggle("is-busy", state.busy); b.disabled = state.busy;
    b.lastElementChild.textContent = state.busy ? "Leyendo…" : "Actualizar";
    $("mailGmail").href = gmailUrl(null);
    $("mailPanes").classList.toggle("con-hilo", !!sel);
    $("vCorreos").classList.toggle("con-hilo", !!sel);
  }
  function badge() {
    const n = sinLeer(), el = $("mailCnt");
    el.hidden = !n; el.textContent = n > 99 ? "99+" : String(n);
    el.parentElement.title = n ? n + (n === 1 ? " mail de facturación sin leer" : " mails de facturación sin leer") : "Mails de facturación";
  }
  function render() {
    badge();
    if (A.current() !== "correos") return;
    renderTop(); renderLista(); renderHilo();
  }

  // ---------------------------------------------------------------- adjuntos
  async function abrirAdjunto(btn) {
    const mid = btn.dataset.msg, i = Number(btn.dataset.i), k = mid + "|" + i;
    const h = state.hilos.find((x) => x.mensajes.some((m) => m.id === mid));
    const a = h && h.mensajes.find((m) => m.id === mid).adjuntos.find((x) => x.i === i);
    const ver = a && /^(application\/pdf|image\/|text\/plain)/i.test(a.tipo || "");
    // La pestaña se abre ya: si se abre después de esperar al puente, el navegador la bloquea
    const w = ver ? window.open("", "_blank") : null;
    if (w) { try { w.document.title = a.nombre; w.document.body.innerHTML = '<p style="font:16px system-ui,sans-serif;padding:24px;color:#555">Abriendo ' + esc(a.nombre) + "…</p>"; } catch (e) { /* nada */ } }
    btn.classList.add("is-busy"); btn.disabled = true;
    try {
      let c = adjCache.get(k);
      if (!c) {
        const r = await window.Puente.call({ action: "mailAdjunto", mensaje: mid, indice: i }, 180000);
        const blob = new Blob([A.b64ToBytes(r.b64 || "")], { type: r.tipo || (a && a.tipo) || "application/octet-stream" });
        c = { url: URL.createObjectURL(blob), nombre: r.nombre || (a && a.nombre) || "adjunto" };
        adjCache.set(k, c);
      }
      if (w && !w.closed) w.location.href = c.url;
      else { const l = document.createElement("a"); l.href = c.url; l.download = c.nombre; document.body.appendChild(l); l.click(); l.remove(); }
    } catch (e) {
      if (w && !w.closed) w.close();
      A.showMessage("No se pudo abrir el adjunto: " + (e.message || e) + "\n\nTambién lo podés abrir desde Gmail.");
    } finally { btn.classList.remove("is-busy"); btn.disabled = false; }
  }

  // ---------------------------------------------------------------- eventos
  function seg(id, set) {
    $(id).addEventListener("click", (e) => {
      const b = e.target.closest(".seg-btn"); if (!b) return;
      set(b.dataset.f);
      $(id).querySelectorAll(".seg-btn").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      render();
    });
  }
  seg("mailVista", (v) => { vista = v; });
  seg("mailCliente", (v) => { cliente = v; });
  let qTimer = 0;
  $("mailQ").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { q = e.target.value.trim(); renderLista(); }, 150); });
  $("mailQ").addEventListener("keydown", (e) => { if (e.key === "Enter" && q && !Co.buscar(state.hilos, q).length) cargar({ buscar: q }); });
  $("mailDias").addEventListener("change", (e) => { dias = Number(e.target.value) || 60; state.buscado = ""; cargar({ forzar: true }); });
  $("mailSync").addEventListener("click", () => { if (!A.bridgeReady()) { $("settingsBtn").click(); return; } state.buscado = ""; cargar({ forzar: true }); });
  $("vCorreos").addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest(".js-ajustes")) { $("settingsBtn").click(); return; }
    if (t.closest(".js-cargar")) { cargar(); return; }
    if (t.closest(".js-mas")) { cargar({ mas: true }); return; }
    if (t.closest(".js-buscar")) { cargar({ buscar: q }); return; }
    if (t.closest(".js-volver")) { q = ""; $("mailQ").value = ""; state.buscado = ""; cargar({ forzar: true }); return; }
    const tg = t.closest("[data-msg-toggle]");
    if (tg) { const id = tg.dataset.msgToggle; if (abiertos.has(id)) abiertos.delete(id); else abiertos.add(id); renderHilo(); return; }
    const adj = t.closest(".adj[data-msg]");
    if (adj && !adj.disabled) abrirAdjunto(adj);
  });

  A.on("view", (e) => {
    if (e.view === "correos") {
      const antes = sel;
      sel = e.arg || "";
      if (sel !== antes) abiertos.clear();
      if (!ancho() && e.from === "correos") {
        if (sel && !antes) { listaY = window.scrollY; window.scrollTo(0, 0); }   // de la lista a un mail
        else if (!sel && antes) requestAnimationFrame(() => window.scrollTo(0, listaY));  // de vuelta a la lista
        else window.scrollTo(0, 0);
      } else if (e.from === "correos" && sel) { const r = $("mailRead"); if (r.getBoundingClientRect().top < 0) r.scrollIntoView({ block: "start" }); }
      render();
    }
    cargar({ siVieja: VIEJA });                                    // al entrar a cualquier pantalla, si pasaron 5 minutos
  });
  A.on("datos", () => { if (state.crudos.length) { analizar(); render(); } });
  A.on("settings", (e) => { if (e && e.bridgeChanged) { state.at = 0; state.crudos = []; state.hilos = []; state.error = ""; noSeMarco.clear(); cargar({ forzar: true }); } else render(); });
  // Al abrir la página se leen los mails enseguida (el evento «view» del arranque), para mostrar cuántos hay sin leer

  // ---------------------------------------------------------------- para la pantalla «Factura»
  // Lista de los mails de una OC y período (u: unidad de flujo.js). "" si no hay nada que mostrar.
  function seccion(u) {
    if (!A.bridgeReady() || state.error === "puente") return "";
    if (!state.at) { if (!state.busy && !state.error) setTimeout(() => cargar(), 0); return ""; }
    const hs = Co.deUnidad(state.hilos, u);
    const tit = '<div class="bill-tools"><h3>' + ICON("mail") + "Mails de esta OC</h3>" + '<a class="btn ghost small" href="#correos">Ver todos los mails</a></div>';
    if (!hs.length) return '<section class="card mail-oc">' + tit + '<p class="hint">No hay mails de la OC ' + esc(u.oc.numero) + " en los últimos " + dias + " días.</p></section>";
    return '<section class="card mail-oc">' + tit + '<div class="mo-list">' + hs.map((h) =>
      '<a class="mo-item' + (h.sinLeer ? " unread" : "") + '" href="#correos/' + encodeURIComponent(h.id) + '"><time>' + esc(Co.fechaCorta(h.fecha)) + '</time><span class="mo-subj">' + esc(h.asunto) + "</span>" +
      '<span class="mo-who">' + esc(personas(h)) + "</span>" + '<span class="mo-tags">' + estadoTag(h) + h.tipos.slice(0, 3).map((t) => '<span class="tag ' + t.cls + '">' + esc(t.label) + "</span>").join("") +
      (h.adjuntos ? '<span class="ml-clip">' + ICON("clip") + h.adjuntos + "</span>" : "") + "</span></a>").join("") + "</div></section>";
  }

  window.Bandeja = { cargar, seccion, state: () => state, sinLeer };
})();
