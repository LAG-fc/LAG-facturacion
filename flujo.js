// flujo.js — Lógica de la facturación (sin pantalla, se prueba en Node).
//
// Una "unidad de facturación" es una OC + un período:
//   · Cook Master: cada OC del mes se factura por quincena (1 al 15 y 16 al fin de mes).
//   · Grupo L: una OC por mes que se factura por semana (la semana de cada Excel semanal, recortada al mes).
// Cantidades: las del Excel de despachos que está en Drive (Cook Master: el Excel mensual, hoja de la sede; Grupo L:
// los Excel de pedido semanal). Precios e IVA: los de la OC.
// Pasos de cada unidad: 1) Excel de despachos en Drive; 2) factura de ARCA cargada (PDF guardado en Drive y fila
// agregada en la planilla de Facturación).
(function (root) {
  "use strict";
  const req = (n, g) => ((typeof require === "function" && typeof module === "object") ? require(n) : root[g]);
  const O = req("./ocparse.js", "OcParse"), D = req("./despachos.js", "Despachos"), G = req("./grupol.js", "GrupoL"), P = req("./period.js", "Period"), C = req("./cruce.js", "Cruce");

  const CLIENTES = {
    cookmaster: { id: "cookmaster", nombre: "Cook Master", periodo: "quincenal", hoja: 2 },
    grupol: { id: "grupol", nombre: "Grupo L", periodo: "semanal", hoja: 1 }
  };
  const clienteDe = (txt) => (/GRUPO\s*L\b/i.test(String(txt || "")) ? "grupol" : /COOK/i.test(String(txt || "")) ? "cookmaster" : null);

  // ---------- Sede de Cook Master (comedor) ----------
  // Cómo se nombra la sede en la planilla de Facturación ("Cook Master OC 93032 (1 al 15/11) Penal")
  const SEDE_PLANILLA = { cc: "C.Contencion", cs: "Penal", lp: "La plata", up59: "UP 59", up60: "UP 60", alc: "Alcaida" };
  function sedeLabel(oc) {
    if (!oc) return "";
    if (SEDE_PLANILLA[oc.sede]) return SEDE_PLANILLA[oc.sede];
    const d = String(oc.delivery || "").replace(/\s+/g, " ").trim();
    return d.split(/\s+/).slice(0, 3).join(" ").replace(/\b([A-ZÁÉÍÓÚÑ])([A-ZÁÉÍÓÚÑ]+)\b/g, (m, a, b) => a + b.toLowerCase());
  }
  const sedeNombre = (oc) => { const c = oc && D.clientById(oc.sede); return c && c.id !== "otro" ? c.name : String((oc && oc.delivery) || "").trim(); };

  // ---------- Armar el registro de una OC leída del PDF ----------
  // parsed: lo que devuelve OcParse.parseAnyOc; ctx: {cliente, anio, mes, archivo, aliases (sedes recordadas)}
  function ocRecord(parsed, ctx) {
    const sol = O.solveIva(parsed.items, parsed.totals);
    const items = parsed.items.map((it, i) => {
      let iva = sol.assign[i], src = sol.src[i];
      if ((iva === null || iva === undefined) && parsed.format === "sap") { iva = 10.5; src = "el habitual del pan (10,5 %)"; }
      return { desc: it.desc, short: O.shortName(it.desc), price: it.price, qty: it.qty, importe: it.importe, iva: iva === undefined ? null : iva, ivaSrc: src || "", unit: it.unit || "" };
    });
    const rec = {
      id: ctx.cliente + "-" + parsed.ocNumber, cliente: ctx.cliente, numero: parsed.ocNumber, anio: ctx.anio, mes: ctx.mes,
      archivo: ctx.archivo || null, format: parsed.format || "", emission: parsed.emission, delivery: parsed.delivery, address: parsed.address,
      deliveryDate: parsed.deliveryDate, items, totals: parsed.totals, solver: { status: parsed.format === "sap" && sol.status === "none" ? "default" : sol.status, message: sol.message },
      warnings: parsed.warnings || [], sede: "", sedeHow: ""
    };
    if (ctx.cliente === "cookmaster") { const s = D.suggestClient(parsed, ctx.aliases || {}); rec.sede = s.id || "otro"; rec.sedeHow = s.id ? s.how : "sin reconocer"; }
    return rec;
  }

  // ---------- Períodos de cada OC ----------
  // weeklies: Excel semanales de Grupo L del mes (GrupoL.parseWeekly)
  // today: con Grupo L se agrega la semana en curso aunque todavía no esté su Excel
  function periodsFor(cliente, anio, mes, weeklies, today) {
    if (cliente === "cookmaster") return [P.quincena(anio, mes, 1), P.quincena(anio, mes, 2)];
    const out = [], seen = new Set(), last = P.lastDay(anio, mes);
    for (const w of weeklies || []) {
      if (!w || w.error || !w.desde || !w.hasta) continue;
      const a = Math.max(w.desde.y * 10000 + w.desde.m * 100 + w.desde.d, anio * 10000 + mes * 100 + 1);
      const b = Math.min(w.hasta.y * 10000 + w.hasta.m * 100 + w.hasta.d, anio * 10000 + mes * 100 + last);
      if (a > b) continue;
      const f = (k) => ({ y: Math.floor(k / 10000), m: Math.floor(k / 100) % 100, d: k % 100 });
      const p = P.range(f(a), f(b), "semanal", "semana del Excel");
      if (!seen.has(P.id(p))) { seen.add(P.id(p)); out.push(p); }
    }
    if (today) {
      const w = P.semanaActual(today);
      P.splitByMonth(w.desde, w.hasta, "semanal", "semana en curso").forEach((p) => {
        if (p.year !== anio || p.month !== mes) return;
        const r = { desde: P.startOf(p), hasta: P.endOf(p) };
        if (!out.some((x) => P.overlaps(r, { desde: P.startOf(x), hasta: P.endOf(x) }))) out.push(p);
      });
    }
    return out.sort((x, y) => P.id(x) < P.id(y) ? -1 : 1);
  }
  // ¿La unidad corresponde al período a facturar hoy? Cook Master: la quincena de P.quincenaActual; Grupo L: la semana
  // (lunes a sábado) de hoy.
  function esActual(unit, today) {
    const p = unit.periodo; if (!p) return false;
    if (unit.cliente === "cookmaster") return P.same(p, P.quincenaActual(today));
    return P.overlaps({ desde: P.startOf(p), hasta: P.endOf(p) }, P.semanaActual(today));
  }
  // Texto del período a facturar hoy de cada cliente
  function periodoActual(cliente, today) {
    if (cliente === "cookmaster") { const q = P.quincenaActual(today); return { periodo: q, texto: q.label + " de " + P.MESES[q.month - 1].toLowerCase() + " (" + P.text(q) + "/" + q.month + ")", factura: (q.from === 1 ? 15 : q.to) + "/" + q.month }; }
    const w = P.semanaActual(today);
    return { semana: w, texto: "semana del " + w.desde.d + "/" + w.desde.m + " al " + w.hasta.d + "/" + w.hasta.m, factura: w.hasta.d + "/" + w.hasta.m };
  }
  const ended = (p, today) => { const e = P.endOf(p), t = today || new Date(); return new Date(e.y, e.m - 1, e.d, 23, 59) < t; };
  const started = (p, today) => { const t = today || new Date(); return new Date(p.year, p.month - 1, p.from) <= t; };

  // ---------- Unidades de facturación ----------
  const unitKey = (cliente, oc, p) => cliente + "|" + P.cleanOc(oc) + "|" + P.id(p);
  // scan: {meses: [{anio, mes, clientes: {cookmaster: {ocs}, grupol: {ocs, semanas}}}]}
  // estados: {clave de la unidad: lo guardado (factura, fila de la planilla)}
  // ctx (opcional): {workbook, weeklies} para saber si ya están los despachos del período en el Excel, y
  //   filasPlanilla() -> {at, hojas} (lo leído de la planilla de Facturación) para cruzar con lo que cargaron otras personas
  function units(scan, estados, today, ctx) {
    estados = estados || {}; today = today || new Date();
    const out = [], seen = new Set();
    for (const m of (scan && scan.meses) || []) {
      for (const cid of Object.keys(CLIENTES)) {
        const c = (m.clientes || {})[cid]; if (!c) continue;
        for (const oc of c.ocs || []) {
          for (const p of periodsFor(cid, m.anio, m.mes, c.semanas, today)) {
            const k = unitKey(cid, oc.numero, p); if (seen.has(k)) continue; seen.add(k);
            const u = { key: k, cliente: cid, oc, periodo: p, estado: estados[k] || null, anio: m.anio, mes: m.mes, ended: ended(p, today), started: started(p, today) };
            if (ctx) {
              const d = despachos(u, ctx);
              // Un pedazo de semana de Grupo L que ya terminó sin ninguna entrega no se factura: no se muestra (salvo que ya
              // tenga algo guardado).
              if (d.vacia && u.ended && !u.estado) continue;
              u.excel = { ok: !d.error && d.rows.length > 0, texto: d.error || d.info || "" };
            }
            out.push(u);
          }
        }
      }
    }
    const pl = ctx && ctx.filasPlanilla && ctx.filasPlanilla();
    if (pl && pl.hojas) C.cruzar(out, pl.hojas, pl.at, today);
    out.forEach((u) => { u.progreso = progress(u); });
    return out.sort((a, b) => (b.anio * 100 + b.mes) - (a.anio * 100 + a.mes) || (a.cliente < b.cliente ? -1 : a.cliente > b.cliente ? 1 : 0) ||
      String(a.oc.numero).localeCompare(String(b.oc.numero), undefined, { numeric: true }) || (P.id(a.periodo) < P.id(b.periodo) ? -1 : 1));
  }

  // ---------- Despachos (Excel) de una unidad ----------
  // Excel semanales de Grupo L para el período de la unidad: los de su mes y, si ninguno cubre el período (semana que
  // cruza de mes), también los de la carpeta del mes anterior y del siguiente. GrupoL.totals filtra por fecha y no cuenta
  // dos veces la misma sucursal y día.
  function semanasDe(unit, ctx) {
    const p = unit.periodo, r = { desde: P.startOf(p), hasta: P.endOf(p) };
    const de = (a, m) => (ctx.weeklies && ctx.weeklies(a, m)) || [];
    const cubre = (w) => w && !w.error && w.desde && w.hasta && P.overlaps({ desde: w.desde, hasta: w.hasta }, r);
    const own = de(unit.anio, unit.mes);
    if (own.some(cubre)) return own;
    const otros = [-1, 1].flatMap((k) => { const d = new Date(unit.anio, unit.mes - 1 + k, 1); return de(d.getFullYear(), d.getMonth() + 1); }).filter(cubre);
    return own.concat(otros);
  }
  // ctx: {workbook(anio, mes) -> Xlsx de Cook Master | null, weeklies(anio, mes) -> [Excel semanales de Grupo L]}
  function despachos(unit, ctx) {
    const p = unit.periodo, oc = unit.oc;
    if (unit.cliente === "grupol") {
      const ws = semanasDe(unit, ctx);
      if (!ws.length) return { rows: [], error: "Todavía no hay Excel de despachos de Grupo L para este mes.", missing: true };
      const t = G.totals(ws, P.startOf(p), P.endOf(p));
      if (!t.dias) {
        // vacia: el Excel de esa semana ya tiene entregas en otros días, pero ninguna en este pedazo (p. ej. el lunes 30
        // de una semana que sigue en el mes siguiente). Si la semana entera está sin entregas, es que todavía no se cargó.
        const r = { desde: P.startOf(p), hasta: P.endOf(p) };
        const vacia = ws.some((w) => w && !w.error && w.desde && w.hasta && P.overlaps({ desde: w.desde, hasta: w.hasta }, r) && G.totals([w], w.desde, w.hasta).dias > 0);
        return { rows: [], error: "El Excel de despachos no tiene entregas del " + P.text(p) + ".", missing: true, vacia };
      }
      return { rows: t.rows, info: "Excel semanal de Grupo L: " + t.dias + (t.dias === 1 ? " día" : " días") + " con entregas", warnings: [], dias: t.dias };
    }
    const wb = ctx.workbook && ctx.workbook(unit.anio, unit.mes);
    if (!wb) return { rows: [], error: "Todavía no está el Excel de despachos de Cook Master de este mes en Drive.", missing: true };
    const cl = D.clientById(oc.sede) || D.clientById("otro"), r = { from: p.from, to: p.to };
    let res;
    if (cl.kind === "oc") {
      const sheet = oc.otherSheet || D.findOtherSheet(wb, oc.delivery);
      res = sheet ? Object.assign(D.extractOther(wb, sheet, r, p.month), { sheet, auto: !oc.otherSheet })
        : { rows: [], error: "No encontré en el Excel la hoja de esta sede (" + sedeNombre(oc) + "): elegila a mano.", missing: true, needSheet: true };
    } else res = D.extractTable(wb, cl, r, p.month);
    return Object.assign({ warnings: [] }, res);
  }

  // ---------- Cantidades por producto de la OC ----------
  // rows: [{name, key, sum}] (filas del Excel de despachos). Devuelve {qty: [por producto de la OC], pending: [filas sin asignar]}
  function qtyByItem(rows, items, aliases, overrides) {
    const qty = items.map(() => 0), pending = [];
    const matches = O.matchRows(rows, items, aliases || {}, overrides || {});
    rows.forEach((r, k) => {
      const t = matches[k].target;
      if (t === null || t === undefined) { if (r.sum > 0) pending.push({ name: r.name, sum: r.sum, suggestions: matches[k].suggestions }); return; }
      if (t >= 0) qty[t] = O.round(qty[t] + (r.sum || 0), 3);
    });
    return { qty, pending, matches };
  }

  // ---------- Tabla de facturación ----------
  function billing(items, qty) {
    const rows = qty.map((q) => ({ sum: q || 0 })), matches = qty.map((_, i) => ({ target: i }));
    return O.buildInvoice(items, rows, matches);
  }
  // Cantidades a facturar de una unidad: las del Excel de despachos del período.
  // Devuelve {qty, pending, source: "excel" | "none", info, error, sheet}
  function quantities(unit, ctx, aliases) {
    const items = unit.oc.items || [], d = despachos(unit, ctx);
    if (!d.error && d.rows.length) { const q = qtyByItem(d.rows, items, aliases); return { qty: q.qty, pending: q.pending, source: "excel", info: d.info || "", sheet: d.sheet || "", auto: !!d.auto, warnings: d.warnings || [] }; }
    return { qty: items.map(() => 0), pending: [], source: "none", error: d.error || "No hay despachos de este período en el Excel.", needSheet: !!d.needSheet };
  }

  // ---------- Planilla de Facturación ----------
  const rangoCorto = (p) => (P.crosses(p) ? p.from + "/" + p.month + " al " + p.to + "/" + p.toMonth : p.from + " al " + p.to + "/" + p.month);
  function descripcion(unit) {
    if (unit.cliente === "grupol") return "Grupo L (sem " + rangoCorto(unit.periodo) + ")";
    return ("Cook Master OC " + unit.oc.numero + " (" + rangoCorto(unit.periodo) + ") " + sedeLabel(unit.oc)).trim();
  }
  // Control de la factura leída contra la tabla de facturación. sinTabla: no hay cantidades para comparar el total.
  function checkInvoice(inv, bill, cliente) {
    const out = [];
    if (!inv || !inv.ok) return { ok: false, notes: ["No pude leer el importe total de la factura."] };
    const tol = Math.max(1, ((bill && bill.total) || 0) * 0.0005), sinTabla = !(bill && bill.total > 0);
    if (!sinTabla) {
      const d = O.round(inv.total - bill.total, 2);
      if (Math.abs(d) > tol) out.push("El total de la factura ($ " + O.fmtMoney(inv.total) + ") no coincide con la tabla de facturación ($ " + O.fmtMoney(bill.total) + "): diferencia $ " + O.fmtMoney(Math.abs(d)) + ".");
    }
    if (inv.receptor) {
      const okRec = cliente === "grupol" ? /TEYLEM|GRUPO\s*L|BLUE CATERING|EQUIS QUINCE|FORAIN|LOGISTICAL|ATLANTICO/i.test(inv.receptor) : /COOK\s*MASTER/i.test(inv.receptor);
      if (!okRec) out.push("La factura está a nombre de «" + inv.receptor + "», que no parece " + CLIENTES[cliente].nombre + ".");
    }
    if (inv.sign < 0) out.push("Es una nota de crédito: en la planilla se anota en negativo.");
    return { ok: out.length === 0, notes: out, sinTabla };
  }
  // Fila para la planilla (las columnas REMITOS ENV y FC quedan como estén: la página ya no manda mails)
  function filaPlanilla(unit, inv, descr) {
    const s = inv.sign < 0 ? -1 : 1, F = req("./factparse.js", "FactParse");
    return {
      fecha: inv.date, numero: String(Number(inv.numero || 0) || ""), tipo: F.planillaTipo(inv.code, inv.asociado) || inv.letter || "",
      descripcion: descr || descripcion(unit), subtotal: O.round(s * (inv.neto != null ? inv.neto : inv.total - (inv.iva || 0)), 2),
      iva: O.round(s * (inv.iva || 0), 2), total: O.round(s * inv.total, 2), estado: "DEBE"
    };
  }

  // ---------- Progreso de una unidad ----------
  // Pasos: Excel (despachos del período en Drive) y Factura (en la planilla de Facturación).
  // La factura cuenta como hecha si está en la planilla, la haya cargado quien sea (unit.hoja, de Cruce.cruzar), o si se
  // cargó desde la página y la planilla todavía no se volvió a leer. Si la planilla ya se leyó después y esa fila no está
  // o se anuló con una nota de crédito, vuelve a quedar pendiente.
  // Devuelve {pasos: [{id, label, estado: "hecho" | "listo" | "falta", texto}], completa, factura, boton: "ver" | "fila" | "cargar", aviso}
  const nros = (fs) => fs.map((f) => f.numero + (f.tipo ? " " + f.tipo : "")).join(" y ");
  function progress(unit) {
    const f = unit.estado || {}, x = unit.excel || {}, fac = f.factura, fila = !!(f.planilla && f.planilla.fila), H = unit.hoja || null;
    const nro = fac ? (fac.nro || fac.numero) : "";
    let estado, texto, boton = "cargar", aviso = "";
    if (H && H.estado === "facturada") {
      estado = "hecho"; boton = "ver";
      texto = "N.º " + nros(H.activas) + " · $ " + O.fmtMoney(H.total) + " · en la planilla";
    } else if (fac && fila && H && H.localAnulada) {
      estado = x.ok ? "listo" : "falta";
      texto = "La N.º " + nro + " se anuló con una nota de crédito: falta la factura nueva";
      aviso = "Según la planilla, la factura N.º " + nro + " se anuló con una nota de crédito. Cargá la factura nueva.";
    } else if (fac && fila && H && !H.local && H.leida > (f.actualizado || 0) + 120000) {
      estado = "listo"; boton = "fila";
      texto = "N.º " + nro + " · no aparece en la planilla";
      aviso = "La factura N.º " + nro + " se cargó desde la página (fila " + f.planilla.fila + "), pero al leer la planilla no aparece: puede que hayan borrado o cambiado esa fila. Revisá la planilla o tocá «Agregar la fila a la planilla».";
    } else if (fac && fila) {
      estado = "hecho"; boton = "ver";
      texto = "N.º " + nro + " · $ " + O.fmtMoney(fac.total) + " · en la planilla";
    } else if (fac) {
      estado = "listo"; boton = "fila";
      texto = "N.º " + nro + " · $ " + O.fmtMoney(fac.total) + " · falta la fila en la planilla";
    } else if (H && H.estado === "anulada") {
      estado = x.ok ? "listo" : "falta";
      texto = "La N.º " + nros(H.anuladas) + " se anuló con una nota de crédito: falta la factura nueva";
    } else {
      estado = x.ok ? "listo" : "falta";
      texto = x.ok ? "Lista para facturar" : "Falta cargar la factura";
    }
    const pasos = [
      { id: "excel", label: "Excel", estado: x.ok ? "hecho" : "falta", texto: x.ok ? "Despachos del período en el Excel" : x.texto || "Falta el Excel de despachos" },
      { id: "factura", label: "Factura", estado, texto }
    ];
    const completa = estado === "hecho";
    return { pasos, completa, factura: !!fac, boton, aviso, siguiente: completa ? null : "factura" };
  }

  const api = { CLIENTES, clienteDe, SEDE_PLANILLA, sedeLabel, sedeNombre, ocRecord, periodsFor, esActual, periodoActual, units, unitKey, despachos, qtyByItem, billing, quantities, descripcion, rangoCorto, checkInvoice, filaPlanilla, progress, ended };
  if (typeof module === "object" && module.exports) module.exports = api; else root.Flujo = api;
})(typeof self !== "undefined" ? self : this);
