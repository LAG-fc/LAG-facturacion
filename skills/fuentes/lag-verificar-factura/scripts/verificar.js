#!/usr/bin/env node
// verificar.js — Controla una factura (o nota de crédito) de ARCA contra la OC, los despachos y la planilla de Facturación.
//
// Uso:
//   node verificar.js --factura factura.pdf [--factura otra.pdf]
//                     --ocs [AAAA-MM:]oc.pdf-o-carpeta ...          PDF de la OC (AAAA-MM: mes de la carpeta de Drive)
//                     [--despachos [AAAA-MM:]despachos.xlsx]         Cook Master: Excel de despachos del mes
//                     [--semanales carpeta-o-xlsx ...]               Grupo L: Excel semanales
//                     [--planilla planilla.json ...]                 lo leído de la planilla (las dos hojas)
//                     [--periodo "16 al 30/11"]                      si no, se deduce (planilla, importe o fecha)
//                     [--sede cc]                                    sede de Cook Master, si la OC no la dice bien
//                     [--hoy AAAA-MM-DD] [--json]
// Solo lee archivos locales: no guarda la factura en Drive ni la carga en la planilla.
"use strict";
const path = require("path");
const L = require("./lib/lag.js");
const { P, C, F, OC, FP } = L;

const r2 = (n) => Math.round(n * 100) / 100;
const k = (o) => (o ? o.y * 10000 + o.m * 100 + o.d : 0);
const fmtRate = (r) => OC.fmtRate(r);
const nombreCli = (c) => (c === "grupol" ? "Grupo L" : c === "cookmaster" ? "Cook Master" : "cliente desconocido");
const deFecha = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || "")); return m ? { y: +m[3], m: +m[2], d: +m[1] } : null; };

