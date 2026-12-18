// inicio.js — Pantalla de inicio (v10.1).
// Arriba: el período a facturar hoy de cada cliente y cuántas facturas de ese período ya están en la planilla.
//   · Cook Master: la quincena que se factura el 15 o el último día del mes (Period.quincenaActual).
//   · Grupo L: la semana de lunes a sábado en la que está el día de hoy (Period.semanaActual).
// Abajo: las OC leídas de Drive, cada una con sus períodos (Cook Master: quincenas; Grupo L: semanas). Cada período
// muestra si ya está el Excel de despachos y si la factura ya está en la planilla de Facturación (la haya cargado
// quien sea: se cruza con lo leído de la planilla), y lleva a la pantalla «Factura».
(() => {
  "use strict";
  const A = window.App, P = window.Period, F = window.Flujo, $ = (id) => document.getElementById(id);
  const esc = A.esc, ICON = (n) => '<svg class="i"><use href="#i-' + n + '"/></svg>';
  let vista = "ahora", cliente = "todos";
  const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
  const mesNombre = (m) => P.MESES[m - 1].charAt(0) + P.MESES[m - 1].slice(1).toLowerCase();

  function rowButton(u) {
    const k = esc(u.key), b = u.progreso.boton;
    if (b === "ver") return '<button type="button" class="btn ghost next-btn" data-go="factura" data-unit="' + k + '">Ver</button>';
    if (b === "fila") return '<button type="button" class="btn soft next-btn" data-go="factura" data-unit="' + k + '">Agregar a la planilla</button>';
    return '<button type="button" class="btn ' + (u.excel && u.excel.ok ? "primary" : "soft") + ' next-btn" data-go="factura" data-unit="' + k + '">Cargar factura</button>';
  }
  // Mail a Cook Master: remitos + factura en la carpeta de la OC → borrador en Gmail (mails.js)
  function mailChip(u) {
    const m = u.mail; if (!m || m.estado === "sin-mail" || m.estado === "falta-factura") return "";
    const cls = m.estado === "borrador" ? "hecho" : m.estado === "falta-remitos" ? "falta" : "listo";
    return '<span class="step ' + cls + '" title="Mail a Cook Master">' + ICON("mail") + esc(window.Mails.texto(m)) + "</span>";
  }
  function mailStrip(D) {
    const el = $("homeMail"), listos = D.units().filter((u) => u.mail && u.mail.estado === "borrador" && !u.mail.yaMandado && F.esActual(u, new Date())), pend = D.mailsPendientes();
    const ok = A.bridgeReady();
    el.hidden = !ok || !(listos.length || pend.length || D.mailPuenteViejo());
    if (el.hidden) return;
    el.innerHTML = D.mailPuenteViejo() ? '<span>' + ICON("mail") + "Para preparar los mails hay que actualizar el puente de Google a la versión 9.</span>"
      : (listos.length ? '<span>' + ICON("mail") + "<i><b>" + listos.length + "</b> " + (listos.length === 1 ? "borrador listo en Gmail para revisar y mandar." : "borradores listos en Gmail para revisar y mandar.") + '</i></span><a class="btn soft small" href="https://mail.google.com/mail/#drafts" target="_blank" rel="noopener">Abrir Gmail</a>' : "") +
        (pend.length ? '<span>' + ICON("mail") + "<i><b>" + pend.length + "</b> " + (pend.length === 1 ? "mail para preparar." : "mails para preparar.") + '</i></span><button type="button" class="btn primary small" id="homeMailGo"' + (D.mailBusy() ? " disabled" : "") + ">" + (D.mailBusy() ? "Preparando…" : "Preparar borradores") + "</button>" : "");
    const go = $("homeMailGo");
    if (go) go.addEventListener("click", async () => { go.disabled = true; for (const u of D.mailsPendientes()) { try { await D.prepararBorrador(u); } catch (e) { A.showMessage("Mail de la OC " + u.oc.numero + ": " + (e.message || e)); break; } } });
  }
  function perRow(u) {
    const g = u.cliente === "grupol";
    return '<div class="per-row' + (u.progreso.completa ? " done" : "") + '"><span class="per-name">' + esc(P.text(u.periodo) + "/" + u.periodo.month) + " <small>" + esc(g ? "semana" : u.periodo.label) + "</small></span>" + rowButton(u) +
      '<div class="steps">' + u.progreso.pasos.map((s) => '<span class="step ' + s.estado + '" title="' + esc(s.texto) + '">' + esc(s.id === "factura" && (s.estado !== "falta" || u.hoja && u.hoja.filas.length) ? s.texto : s.label) + "</span>").join("") + mailChip(u) + "</div></div>";
  }
  function card(us) {
    const u0 = us[0], oc = u0.oc, g = u0.cliente === "grupol";
    const done = us.filter((u) => u.progreso.completa).length;
    const chip = done === us.length ? '<span class="chip ok">Facturada ✔</span>' : '<span class="chip ' + (done ? "warn" : "") + '">' + done + " de " + us.length + "</span>";
    return '<article class="card occ"><div class="occ-head"><span class="cli ' + (g ? "gl" : "cm") + '">' + (g ? "GL" : "CM") + '</span><div class="occ-title"><strong>OC ' + esc(oc.numero) + "</strong><small>" +
      esc((g ? "Grupo L" : "Cook Master · " + F.sedeLabel(oc)) + (oc.delivery ? " — " + oc.delivery : "")) + "</small></div>" + chip + "</div>" + us.map(perRow).join("") + "</article>";
  }

  function render() {
    if (A.current() !== "inicio") return;
    const D = window.Datos, st = D.state(), today = new Date();
    const prof = window.LAGAuth && window.LAGAuth.profile && window.LAGAuth.profile();
    $("homeHello").textContent = "Hola" + (prof && prof.nombre ? ", " + String(prof.nombre).split(" ")[0] : "") + " · " + today.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
    // período a facturar de cada cliente
    const cm = F.periodoActual("cookmaster", today), gl = F.periodoActual("grupol", today);
    $("homeNow").innerHTML =
      '<div><span class="cli cm">CM</span><b>Cook Master</b><span class="pn-t">' + esc(cm.texto) + " <small>· se factura el " + esc(cm.factura) + "</small></span></div>" +
      '<div><span class="cli gl">GL</span><b>Grupo L</b><span class="pn-t">' + esc(gl.texto) + " <small>· se factura el " + esc(gl.factura) + "</small></span></div>";
    // avance del período: facturas cargadas en la planilla
    const all = D.units().filter((u) => u.started);
    const cur = all.filter((u) => F.esActual(u, today));
    const hechas = cur.filter((u) => u.progreso.completa).length, total = cur.length;
    const pct = total ? Math.round(hechas / total * 100) : 0, done = total > 0 && hechas === total;
    $("homePct").textContent = hechas + "/" + total;
    $("homeRing").style.setProperty("--p", pct);
    $("homeRing").classList.toggle("done", done);
    $("homeBar").style.width = pct + "%";
    $("homeBar").parentElement.classList.toggle("done", done);
    let sum;
    if (!A.bridgeReady()) sum = "Configurá el puente a Google (Ajustes) para leer las OC y los Excel de Drive.";
    else if (D.busy()) sum = "Buscando las OC en Drive…";
    else if (D.error()) sum = "No se pudo leer Drive: " + D.error();
    else if (!total) sum = st.at ? "No encontré en Drive OC para este período." : "Tocá «Buscar OC en Drive».";
    else sum = (done ? "¡Todas las facturas de este período están en la planilla! ✔" : (total - hechas) + (total - hechas === 1 ? " factura por cargar" : " facturas por cargar") + " · " + hechas + " de " + total + " en la planilla") + (st.at ? " · Drive leído a las " + hhmm(st.at) : "");
    const ep = D.estadoPlanilla();
    if (A.bridgeReady() && ep.at && !D.busy()) sum += " · planilla leída a las " + hhmm(ep.at);
    $("homeSummary").textContent = sum;
    const av = $("homeAviso");
    av.hidden = !(A.bridgeReady() && ep.error);
    av.textContent = ep.error === "puente" ? "Para ver las facturas que cargaron otras personas en la planilla, actualizá el puente de Google a la versión 7 (INSTRUCCIONES-PUENTE.txt). Mientras tanto se ve solo lo cargado desde la página."
      : "No se pudo leer la planilla de Facturación: " + ep.error + ". Se muestra lo de la última lectura.";
    const syncBtn = $("homeSync");
    syncBtn.classList.toggle("is-busy", D.busy()); syncBtn.disabled = D.busy();
    syncBtn.lastElementChild.textContent = D.busy() ? "Buscando en Drive…" : "Buscar OC en Drive";
    const pl = D.planilla && D.planilla();
    mailStrip(D);
    const sheet = $("homeSheet");
    sheet.hidden = !(pl && pl.url);
    if (pl && pl.url) sheet.href = pl.url;
    // lista: OC agrupadas por mes, con sus períodos
    const shown = all.filter((u) => (cliente === "todos" || u.cliente === cliente) && (vista === "todas" || (vista === "mail" ? !!u.mail && ["lista", "cambio", "falta-remitos"].includes(u.mail.estado) : vista === "ahora" ? F.esActual(u, today) : !u.progreso.completa)));
    const meses = [];
    shown.forEach((u) => {
      let m = meses[meses.length - 1];
      if (!m || m.anio !== u.anio || m.mes !== u.mes) { m = { anio: u.anio, mes: u.mes, ocs: new Map() }; meses.push(m); }
      const k = u.cliente + "|" + u.oc.numero;
      if (!m.ocs.has(k)) m.ocs.set(k, []);
      m.ocs.get(k).push(u);
    });
    $("ocCards").innerHTML = meses.map((m) => '<h3 class="month-h">' + esc(mesNombre(m.mes) + " " + m.anio) + '</h3><div class="oc-cards">' + [...m.ocs.values()].map(card).join("") + "</div>").join("");
    const empty = !shown.length;
    $("ocEmptyHome").hidden = !empty;
    if (empty) {
      $("ocEmptyTitle").textContent = !A.bridgeReady() ? "Falta conectar Google Drive." : D.busy() ? "Buscando las OC en Drive…"
        : vista === "mail" ? "No hay mails pendientes ✔" : vista === "pendientes" ? "No quedan facturas por cargar ✔" : vista === "ahora" ? "No hay OC para este período." : "No hay OC en los meses leídos de Drive.";
      $("ocEmptySub").textContent = !A.bridgeReady() ? "En Ajustes poné la dirección y la clave del puente de Google (INSTRUCCIONES-PUENTE.txt)."
        : vista === "pendientes" ? "Todas las OC de los meses leídos tienen su factura en la planilla."
        : "Se buscan en Compartido conmigo / Facturacion / " + mesNombre(cm.periodo.month) + " / Cook Master y Grupo L. Tocá «Buscar OC en Drive» para volver a mirar.";
      $("ocEmptyBtn").hidden = A.bridgeReady();
    }
  }
  function renderLog(log) {
    const D = window.Datos, box = $("driveLog");
    const lines = (log || D.log()).slice(-8);
    const show = D.busy() || lines.some((l) => l.cls === "bad-line");
    box.hidden = !show || !lines.length;
    box.innerHTML = lines.map((l) => '<div class="' + l.cls + '">' + esc(l.text) + "</div>").join("");
    box.scrollTop = box.scrollHeight;
  }
  function seg(id, set) {
    $(id).addEventListener("click", (e) => {
      const b = e.target.closest(".seg-btn"); if (!b) return;
      set(b.dataset.f);
      $(id).querySelectorAll(".seg-btn").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      render();
    });
  }

  $("homeSync").addEventListener("click", () => { if (!A.bridgeReady()) { $("settingsBtn").click(); return; } window.Datos.sync(); });
  seg("homeVista", (v) => { vista = v; });
  seg("homeCliente", (v) => { cliente = v; });
  $("ocEmptyBtn").addEventListener("click", () => $("settingsBtn").click());

  A.on("view", (e) => { if (e.view === "inicio") { render(); renderLog(); } });
  A.on("drive:hoja", render);
  A.on("datos", render);
  A.on("settings", render);
  A.on("drive:log", renderLog);
  A.on("drive:busy", () => { render(); renderLog(); });
})();
