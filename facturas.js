// facturas.js — Pantalla «Factura» (v10.2): una OC y un período.
//   · Tabla de facturación: cantidades del Excel de despachos que está en Drive, precios e IVA de la OC.
//     «Copiar tabla» la copia para pegarla en Excel o tenerla a mano al hacer la factura en ARCA.
//   · Factura de ARCA: se carga el PDF, se lee (tipo, número, fecha, neto, IVA, total) y se controla contra la tabla.
//     Al guardarla:
//       1) el PDF se guarda en Mi unidad / OC-<año> / <Cliente> / <MES> / <período> (con el número de OC en el nombre);
//       2) se agrega una fila nueva en la planilla de Facturación (Grupo L: 1.ª hoja; Cook Master: 2.ª hoja).
//   · «En la planilla de Facturación»: las filas de esta OC y período que ya están en la planilla, las haya cargado quien
//     sea (cruce.js). Si otra persona ya la facturó, se muestra eso en vez del lugar para cargar el PDF, y antes de
//     guardar otra factura para el mismo período se pregunta.
//   · «Mails de esta OC» (v10.2): las conversaciones de Gmail que nombran esta OC y período (bandeja.js).
(() => {
  "use strict";
  const A = window.App, P = window.Period, O = window.OcParse, F = window.Flujo, FP = window.FactParse, U = window.UnidadesStore, $ = (id) => document.getElementById(id);
  const esc = A.esc, ICON = (n) => '<svg class="i"><use href="#i-' + n + '"/></svg>';
  const money = (v) => "$ " + O.fmtMoney(v);
  const RATES = [10.5, 21, 27, 0];
  const mainEl = $("factMain");
  let key = "", pending = null, replacing = false, busy = false;   // pending: factura leída que todavía no se guardó
  let aviso = "";                                                     // error que se muestra una vez, después de volver a dibujar
  const Dt = () => window.Datos;
  const hojaTxt = (c) => (c === "grupol" ? "hoja de Grupo L" : "hoja de Cook Master");
  const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
  const nros = (fs) => fs.map((f) => f.numero + (f.tipo ? " " + f.tipo : "")).join(" y ");
  // Enlace a una fila de la planilla
  function urlFila(f) {
    const u = String((Dt().planilla() || {}).url || "").split("#")[0];
    return u ? u + "#gid=" + f.gid + "&range=A" + f.fila : "";
  }

  // ---------------------------------------------------------------- pantalla
  function render() {
    if (A.current() !== "factura") return;
    const u = Dt().unitByKey(key);
    if (!u) {
      const D = Dt();
      mainEl.innerHTML = '<section class="card empty"><svg class="i big"><use href="#i-receipt"/></svg><p>' +
        (D.busy() ? "Buscando las OC en Drive…" : "No encontré esta OC y período en lo leído de Drive.") + "</p><small>" +
        (A.bridgeReady() ? "Se leen las OC del mes anterior, el actual y el siguiente." : "Configurá el puente a Google en Ajustes para leer las OC de Drive.") +
        '</small><button type="button" class="btn primary" data-go="inicio">Volver al inicio</button></section>';
      return;
    }
    renderUnit(u);
  }

  function renderUnit(u) {
    const oc = u.oc, items = oc.items || [], g = u.cliente === "grupol";
    const q = F.quantities(u, Dt().ctx, Dt().aliases()), bill = F.billing(items, q.qty);
    let h = "";
    // encabezado
    h += '<section class="card fm-head"><span class="cli ' + (g ? "gl" : "cm") + ' big-cli">' + (g ? "GL" : "CM") + '</span><div class="fm-title"><h2>' + esc(F.CLIENTES[u.cliente].nombre) + " · <b>OC " + esc(oc.numero) + "</b></h2>" +
      '<p class="hint">' + esc((g ? "" : F.sedeNombre(oc) + " · ") + (g ? "Semana" : u.periodo.label) + " · " + P.dateRange(u.periodo)) + "</p></div>" +
      '<div class="steps">' + u.progreso.pasos.map((p) => '<span class="step ' + p.estado + '">' + esc(p.label + ": " + p.texto) + "</span>").join("") + "</div></section>";
    // tabla de facturación
    const srcTxt = q.source === "excel"
      ? "Cantidades del Excel de despachos" + (q.sheet ? " (hoja «" + q.sheet + "»)" : "") + (q.info ? ": " + q.info : "") + "."
      : q.error + " Igual podés cargar la factura: no se va a poder comparar el total.";
    h += '<section class="card bill-card"><div class="bill-tools"><h3>' + ICON("receipt") + "Tabla de facturación</h3>" +
      '<button type="button" class="btn soft small" id="billCopy"' + (bill.lines.length ? "" : " disabled") + ">" + ICON("copy") + "Copiar tabla</button></div>" +
      '<p class="badge ' + (q.source === "excel" ? "good" : "warn") + '">' + esc(srcTxt) + "</p>";
    if (!g) h += sedeBox(u);
    h += '<div class="table-wrap"><table class="bill-table"><thead><tr><th>Descripción</th><th class="num">Cantidad</th><th class="num">Precio unit.</th><th class="ctr">IVA</th><th class="num">Importe</th></tr></thead><tbody>' +
      (bill.lines.length ? bill.lines.map((l) => '<tr><td class="desc">' + esc(items[l.idx].short || l.desc) + '</td><td class="num" data-l="Cantidad">' + O.fmtQty(l.qty) + (items[l.idx].unit ? " " + esc(items[l.idx].unit.toLowerCase()) : "") + '</td><td class="num" data-l="Precio unit.">' + money(l.price) + '</td><td class="ctr" data-l="IVA">' + ivaSelect(l.idx, l.iva) + '</td><td class="num imp" data-l="Importe">' + money(l.importe) + "</td></tr>").join("")
        : '<tr><td colspan="5" class="hint" style="text-align:center;padding:22px">' + esc(q.source === "excel" ? "Ningún producto de la OC tiene despachos en este período." : "Todavía no hay cantidades para este período.") + "</td></tr>") +
      "</tbody></table></div>";
    if (bill.lines.length) h += '<div class="bill-totals"><div><span>Subtotal (neto)</span><b>' + money(bill.subtotal) + "</b></div>" + bill.ivas.map((x) => "<div><span>IVA " + O.fmtRate(x.rate) + "</span><b>" + money(x.amount) + "</b></div>").join("") + '<div class="tot"><span>Total</span><b>' + money(bill.total) + "</b></div></div>";
    if (bill.unknownBase > 0) h += '<p class="badge warn">Hay productos sin IVA: elegilo en la columna IVA.</p>';
    if (q.pending.length) h += pendingBox(u, q.pending);
    if (oc.solver && oc.solver.status === "default") h += '<p class="hint">IVA: la OC de Grupo L no informa el IVA; se usa el 10,5 % (el habitual del pan). Si alguno lleva otro, cambialo en la columna IVA.</p>';
    h += "</section>";
    // factura
    h += '<section class="card inv-card" id="invCard">' + invoiceHtml(u, bill) + "</section>";
    if (window.Bandeja) h += window.Bandeja.seccion(u);
    mainEl.innerHTML = h;
    aviso = "";
    wire(u, bill);
  }

  function ivaSelect(i, iva) {
    const none = iva === null || iva === undefined;
    const rates = [...new Set([...RATES, iva].filter((x) => x !== null && x !== undefined))];
    return '<select class="iva-sel' + (none ? " bad" : "") + '" data-i="' + i + '" aria-label="IVA">' + (none ? '<option value="">?</option>' : "") +
      rates.map((r) => '<option value="' + r + '"' + (iva === r ? " selected" : "") + ">" + O.fmtRate(r) + "</option>").join("") + "</select>";
  }
  // Cook Master: de qué sede es la OC (= qué hoja del Excel de despachos se lee)
  function sedeBox(u) {
    const oc = u.oc, D = window.Despachos, wb = Dt().workbook(u.anio, u.mes);
    const opts = D.CLIENTS.map((c) => '<option value="' + c.id + '"' + (oc.sede === c.id ? " selected" : "") + ">" + esc(c.id === "otro" ? "Otra sede (elegir la hoja del Excel)" : c.name) + "</option>").join("");
    let h = '<div class="row-inline sede-row"><label class="field-inline">Sede de la OC (hoja del Excel)<select id="sedeSel">' + opts + "</select></label>";
    if (oc.sede === "otro" && wb) {
      const sheets = D.otherSheets(wb), auto = D.findOtherSheet(wb, oc.delivery);
      h += '<label class="field-inline">Hoja<select id="sheetSel"><option value="">' + esc(auto ? "Automática: " + auto : "— elegir —") + "</option>" + sheets.map((s) => '<option value="' + esc(s.name) + '"' + (oc.otherSheet === s.name ? " selected" : "") + ">" + esc(s.name) + "</option>").join("") + "</select></label>";
    }
    h += '<span class="hint">' + esc(oc.sedeHow === "sin reconocer" ? "No reconocí la sede por el lugar de entrega («" + (oc.delivery || "") + "»): elegila." : "Lugar de entrega: " + (oc.delivery || "")) + "</span></div>";
    return h;
  }
  function pendingBox(u, list) {
    const items = u.oc.items;
    return '<div class="badge warn" style="margin-top:12px"><b>Productos del Excel sin producto de la OC</b> (no se facturan hasta asignarlos; la página lo recuerda):' +
      '<div class="table-wrap"><table class="oc-table assign-table"><tbody>' + list.map((p, k) => "<tr><td>" + esc(p.name) + '</td><td class="num">' + O.fmtQty(p.sum) + '</td><td><select data-p="' + k + '"><option value="">— elegir —</option>' +
        [...new Set([...(p.suggestions || []), ...items.map((_, i) => i)])].map((i) => '<option value="' + i + '">' + esc(items[i].short || items[i].desc) + "</option>").join("") + "</select></td></tr>").join("") + "</tbody></table></div></div>";
  }

  // ---------------------------------------------------------------- factura de ARCA
  // Siguiente OC y período sin factura en la planilla (primero los de este período)
  function siguiente(u) {
    const today = new Date(), list = Dt().units().filter((x) => x.started && x.key !== u.key && !x.progreso.completa);
    return list.find((x) => F.esActual(x, today)) || list[0] || null;
  }
  // Filas de la planilla de Facturación de esta OC y período (de quien sea)
  function planillaBox(u) {
    const H = u.hoja, ep = Dt().estadoPlanilla(), cuando = ep.at ? " <small>(leída a las " + hhmm(ep.at) + ")</small>" : "";
    if (!H) return ep.error === "puente" ? '<p class="hint">Para ver si otra persona ya cargó esta factura en la planilla, hay que actualizar el puente de Google a la versión 7 (INSTRUCCIONES-PUENTE.txt).</p>' : "";
    if (!H.filas.length) return '<p class="hint hoja-vacia">' + ICON("sheet") + "En la planilla de Facturación no hay filas de esta OC y período" + cuando + ".</p>";
    const fe = (x) => (x ? x.d + "/" + x.m + "/" + x.y : "");
    return '<div class="hoja-box"><p class="hoja-tit">' + ICON("sheet") + "En la planilla de Facturación" + cuando + '</p><ul class="hoja-list">' +
      H.filas.map((f) => {
        const baja = H.anuladas.includes(f), cls = baja ? "anulada" : f.esNC ? "nc" : "activa", url = urlFila(f);
        return '<li class="' + cls + '"><div class="hl-top"><b>N.º ' + esc(f.numero + (f.tipo ? " " + f.tipo : "")) + "</b><span>" + esc(fe(f.fecha)) + '</span><b class="hl-tot">' + (f.total !== null ? (f.total < 0 ? "− " : "") + money(Math.abs(f.total)) : "") + "</b></div>" +
          '<div class="hl-desc">' + esc(f.descripcion) + "</div>" +
          '<div class="hl-pie">' + (baja ? '<span class="tag bad">anulada con NC</span>' : f.esNC ? '<span class="tag">nota de crédito</span>' : '<span class="tag ok">vigente</span>') +
          (f.estado ? '<span class="tag">' + esc(f.estado) + "</span>" : "") +
          (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">hoja ' + esc(f.hoja) + ", fila " + esc(f.fila) + "</a>" : "<span>hoja " + esc(f.hoja) + ", fila " + esc(f.fila) + "</span>") + "</div></li>";
      }).join("") + "</ul></div>";
  }
  // Botón para seguir con la próxima OC sin facturar (o volver al inicio)
  function nextBtn(u) {
    const next = siguiente(u);
    return next ? '<button type="button" class="btn primary" data-go="factura" data-unit="' + esc(next.key) + '">Siguiente: OC ' + esc(next.oc.numero) + " · " + esc(P.text(next.periodo) + "/" + next.periodo.month) + ICON("arrow") + "</button>"
      : '<button type="button" class="btn secondary" data-go="inicio">' + ICON("home") + "Volver al inicio</button>";
  }
  function invoiceHtml(u, bill) {
    const e = u.estado || {}, f = e.factura, H = u.hoja, pr = u.progreso;
    const yaFacturada = !!(H && H.estado === "facturada");
    let h = "<h3>" + ICON("file") + "Factura de ARCA</h3>";
    if (pending) {
      const inv = pending.inv, chk = F.checkInvoice(inv, bill, u.cliente);
      h += invGrid(Object.assign({ nro: inv.pv && inv.numero ? inv.pv + "-" + inv.numero : "?", tipo: FP.planillaTipo(inv.code, inv.asociado) }, inv)) +
        (chk.sinTabla ? '<p class="badge info">No hay tabla de facturación para comparar el total (falta el Excel de despachos de este período).</p>' : "") +
        (chk.ok ? (chk.sinTabla ? "" : '<p class="badge good">✔ El total coincide con la tabla de facturación.</p>') : chk.notes.map((n) => '<p class="badge warn">⚠ ' + esc(n) + "</p>").join("")) +
        '<label class="field">Descripción para la planilla<input type="text" class="desc-input" id="invDesc" maxlength="160" value="' + esc(pending.desc) + '"></label>' +
        '<p class="hint" style="margin-top:10px">Al guardar: el PDF va a <b>Mi unidad / ' + esc(P.folderPath(u.cliente, u.periodo)) + "</b> y se agrega una fila nueva en la planilla de Facturación (" + hojaTxt(u.cliente) + ").</p>" +
        (yaFacturada ? '<p class="badge warn">⚠ Según la planilla, esta OC y período ya tiene la factura N.º ' + esc(nros(H.activas)) + " (" + money(H.total) + "). Guardá esta solo si es una nota de crédito o un reemplazo.</p>" : "") +
        '<ol class="steps-run" id="invSteps" hidden></ol><p class="err" id="invErr" role="alert"></p>' +
        '<div class="row-btns"><button type="button" class="btn primary big" id="invSave">' + ICON("check") + "Guardar factura</button>" +
        '<button type="button" class="btn secondary" id="invOther">Elegir otro archivo</button>' +
        (f || yaFacturada ? '<button type="button" class="btn ghost" id="invCancel">Cancelar</button>' : "") + "</div>" + planillaBox(u);
      return h;
    }
    if (f && !replacing) {
      const fila = e.planilla && e.planilla.fila, falta = !fila || pr.boton === "fila";
      h += (pr.aviso ? '<p class="badge warn">⚠ ' + esc(pr.aviso) + "</p>" : "") + invGrid(f) + '<div class="files-list">' +
        (f.url ? '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + ICON("folder") + "Ver la factura en Drive (" + esc(f.nombre || "") + ")</a>" : "") +
        (fila ? '<a href="' + esc(e.planilla.url || "#") + '" target="_blank" rel="noopener">' + ICON("sheet") + "Planilla de Facturación: hoja " + esc(e.planilla.hoja) + ", fila " + esc(e.planilla.fila) + (e.planilla.duplicada ? " (ya estaba cargada)" : "") + "</a>"
          : '<span class="warn-txt">' + ICON("alert") + "Falta la fila en la planilla de Facturación.</span>") + "</div>" +
        '<ol class="steps-run" id="invSteps" hidden></ol><p class="err" id="invErr" role="alert">' + esc(aviso) + '</p><div class="row-btns">' +
        (H && H.localAnulada && !yaFacturada ? '<button type="button" class="btn primary" id="invNueva">' + ICON("upload") + "Cargar la factura nueva</button>" : "") +
        (falta && !(H && H.localAnulada) ? '<button type="button" class="btn primary" id="invRowRetry">' + ICON("sheet") + "Agregar la fila a la planilla</button>" : "") +
        (pr.completa ? nextBtn(u) : "") + "</div>" +
        '<div class="row-btns"><button type="button" class="link-btn" id="invReplace">Cargar otra factura para este período (nota de crédito o reemplazo)</button></div>' + planillaBox(u);
      return h;
    }
    if (yaFacturada && !replacing) {                    // la cargó otra persona (o se cargó a mano en la planilla)
      h += '<p class="badge good">✔ Esta OC y período ya está facturada en la planilla de Facturación: N.º ' + esc(nros(H.activas)) + " · " + money(H.total) + ".</p>" +
        planillaBox(u) + '<div class="row-btns">' + nextBtn(u) + "</div>" +
        '<div class="row-btns"><button type="button" class="link-btn" id="invReplace">Cargar otra factura para este período (nota de crédito o reemplazo)</button></div>';
      return h;
    }
    const enCarpeta = Dt().facturasEnCarpeta(u);
    h += '<label class="dropzone" id="invDrop"><svg class="i big"><use href="#i-upload"/></svg><strong>Cargá la factura (PDF de ARCA)</strong><small>Tocá acá o arrastrá el archivo. Se lee el número, la fecha y los importes.</small><input type="file" id="invFile" accept="application/pdf,.pdf" hidden></label><p class="err" id="invErr" role="alert"></p>';
    if (enCarpeta.length) h += '<p class="hint">En la carpeta de la OC ya hay: ' + esc(enCarpeta.map((x) => x.label + " " + x.short).join(" · ")) + ".</p>";
    if (H && H.estado === "anulada" && !f) h += '<p class="badge warn">⚠ Según la planilla, la factura N.º ' + esc(nros(H.anuladas)) + " de este período se anuló con una nota de crédito: falta cargar la nueva.</p>";
    if (replacing) h += '<div class="row-btns"><button type="button" class="btn ghost" id="invCancel">Cancelar</button></div>';
    return h + planillaBox(u);
  }
  function invGrid(f) {
    const nro = f.nro || (f.pv && f.numero ? f.pv + "-" + f.numero : "?");
    return '<div class="inv-grid"><div><span>Comprobante</span><b>' + esc((f.kind || f.label || "") + (f.tipo ? " (" + f.tipo + ")" : "")) + "</b></div><div><span>Número</span><b>" + esc(nro) + "</b></div><div><span>Fecha</span><b>" + esc(f.date || f.fecha || "") + "</b></div>" +
      '<div class="amt"><span>Neto</span><b>' + money(Math.abs(f.neto != null ? f.neto : f.subtotal || 0)) + '</b></div><div class="amt"><span>IVA</span><b>' + money(Math.abs(f.iva || 0)) + '</b></div><div class="big"><span>Total</span><b>' + (f.sign < 0 ? "− " : "") + money(Math.abs(f.total)) + "</b></div>" +
      (f.receptor ? '<div style="grid-column:1/-1"><span>A nombre de</span><b>' + esc(f.receptor) + "</b></div>" : "") + "</div>";
  }

  // ---------------------------------------------------------------- eventos
  function wire(u, bill) {
    const items = u.oc.items;
    const copy = $("billCopy");
    if (copy) copy.addEventListener("click", async () => {
      const tsv = O.toTsv(bill.lines.map((l) => Object.assign({}, l, { desc: items[l.idx].short || l.desc })));
      let ok = false; try { await navigator.clipboard.writeText(tsv); ok = true; } catch (e) { ok = false; }
      A.toast(ok ? "Tabla copiada ✔ (pegala en Excel o usala para ARCA)" : "No se pudo copiar en este navegador.");
    });
    mainEl.querySelectorAll(".iva-sel").forEach((s) => s.addEventListener("change", () => { if (s.value === "") return; Dt().setAjuste(u.oc.id, { iva: { [s.dataset.i]: Number(s.value) } }); }));
    const sedeSel = $("sedeSel"); if (sedeSel) sedeSel.addEventListener("change", () => Dt().setAjuste(u.oc.id, { sede: sedeSel.value }));
    const sheetSel = $("sheetSel"); if (sheetSel) sheetSel.addEventListener("change", () => Dt().setAjuste(u.oc.id, { otherSheet: sheetSel.value }));
    mainEl.querySelectorAll(".assign-table select").forEach((s) => s.addEventListener("change", () => {
      const q = F.quantities(u, Dt().ctx, Dt().aliases()), p = q.pending[Number(s.dataset.p)];
      if (p && s.value !== "") Dt().setAlias(O.keyOf(p.name), items[Number(s.value)].desc);
    }));
    const file = $("invFile"), drop = $("invDrop");
    if (file) {
      file.addEventListener("change", () => { const f = file.files[0]; file.value = ""; if (f) readInvoice(u, f); });
      drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
      drop.addEventListener("dragleave", () => drop.classList.remove("over"));
      drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) readInvoice(u, f); });
    }
    const save = $("invSave"); if (save) save.addEventListener("click", () => saveInvoice(u, bill));
    const other = $("invOther"); if (other) other.addEventListener("click", () => { pending = null; replacing = !!(u.estado && u.estado.factura); render(); setTimeout(() => { const f = $("invFile"); if (f) f.click(); }, 50); });
    const cancel = $("invCancel"); if (cancel) cancel.addEventListener("click", () => { pending = null; replacing = false; render(); });
    const rep = $("invReplace"); if (rep) rep.addEventListener("click", async () => {
      if (!(await A.askConfirm("¿Cargar otra factura para este período? La fila anterior de la planilla y el archivo en Drive NO se borran; la nueva queda como la factura del período.", "Cargar otra", "Cancelar"))) return;
      pending = null; replacing = true; render();
    });
    const nueva = $("invNueva"); if (nueva) nueva.addEventListener("click", () => { pending = null; replacing = true; render(); });
    const retry = $("invRowRetry"); if (retry) retry.addEventListener("click", async () => {
      if (busy) return;
      if (!A.bridgeReady()) { $("invErr").textContent = "Configurá el puente a Google en Ajustes."; return; }
      busy = true; retry.disabled = true;
      try { await addRow(u, u.estado.factura, stepsUi()); A.toast("Fila agregada en la planilla ✔"); }
      catch (e) { aviso = "No se pudo agregar la fila en la planilla: " + (e.message || e); }
      finally { busy = false; render(); }
    });
  }

  async function readInvoice(u, file) {
    const err = $("invErr");
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") { err.textContent = "Ese archivo no es un PDF."; return; }
    try {
      const ex = await window.PdfText.extract(await file.arrayBuffer());
      if (!ex.hasText) throw new Error("El PDF no trae texto (parece una foto o un escaneo). Bajá la factura desde ARCA en PDF.");
      const inv = FP.parseInvoice(ex.pages), byName = FP.parseName(file.name);
      if (!inv.code && byName) inv.code = byName.code;
      if (!inv.pv && byName) { inv.pv = byName.pv; inv.numero = byName.number; }
      if (!inv.kind && inv.code && FP.KINDS[inv.code]) { inv.kind = FP.KINDS[inv.code].label; inv.sign = FP.KINDS[inv.code].sign; }
      if (!inv.ok) throw new Error("No encontré el importe total en el PDF. ¿Es una factura de ARCA?");
      if (!inv.numero) throw new Error("No encontré el número de comprobante en el PDF.");
      const desc = F.descripcion(u) + (inv.sign < 0 && inv.asociado ? " (NC de la " + Number(inv.asociado.split("-")[1]) + ")" : "");
      pending = { inv, file, desc };
      render();
    } catch (e) { console.error(e); err.textContent = e.message || String(e); }
  }

  function stepsUi() {
    const ol = $("invSteps"); ol.hidden = false; ol.innerHTML = "";
    return (text) => { const li = document.createElement("li"); li.className = "run"; li.textContent = text; ol.appendChild(li); return { ok: (t) => { li.className = "ok"; if (t) li.textContent = t; }, bad: (t) => { li.className = "bad"; if (t) li.textContent = t; } }; };
  }
  // Nombre del archivo en Drive: el de ARCA (CUIT_tipo_pv_número) con la OC al final, para identificarlo
  function invoiceFileName(u, inv, file) {
    const byName = FP.parseName(file.name);
    const base = byName ? (/(\d{11}_\d{3}_\d{5}_\d{8})/.exec(file.name) || [])[1] : (inv.emisorCuit || "factura") + "_" + (inv.code || "000") + "_" + (inv.pv || "00000") + "_" + (inv.numero || "00000000");
    return base + "_OC" + u.oc.numero;
  }

  async function saveInvoice(u, bill) {
    if (busy || !pending) return;
    const inv = pending.inv, err = $("invErr");
    err.textContent = "";
    if (!A.bridgeReady()) { err.textContent = "Configurá el puente a Google en Ajustes para guardar la factura en Drive y en la planilla."; return; }
    const desc = ($("invDesc").value || "").trim() || F.descripcion(u);
    const chk = F.checkInvoice(inv, bill, u.cliente), H = u.hoja;
    if (!chk.ok && !(await A.askConfirm("Ojo:\n• " + chk.notes.join("\n• ") + "\n\n¿Guardar la factura igual?", "Guardar igual", "Revisar"))) return;
    // ¿Ya la facturó otra persona? (la misma factura no se duplica: el puente la reconoce por número, tipo y total)
    const misma = H && H.activas.some((x) => String(+x.numero) === String(Number(inv.numero)));
    if (H && H.estado === "facturada" && !misma && inv.sign >= 0 &&
      !(await A.askConfirm("Según la planilla de Facturación, esta OC y período ya tiene la factura N.º " + nros(H.activas) + " (" + money(H.total) + ").\n\n¿Guardar también esta factura? Hacelo solo si es un reemplazo.", "Guardar igual", "Cancelar"))) return;
    busy = true; $("invSave").disabled = true; $("invOther").disabled = true;
    const step = stepsUi();
    const fact = { nro: inv.pv + "-" + inv.numero, numero: inv.numero, pv: inv.pv, code: inv.code || "", tipo: FP.planillaTipo(inv.code, inv.asociado) || inv.letter || "", kind: inv.kind || "", fecha: inv.date, date: inv.date,
      neto: inv.neto != null ? inv.neto : null, iva: inv.iva || 0, ivas: inv.ivas || [], total: inv.total, sign: inv.sign, asociado: inv.asociado || "", receptor: inv.receptor || "", emisor: inv.emisor || "", descripcion: desc, at: Date.now() };
    try {
      const s = step("Guardando la factura en Drive (Mi unidad / " + P.folderPath(u.cliente, u.periodo) + ")…");
      const up = await window.Puente.subir({ tipo: "factura", oc: u.oc.numero, cliente: u.cliente, periodo: u.periodo, nombre: invoiceFileName(u, inv, pending.file), pdf: await A.blobToBase64(pending.file) });
      Object.assign(fact, { id: up.id, nombre: up.nombre, url: up.url, ruta: up.ruta });
      s.ok("Factura en Drive: " + up.ruta + "/" + up.nombre + (up.existente ? " (ya estaba)" : ""));
      await U.update(u.key, { cliente: u.cliente, oc: u.oc.numero, periodo: u.periodo, factura: fact, planilla: { fila: 0 } });
      pending = null; replacing = false;
      await addRow(u, fact, step);
      A.toast("Factura guardada y cargada en la planilla ✔");
    } catch (e) {
      console.error(e);
      if (pending) {                                                   // no se pudo guardar en Drive: se puede reintentar
        err.textContent = "No se pudo completar: " + (e.message || e);
        const last = $("invSteps").lastElementChild; if (last && last.className === "run") last.className = "bad";
      } else aviso = "La factura quedó guardada en Drive, pero no se pudo agregar la fila en la planilla (" + (e.message || e) + "). Tocá «Agregar la fila a la planilla» para reintentar.";
    } finally {
      busy = false;
      if (pending) { $("invSave").disabled = false; $("invOther").disabled = false; } else render();
    }
  }
  // Fila nueva en la planilla de Facturación
  async function addRow(u, fact, step) {
    const s = step("Agregando la fila en la planilla de Facturación (" + hojaTxt(u.cliente) + ")…");
    const inv = Object.assign({}, fact, { numero: fact.numero, date: fact.fecha });
    const fila = F.filaPlanilla(u, inv, fact.descripcion);
    try {
      const r = await window.Puente.call({ action: "planillaAgregar", cliente: u.cliente, bloque: { anio: u.periodo.year, mes: u.periodo.month }, fila });
      await U.update(u.key, { planilla: { hoja: r.hoja, fila: r.fila, url: r.url, duplicada: !!r.duplicada, numero: fila.numero, tipo: fila.tipo, total: fila.total } });
      s.ok("Planilla: hoja " + r.hoja + ", fila " + r.fila + (r.duplicada ? " (ya estaba cargada: no se duplicó)" : ""));
      setTimeout(() => Dt().leerPlanilla(), 1500);                    // para ver la fila nueva junto con las de los demás
    } catch (e) { s.bad("No se pudo agregar la fila en la planilla: " + (e.message || e)); throw e; }
  }

  // ---------------------------------------------------------------- inicio
  A.on("view", (e) => {
    if (e.view !== "factura") return;
    if (e.arg !== key) { key = e.arg; pending = null; replacing = false; }
    render();
  });
  A.on("datos", () => { if (!busy) render(); });
  A.on("correos", () => { if (!busy) render(); });
})();