(async () => {
  const a = L.args(process.argv.slice(2)), hoy = L.hoy(a.hoy);
  const facturas = L.archivos(a.factura, /\.pdf$/i);
  if (!facturas.length) throw new Error("Falta --factura (el PDF de ARCA).");
  const ent = await L.entradas(a, hoy), avisosGen = ent.avisos.slice();
  const ctx = L.contexto(ent.pl, { semanas: ent.semanas, libros: ent.libros });
  const resultados = [];

  for (const archivo of facturas) {
    const R = { archivo: path.basename(archivo), errores: [], avisos: [], ok: [] };
    resultados.push(R);
    let inv;
    try { inv = await L.leerFactura(archivo); } catch (e) { R.errores.push("No pude leer el PDF: " + e.message); continue; }
    if (!inv.ok) { R.errores.push("No encontré el «Importe Total» en el PDF: ¿es una factura de ARCA?"); continue; }
    const esNC = inv.sign < 0, fecha = deFecha(inv.date);
    R.factura = { tipo: inv.kind || ("Cód. " + (inv.code || "?")), letra: inv.letter || "", numero: (inv.pv || "?????") + "-" + (inv.numero || "????????"), fecha: inv.date,
      emisor: inv.emisor || "", receptor: inv.receptor || "", neto: inv.neto, ivas: inv.ivas || [], iva: inv.iva, otros: inv.otros || 0, total: inv.total,
      cae: inv.cae || "", asociado: inv.asociado || "", tipoPlanilla: inv.tipoPlanilla, esNC };

    // ---- 1. La factura en sí ----
    const cliente = L.clienteDeFactura(inv) || (() => { const cs = [...new Set(ent.ocs.map((o) => o.cliente))]; return cs.length === 1 ? cs[0] : null; })();
    R.cliente = cliente;
    if (!L.clienteDeFactura(inv)) R.avisos.push("El receptor «" + (inv.receptor || "no se lee") + "» no es Cook Master ni Grupo L (TEYLEM S.A.)" + (cliente ? "; tomo " + nombreCli(cliente) + " por la OC." : "."));
    if (inv.neto != null && Math.abs(r2(inv.neto + inv.iva + (inv.otros || 0)) - inv.total) > 0.05)
      R.errores.push("En el PDF, neto + IVA no da el total: " + L.$(inv.neto) + " + " + L.$(inv.iva) + (inv.otros ? " + otros " + L.$(inv.otros) : "") + " = " + L.$(r2(inv.neto + inv.iva + (inv.otros || 0))) + " y el total dice " + L.$(inv.total) + ".");
    for (const x of inv.ivas || []) {
      if (![2.5, 5, 10.5, 21, 27].includes(x.rate)) R.avisos.push("Alícuota de IVA poco común: " + fmtRate(x.rate) + ".");
    }
    if (!inv.cae) R.avisos.push("No encontré el CAE en el PDF: fijate que sea la factura autorizada por ARCA y no una vista previa.");
    if (esNC && !inv.asociado) R.avisos.push("Es una nota de crédito pero no encontré qué factura anula («Comprobante asociado»).");

    // ---- 2. La OC y el período ----
    const nombre = FP.parseName(R.archivo), ocEnNombre = (/_OC(\d+)/i.exec(R.archivo) || [])[1] || "";
    let ocs = ent.ocs.filter((o) => !cliente || o.cliente === cliente);
    if (ocEnNombre && ocs.some((o) => P.cleanOc(o.numero) === P.cleanOc(ocEnNombre))) ocs = ocs.filter((o) => P.cleanOc(o.numero) === P.cleanOc(ocEnNombre));
    const us = ocs.length ? L.unidades(ocs, ent.pl, hoy, { semanas: ent.semanas, libros: ent.libros }).filter((u) => !u.noCorresponde) : [];

    // la fila de la planilla de esta factura (si ya está)
    let hoja = null, filaPl = null;
    if (ent.pl) {
      hoja = L.hojaDeEmisor(inv, ent.pl.hojas);
      if (!hoja) R.avisos.push("No sé en qué hoja de la planilla va: el emisor «" + (inv.emisor || "no se lee") + "» no coincide con ninguna hoja.");
      else {
        const filas = hoja.filas.map((r) => C.leerFila(r, hoja, hoy));
        const serie = (t) => (/EA/.test(t) ? "EA" : "A");
        filaPl = filas.filter((f) => String(+f.numero) === String(+inv.numero) && (esNC ? f.esNC : !f.esNC) && serie(f.tipoKey.replace(/^NC(FC)?/, "")) === serie(String(inv.tipoPlanilla).toUpperCase().replace(/\s/g, "").replace(/^NC(FC)?/, "")));
        if (filaPl.length > 1) R.avisos.push("La " + inv.tipoPlanilla + " " + (+inv.numero) + " aparece " + filaPl.length + " veces en la hoja «" + hoja.nombre + "» (filas " + filaPl.map((f) => f.fila).join(", ") + ").");
        filaPl = filaPl[0] || null;
      }
    }

    // período: --periodo, o la descripción de la planilla, o el importe, o la fecha
    let u = null, porQue = "";
    const cand = us.map((x) => {
      const q = (x.oc.items || []).length ? F.quantities(x, ctx) : { qty: [], pending: [], source: "none", error: "Sin el PDF de la OC no tengo precios." };
      const bill = F.billing(x.oc.items || [], q.qty);
      return { u: x, q, bill };
    });
    const tolDe = (c) => Math.max(1, c.bill.total * 0.0005), coincide = (c) => c.bill.total > 0 && Math.abs(c.bill.total - Math.abs(inv.total)) <= tolDe(c);
    // candidatos que corresponden a una fila (con OC) o a un período (en cada OC); entre varios, el que coincide en importe
    const elegir = (fila, motivo) => {
      const ocsF = fila.oc ? [fila.oc] : [...new Set(cand.map((c) => P.cleanOc(c.u.oc.numero)))];
      const ids = new Set(ocsF.flatMap((o) => C.unidadesDe(Object.assign({}, fila, { oc: o }), us).map((x) => x.key)));
      const cs = cand.filter((x) => ids.has(x.u.key));
      const c = cs.find(coincide) || cs[0];
      if (c) { u = c; porQue = motivo + (cs.length > 1 ? (coincide(c) ? " y el importe" : " (hay " + cs.length + " OC con ese período y ninguna coincide en importe: tomé la primera)") : ""); }
      return !!c;
    };
    if (a.periodo && a.periodo !== true) {
      const rango = C.periodoDe(String(a.periodo), fecha || { y: hoy.getFullYear(), m: hoy.getMonth() + 1, d: hoy.getDate() });
      if (!rango) R.errores.push("No entendí --periodo «" + a.periodo + "» (por ejemplo «16 al 30/11» o «1 al 5/12»).");
      else if (!elegir({ cliente, oc: null, rango, fecha }, "el período indicado")) R.avisos.push("Ninguna OC dada tiene el período «" + a.periodo + "».");
    }
    if (!u && filaPl && filaPl.cliente && (filaPl.rango || filaPl.oc)) elegir(filaPl, "la descripción de la fila " + filaPl.fila + " de la planilla");
    if (!u && cand.length) {
      const porImporte = cand.filter(coincide);
      const porFecha = fecha ? cand.filter((c) => k(P.endOf(c.u.periodo)) === k(fecha)) : [];
      const contiene = fecha ? cand.filter((c) => k(P.startOf(c.u.periodo)) <= k(fecha) && k(fecha) <= k(P.endOf(c.u.periodo))) : [];
      if (porImporte.length === 1) { u = porImporte[0]; porQue = "el importe (coincide con lo despachado en ese período)"; }
      else if (porImporte.length > 1 && fecha) { u = porImporte.find((c) => porFecha.includes(c)) || porImporte[0]; porQue = "el importe y la fecha"; }
      else if (porFecha.length === 1) { u = porFecha[0]; porQue = "la fecha de la factura (último día del período)"; }
      else if (contiene.length === 1) { u = contiene[0]; porQue = "la fecha de la factura (dentro del período)"; }
      else if (cand.length === 1) { u = cand[0]; porQue = "es el único período de la OC"; }
      else {
        // Ninguno coincide exacto: el de importe más parecido (hasta 5 %), entre los períodos terminados hasta 45 días antes
        // de la factura y con las mismas alícuotas de IVA. Si dos quedan parecidos, no se elige: mejor preguntar.
        const tasas = (xs) => xs.map((i) => i.rate).sort().join("|");
        const fk = fecha ? Date.UTC(fecha.y, fecha.m - 1, fecha.d) : null;
        const cerca = cand.filter((c) => c.bill.total > 0 && (!fk || ((fk - Date.UTC(P.endOf(c.u.periodo).y, P.endOf(c.u.periodo).m - 1, P.endOf(c.u.periodo).d)) / 864e5 >= -16 &&
          (fk - Date.UTC(P.endOf(c.u.periodo).y, P.endOf(c.u.periodo).m - 1, P.endOf(c.u.periodo).d)) / 864e5 <= 45)))
          .map((c) => ({ c, rel: Math.abs(c.bill.total - Math.abs(inv.total)) / Math.abs(inv.total), mismas: tasas(c.bill.ivas) === tasas(inv.ivas || []) }))
          .sort((x, y) => (y.mismas - x.mismas) || (x.rel - y.rel));
        if (cerca.length && cerca[0].rel <= 0.05 && (cerca.length === 1 || cerca[1].rel - cerca[0].rel >= 0.02 || cerca[1].mismas < cerca[0].mismas)) {
          u = cerca[0].c; porQue = "el importe más parecido (difiere un " + (cerca[0].rel * 100).toFixed(1).replace(".", ",") + " %; ninguno coincide exacto)";
        } else if (new Set(cand.map((c) => c.u.oc.numero)).size === 1 && fecha) {
          const antes = cand.filter((c) => k(P.endOf(c.u.periodo)) <= k(fecha)).sort((x, y) => k(P.endOf(y.u.periodo)) - k(P.endOf(x.u.periodo)));
          if (antes.length) { u = antes[0]; porQue = "el último período terminado antes de la fecha de la factura (el importe no coincide con ninguno)"; }
        }
      }
    }
    if (!ent.ocs.length) R.avisos.push("No pasaste la OC: no puedo comparar precios ni cantidades. Bajala de Drive (Facturacion/<Mes>/<Cliente>) y volvé a correr con --ocs.");
    else if (!us.length) R.avisos.push("Ninguna OC dada es de " + nombreCli(cliente) + (ocEnNombre ? " (el nombre del archivo dice OC " + ocEnNombre + ")" : "") + ".");
    else if (!u) R.avisos.push("No pude saber de qué OC y período es la factura (el importe no coincide con ninguno de los " + cand.length + " períodos de las OC dadas). Pasá solo la OC de esta factura en --ocs y el período con --periodo «16 al 30/11».");

    // ---- 3. Comparación con la OC y los despachos ----
    if (u) {
      const x = u.u, bill = u.bill, q = u.q;
      R.unidad = { oc: x.oc.numero, sede: x.cliente === "cookmaster" ? F.sedeNombre(x.oc) : "", periodo: L.textoPeriodo(x), desde: L.ymd(P.startOf(x.periodo)), hasta: L.ymd(P.endOf(x.periodo)), porQue,
        carpeta: "Mi unidad/" + P.folderPath(x.cliente, x.periodo), archivoDrive: ((/(\d{11}_\d{3}_\d{5}_\d{8})/.exec(R.archivo) || [])[1] || R.archivo.replace(/\.pdf$/i, "").replace(/_OC\d+$/i, "")) + "_OC" + x.oc.numero + ".pdf" };
      R.tabla = { fuente: q.source === "excel" ? (q.info || "Excel de despachos") + (q.sheet ? " (hoja «" + q.sheet + "»)" : "") : "", error: q.source === "excel" ? "" : q.error || "",
        lineas: bill.lines.map((l) => ({ producto: l.desc, cantidad: l.qty, precio: l.price, iva: l.iva, importe: l.importe })), subtotal: bill.subtotal, ivas: bill.ivas, total: bill.total,
        sinAsignar: (q.pending || []).map((p) => ({ nombre: p.name, cantidad: p.sum })) };
      if (esNC) {
        R.tabla.lineas = [];
        R.ok.push("Es una nota de crédito: no se compara con los despachos" + (inv.asociado ? " (anula la factura " + inv.asociado + ")" : "") + ".");
      } else if (q.source !== "excel") {
        R.avisos.push("No pude armar la tabla de facturación del período: " + (q.error || "sin despachos") + " Comparé solo lo que se puede sin cantidades.");
      } else {
        const chk = F.checkInvoice(inv, bill, x.cliente);
        const tol = Math.max(1, bill.total * 0.0005);
        const dif = (t, f, e) => ({ concepto: t, factura: f, esperado: e, diferencia: f === null || f === undefined || e === null || e === undefined ? null : r2(f - e) });
        R.comparacion = [dif("Neto gravado", inv.neto, bill.subtotal)];
        const tasas = [...new Set([...(inv.ivas || []).map((i) => i.rate), ...bill.ivas.map((i) => i.rate)])].sort((p, s) => s - p);
        tasas.forEach((t) => R.comparacion.push(dif("IVA " + fmtRate(t), ((inv.ivas || []).find((i) => i.rate === t) || { amount: 0 }).amount, (bill.ivas.find((i) => i.rate === t) || { amount: 0 }).amount)));
        R.comparacion.push(dif("Total", inv.total, bill.total));
        const malas = R.comparacion.filter((c) => c.diferencia !== null && Math.abs(c.diferencia) > tol);
        if (!malas.length) R.ok.push("Neto, IVA y total coinciden con lo despachado en el período a los precios de la OC.");
        else {
          malas.forEach((c) => R.errores.push(c.concepto + ": la factura dice " + L.$(c.factura) + " y según la OC y los despachos da " + L.$(c.esperado) + " (diferencia " + L.$(c.diferencia) + ")."));
          // pista: ¿la diferencia del neto es una cantidad justa de un producto? (unidades enteras o kilos con 2 decimales)
          const dn = Math.abs((inv.neto != null ? inv.neto : inv.total - inv.iva) - bill.subtotal);
          for (const l of bill.lines) {
            const n = dn / l.price;
            if (n > 0 && n <= l.qty * 1.5 && Math.abs(n * 100 - Math.round(n * 100)) < 0.01) {
              R.avisos.push("La diferencia del neto (" + L.$(dn) + ") equivale justo a " + OC.fmtMoney(n).replace(/,00$/, "") + " de «" + l.desc + "» a " + L.$(l.price) + ": puede que esa cantidad no coincida entre la factura y el Excel (o que el Excel se haya corregido después).");
              break;
            }
          }
          if (bill.unknownBase) R.avisos.push("Hay productos de la OC sin alícuota de IVA conocida (base " + L.$(bill.unknownBase) + "): el IVA esperado puede estar incompleto.");
        }
        chk.notes.filter((t) => !/^El total de la factura/.test(t)).forEach((t) => R.avisos.push(t));
        if (q.pending && q.pending.length) R.avisos.push("Hay productos en el Excel que no se pudieron asignar a la OC: " + q.pending.map((p) => "«" + p.name + "» (" + p.sum + ")").join(", ") + ". Si se facturaron, la tabla de arriba no los incluye.");
        if (bill.omitted && bill.omitted.length && bill.omitted.length < (x.oc.items || []).length) R.ok.push("Productos de la OC sin entregas en el período (no van en la factura): " + bill.omitted.join(", ") + ".");
      }
      // fecha: la factura se hace con fecha del último día del período (quincena) o del sábado (semana)
      const fin = P.endOf(x.periodo);
      if (fecha && !esNC) {
        const diasDesp = Math.round((Date.UTC(fecha.y, fecha.m - 1, fecha.d) - Date.UTC(fin.y, fin.m - 1, fin.d)) / 864e5);
        if (k(fecha) < k(P.startOf(x.periodo))) R.avisos.push("La fecha de la factura (" + inv.date + ") es anterior al período que factura.");
        else if (diasDesp < 0 && x.cliente === "cookmaster") R.avisos.push("La factura es del " + inv.date + ", antes de que termine la quincena (" + L.dmy(fin) + "): fijate que incluya las entregas hasta el " + L.dmy(fin) + ".");
        else if (diasDesp > 10) R.avisos.push("La factura es del " + inv.date + ", " + diasDesp + " días después del cierre del período (" + L.dmy(fin) + ").");
        else R.ok.push("La fecha (" + inv.date + ") corresponde al cierre del período (" + L.dmy(fin) + ").");
      }
      // ¿ya hay otra factura vigente para esta OC y período?
      const H = x.hoja;
      if (H && H.estado === "facturada" && !esNC) {
        const otras = H.activas.filter((f) => String(+f.numero) !== String(+inv.numero));
        if (otras.length) R.avisos.push("Según la planilla, esta OC y período ya tiene la factura " + otras.map((f) => (f.tipo || "") + " " + f.numero + " (" + L.$(f.total) + ", fila " + f.fila + " de " + f.hoja + ")").join(" y ") + ": esta sería una factura de más, salvo que sea el reemplazo de una anulada.");
      }
    }

    // ---- 4. La planilla ----
    // Nota de crédito: la factura que anula, en la misma hoja
    if (esNC && inv.asociado && ent.pl && hoja) {
      const nro = String(+String(inv.asociado).split("-").pop()), ea = /EA/i.test(String(inv.tipoPlanilla).replace(/\s/g, ""));
      const fac = hoja.filas.map((r) => C.leerFila(r, hoja, hoy)).find((f) => !f.esNC && String(+f.numero) === nro && /^EA/.test(f.tipoKey) === ea);
      if (!fac) R.avisos.push("La factura que anula (" + inv.asociado + ") no está en la hoja «" + hoja.nombre + "».");
      else {
        const dif = r2(Math.abs(fac.total || 0) - inv.total);
        if (Math.abs(dif) <= 1) R.ok.push("Anula entera la " + (fac.tipo || "") + " " + fac.numero + " (fila " + fac.fila + ", «" + fac.descripcion + "», " + L.$(fac.total) + ").");
        else if (dif > 0) R.avisos.push("Es una NC parcial: la " + (fac.tipo || "") + " " + fac.numero + " (fila " + fac.fila + ") es de " + L.$(fac.total) + " y la NC de " + L.$(inv.total) + "; la factura queda vigente por " + L.$(dif) + ".");
        else R.errores.push("La NC (" + L.$(inv.total) + ") es mayor que la factura que anula (" + (fac.tipo || "") + " " + fac.numero + ", " + L.$(fac.total) + ").");
        R.anula = { tipo: fac.tipo, numero: fac.numero, fila: fac.fila, total: fac.total, descripcion: fac.descripcion };
      }
    }
    if (ent.pl && hoja) {
      const s = esNC ? -1 : 1;
      const esperada = { subtotal: r2(s * (inv.neto != null ? inv.neto : inv.total - (inv.iva || 0))), iva: r2(s * (inv.iva || 0)), total: r2(s * inv.total) };
      if (filaPl) {
        const dif = ["subtotal", "iva", "total"].filter((c) => filaPl[c] === null || Math.abs(filaPl[c] - esperada[c]) > 1);
        R.planilla = { estado: "cargada", hoja: hoja.nombre, fila: filaPl.fila, descripcion: filaPl.descripcion, tipo: filaPl.tipo, subtotal: filaPl.subtotal, iva: filaPl.iva, total: filaPl.total, estadoCobro: filaPl.estado };
        if (dif.length) R.errores.push("En la planilla (hoja «" + hoja.nombre + "», fila " + filaPl.fila + ") " + dif.map((c) => c.replace("total", "el FINAL").replace("subtotal", "el subtotal").replace("iva", "el IVA") + " dice " + L.$(filaPl[c]) + " y la factura " + L.$(esperada[c])).join("; ") + ".");
        else R.ok.push("Está cargada en la planilla (hoja «" + hoja.nombre + "», fila " + filaPl.fila + ") con los mismos importes.");
        if (esNC && inv.tipoPlanilla && L.norm(filaPl.tipo).replace(/\s/g, "") !== L.norm(inv.tipoPlanilla).replace(/\s/g, "")) R.avisos.push("En TIPO FACT dice «" + filaPl.tipo + "»; para esta nota de crédito va «" + inv.tipoPlanilla + "».");
        if (u && filaPl.oc && P.cleanOc(filaPl.oc) !== P.cleanOc(u.u.oc.numero)) R.avisos.push("La descripción de la planilla dice OC " + filaPl.oc + ", pero la factura es de la OC " + u.u.oc.numero + ".");
      } else {
        R.planilla = { estado: "falta", hoja: hoja.nombre };
        if (u || esNC) {
          const fp = u ? F.filaPlanilla(u.u, inv) : { fecha: inv.date, numero: String(+inv.numero), tipo: inv.tipoPlanilla, descripcion: "", subtotal: esperada.subtotal, iva: esperada.iva, total: esperada.total, estado: "" };
          R.planilla.filaSugerida = Object.assign({ razon: hoja.razon[0] || "" }, fp);
        }
      }
    } else if (!ent.pl) R.avisos.push("No pasaste la planilla: no sé si la factura ya está cargada.");
  }

  if (a.json) { console.log(JSON.stringify({ resultados, avisos: avisosGen }, null, 1)); return; }

  // ---------- Salida en Markdown ----------
  const out = [];
  for (const R of resultados) {
    const f = R.factura;
    out.push("# " + (f ? (f.esNC ? "Nota de crédito " : "Factura ") + (f.letra || "") + " " + f.numero : R.archivo), "");
    if (!f) { R.errores.forEach((e) => out.push("- ✗ " + e)); out.push(""); continue; }
    const veredicto = R.errores.length ? "✗ **Tiene " + R.errores.length + " problema(s).**" : R.avisos.length ? "✔ **Sin errores**, con algo para mirar." : "✔ **Todo coincide.**";
    out.push(veredicto, "");
    out.push("- Archivo: " + R.archivo, "- Emisor: " + (f.emisor || "—") + " · Receptor: " + (f.receptor || "—"), "- Fecha: " + (f.fecha || "—") + " · CAE: " + (f.cae || "no encontrado") + (f.asociado ? " · Anula: " + f.asociado : ""),
      "- Neto " + L.$(f.neto) + " · " + (f.ivas.map((i) => "IVA " + fmtRate(i.rate) + " " + L.$(i.amount)).join(" · ") || "sin IVA") + (f.otros ? " · Otros " + L.$(f.otros) : "") + " · **Total " + L.$(f.total) + "**");
    if (R.unidad) out.push("- " + nombreCli(R.cliente) + " · OC " + R.unidad.oc + (R.unidad.sede ? " (" + R.unidad.sede + ")" : "") + " · " + R.unidad.periodo + " — período deducido por " + R.unidad.porQue);
    out.push("");
    if (R.errores.length) { out.push("## Problemas"); R.errores.forEach((e) => out.push("- ✗ " + e)); out.push(""); }
    if (R.avisos.length) { out.push("## Para mirar"); R.avisos.forEach((e) => out.push("- ⚠ " + e)); out.push(""); }
    if (R.ok.length) { out.push("## Bien"); R.ok.forEach((e) => out.push("- ✔ " + e)); out.push(""); }
    if (R.comparacion) {
      out.push("## Factura vs. OC y despachos", "", "| | Factura | Según OC + despachos | Diferencia |", "|---|---|---|---|");
      R.comparacion.forEach((c) => out.push("| " + c.concepto + " | " + L.$(c.factura) + " | " + L.$(c.esperado) + " | " + (c.diferencia === null ? "—" : Math.abs(c.diferencia) <= 1 ? "✔" : L.$(c.diferencia)) + " |"));
      out.push("");
    }
    if (R.tabla && R.tabla.lineas.length) {
      out.push("### Tabla de facturación del período" + (R.tabla.fuente ? " (" + R.tabla.fuente + ")" : ""), "", "| Producto | Cantidad | Precio | IVA | Importe |", "|---|---|---|---|---|");
      R.tabla.lineas.forEach((l) => out.push("| " + l.producto + " | " + OC.fmtMoney(l.cantidad).replace(/,00$/, "") + " | " + L.$(l.precio) + " | " + (l.iva === null || l.iva === undefined ? "?" : fmtRate(l.iva)) + " | " + L.$(l.importe) + " |"));
      out.push("| **Subtotal** | | | | **" + L.$(R.tabla.subtotal) + "** |");
      R.tabla.ivas.forEach((i) => out.push("| IVA " + fmtRate(i.rate) + " | | | | " + L.$(i.amount) + " |"));
      out.push("| **Total** | | | | **" + L.$(R.tabla.total) + "** |", "");
    }
    if (R.planilla) {
      out.push("## En la planilla de Facturación");
      if (R.planilla.estado === "cargada") out.push("Cargada en la hoja «" + R.planilla.hoja + "», fila " + R.planilla.fila + ": «" + R.planilla.descripcion + "» · " + L.$(R.planilla.total) + (R.planilla.estadoCobro ? " · " + R.planilla.estadoCobro : "") + ".");
      else {
        out.push("**Todavía no está cargada** (iría en la hoja «" + R.planilla.hoja + "»).");
        const s = R.planilla.filaSugerida;
        if (s) out.push("", "Fila sugerida (no se cargó nada):", "", "| Fecha | Nº FACT | TIPO FACT | RAZON SOCIAL | DESCRIPCIÓN | SUBTOTAL | IVA | FINAL | ESTADO |", "|---|---|---|---|---|---|---|---|---|",
          "| " + s.fecha + " | " + s.numero + " | " + s.tipo + " | " + s.razon + " | " + (s.descripcion || "(completar)") + " | " + L.$(s.subtotal) + " | " + L.$(s.iva) + " | " + L.$(s.total) + " | " + (s.estado || "") + " |");
      }
      out.push("");
    }
    if (R.unidad) out.push("Carpeta de Drive donde la guarda la página: `" + R.unidad.carpeta + "` (archivo `" + R.unidad.archivoDrive + "`).", "");
  }
  if (avisosGen.length) { out.push("## Avisos de lectura"); avisosGen.forEach((x) => out.push("- " + x)); out.push(""); }
  console.log(out.join("\n"));
})().catch((e) => { console.error("Error: " + (process.env.LAG_DEBUG ? e.stack : e.message)); process.exit(1); });
