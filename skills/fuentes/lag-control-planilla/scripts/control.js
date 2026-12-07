#!/usr/bin/env node
// control.js — Revisa la planilla de Facturación (las dos hojas) y lista errores, cosas para revisar, información y un resumen.
//
// Uso:
//   node control.js --planilla planilla.json [--planilla otra.json] [--hoy AAAA-MM-DD] [--desde AAAA-MM] [--json]
//     --planilla  lo leído de la planilla (get_spreadsheet con includeGridData, o get_values de cada hoja)
//     --desde     revisar solo las filas desde ese mes (por defecto, todas)
// Solo lee el archivo: no cambia nada en la planilla.
"use strict";
const L = require("./lib/lag.js");
const { C } = L;

const r2 = (n) => Math.round(n * 100) / 100;
const k = (o) => (o ? o.y * 10000 + o.m * 100 + o.d : 0);
const fechaTxt = (o) => (o ? o.d + "/" + o.m + "/" + o.y : "sin fecha");
const mesKey = (o) => (o ? o.y * 100 + o.m : 0);
const casi = (a, b) => a !== null && b !== null && Math.abs(Math.abs(a) - Math.abs(b)) <= Math.max(1, Math.abs(b) * 0.005);
const pct = (n) => n.toFixed(2).replace(".", ",") + " %";
// Alícuotas de IVA de ARCA; una factura con productos al 10,5 % y al 21 % da un promedio entre los dos
const ALICUOTAS = [0, 2.5, 5, 10.5, 21, 27];
const ivaRaro = (t) => !(t >= 10.45 && t <= 21.05) && !ALICUOTAS.some((a) => Math.abs(t - a) <= 0.05);

// Serie de numeración: las facturas A, eA, B y las notas de crédito tienen números propios
const base = (t) => (/^EA/.test(t) ? "eA" : /B$/.test(t) ? "B" : "A");
const serie = (f) => (f.ncRef ? "NC " + (f.ncRef.tipo === "EA" ? "eA" : f.ncRef.tipo) : f.esNC ? "NC " + base(f.tipoKey.replace(/^NC/, "")) : base(f.tipoKey));
const nombreFac = (f) => serie(f) + " " + (f.numero || "s/n");
const lugar = (f) => f.hoja + " fila " + f.fila + " (" + (f.ncRef ? "NC " + (f.numero || "s/n") + ", anula la " + (f.ncRef.tipo === "EA" ? "eA" : f.ncRef.tipo) + " " + f.ncRef.numero
  : (f.tipo || "sin tipo") + " " + (f.numero || "s/n")) + ")";
const queEs = (f) => { const p = (f.descripcion.match(/\(([^)]*)\)/) || [])[1]; return [f.oc ? "OC " + f.oc : "", p || (f.oc ? "" : f.descripcion)].filter(Boolean).join(", "); };

(async () => {
  const a = L.args(process.argv.slice(2)), hoy = L.hoy(a.hoy);
  if (!L.lista(a.planilla).length) throw new Error("Falta --planilla (lo leído de la planilla de Facturación).");
  const pl = L.planilla(L.lista(a.planilla).map(L.leerJson));
  let desde = 0;
  if (a.desde) { const m = /^(\d{4})-(\d{1,2})$/.exec(a.desde); if (!m) throw new Error("--desde va como AAAA-MM (por ejemplo 2026-10)."); desde = +m[1] * 100 + +m[2]; }
  const hoyK = k({ y: hoy.getFullYear(), m: hoy.getMonth() + 1, d: hoy.getDate() });

  const errores = [], avisos = [], info = [], resumen = [], cobranza = [];
  const add = (lst, f, texto, tipo) => lst.push({ hoja: f.hoja, fila: f.fila, donde: lugar(f), tipo, texto });
  const enRango = (f) => !desde || !f.fecha || mesKey(f.fecha) >= desde;

  const porHoja = [];
  for (const h of pl.hojas) {
    const todas = h.filas.map((r) => Object.assign(C.leerFila(r, h, hoy), { raw: r }));
    const filas = todas.filter(enRango);

    // ---- 1. Cada fila: cuentas, IVA, signo, fecha, descripción, razón social ----
    for (const f of filas) {
      const raw = f.raw, falta = [];
      if (f.subtotal === null) falta.push("el subtotal");
      if (f.iva === null) falta.push("el IVA");
      if (f.total === null) falta.push("el total (FINAL)");
      if (falta.length) add(errores, f, "Falta " + falta.join(", ").replace(/, ([^,]*)$/, " y $1") + " (o no es un número).", "importe");
      else if (Math.abs(r2(f.subtotal + f.iva) - f.total) > 1)
        add(errores, f, "Subtotal + IVA no da el total: " + L.$(f.subtotal) + " + " + L.$(f.iva) + " = " + L.$(r2(f.subtotal + f.iva)) + ", pero FINAL dice " + L.$(f.total) + " (diferencia " + L.$(r2(f.total - f.subtotal - f.iva)) + ").", "cuenta");
      if (f.subtotal && f.iva !== null && ivaRaro(Math.abs(f.iva / f.subtotal * 100)))
        add(avisos, f, "El IVA es el " + pct(Math.abs(f.iva / f.subtotal * 100)) + " del subtotal, que no es una alícuota de ARCA (10,5 %, 21 %, 2,5 %…) ni una mezcla de 10,5 % y 21 %.", "iva");
      if (f.ncRef && f.total !== null && f.total > 0) add(errores, f, "Es una nota de crédito pero el importe está en positivo (va en negativo).", "nc");
      if (!f.ncRef && f.total !== null && f.total < 0) add(avisos, f, "Importe negativo con tipo «" + (f.tipo || "vacío") + "»: si es una nota de crédito, en TIPO FACT va «NC FC<n.º de la factura que anula>» (o «NC eA<n>»).", "nc");
      if (!raw.fecha) add(avisos, f, "La fila no tiene fecha.", "fecha");
      else if (raw.fechaDudosa) add(errores, f, "Fecha rara: «" + (f.fecha ? fechaTxt(f.fecha) : raw.fecha) + "» (" + raw.fechaDudosa + ").", "fecha");
      else if (f.fecha && k(f.fecha) > hoyK) add(avisos, f, "La fecha " + fechaTxt(f.fecha) + " es posterior a hoy.", "fecha");
      else if (f.fecha && raw.bloqueMes) {
        const d = Math.abs(f.fecha.m - raw.bloqueMes);
        if (Math.min(d, 12 - d) > 1) add(avisos, f, "La fecha " + fechaTxt(f.fecha) + " está dentro del bloque de " + raw.bloque + " (el IVA de esa fila cuenta en el total de ese mes).", "fecha");
      }
      if (!f.cliente) add(avisos, f, "La descripción «" + f.descripcion + "» no dice el cliente (Cook Master / Grupo L): no se puede cruzar con las OC.", "descripcion");
      else if (f.cliente === "cookmaster" && !f.oc) add(avisos, f, "Fila de Cook Master sin número de OC: «" + f.descripcion + "».", "descripcion");
      // (Cook Master sin período se cruza igual: la app la asigna al último período de esa OC)
      else if (!f.rango && f.cliente === "grupol") add(avisos, f, "Fila de Grupo L sin período legible en la descripción «" + f.descripcion + "» (no se puede saber qué semana factura).", "descripcion");
      if (h.razon.length > 1 && raw.razon && L.norm(raw.razon) !== L.norm(h.razon[0]))
        add(avisos, f, "La razón social «" + raw.razon + "» no es la del resto de esta hoja («" + h.razon[0] + "»).", "razon");
    }

    // ---- 2. Números repetidos dentro de la misma serie ----
    const porNro = new Map();
    for (const f of filas) { if (!f.numero) continue; const kk = serie(f) + " " + (+f.numero || f.numero); if (!porNro.has(kk)) porNro.set(kk, []); porNro.get(kk).push(f); }
    for (const [kk, fs] of porNro) {
      if (fs.length < 2) continue;
      const iguales = fs.every((x) => casi(x.total, fs[0].total));
      errores.push({ hoja: h.nombre, fila: fs[0].fila, donde: h.nombre + " filas " + fs.map((x) => x.fila).join(" y "), tipo: "duplicada",
        texto: (iguales ? "La " + kk + " está cargada " + fs.length + " veces con el mismo importe (" + L.$(fs[0].total) + "): parece una fila repetida."
          : "El número " + kk + " aparece " + fs.length + " veces con importes distintos (" + fs.map((x) => L.$(x.total)).join(" / ") + ").") +
          " Descripciones: " + fs.map((x) => "fila " + x.fila + " «" + x.descripcion + "»").join("; ") + "." });
    }

    // ---- 3. Notas de crédito: qué factura anula cada una ----
    const facPorId = new Map();
    todas.filter((f) => !f.esNC && f.numero).forEach((f) => facPorId.set(serie(f) + " " + (+f.numero || f.numero), f));
    const ncsDe = new Map(), suma = (fac, nc) => { if (!ncsDe.has(fac)) ncsDe.set(fac, []); ncsDe.get(fac).push(nc); };
    for (const nc of todas.filter((f) => f.ncRef)) {
      const s = nc.ncRef.tipo === "EA" ? "eA" : nc.ncRef.tipo, fac = facPorId.get(s + " " + nc.ncRef.numero);
      if (!fac) { if (enRango(nc)) add(errores, nc, "Anula la " + s + " " + nc.ncRef.numero + ", pero esa factura no está en esta hoja (las NC van en la hoja de la misma razón social que la factura).", "nc"); continue; }
      suma(fac, nc);
      if (enRango(nc) && fac.oc && nc.oc && fac.oc !== nc.oc) add(avisos, nc, "Anula la " + nombreFac(fac) + " (OC " + fac.oc + "), pero su descripción dice OC " + nc.oc + ".", "nc");
    }
    // Importes negativos sin «NC FC<n>»: se busca la factura del mismo importe (como hace la app al cruzar)
    for (const f of todas.filter((x) => x.esNC && !x.ncRef && x.total !== null)) {
      const cand = todas.filter((v) => !v.esNC && casi(v.total, f.total) && (!f.cliente || v.cliente === f.cliente) && (!f.oc || !v.oc || v.oc === f.oc));
      if (cand.length === 1) { suma(cand[0], f); if (enRango(f)) info.push({ hoja: h.nombre, fila: f.fila, donde: lugar(f), tipo: "nc", texto: "Por el importe, parece la nota de crédito de la " + nombreFac(cand[0]) + " (fila " + cand[0].fila + ")." }); }
      else if (!enRango(f)) continue;
      else if (!cand.length) add(avisos, f, "Importe negativo de " + L.$(f.total) + " que no coincide con ninguna factura de esta hoja.", "nc");
      else info.push({ hoja: h.nombre, fila: f.fila, donde: lugar(f), tipo: "nc", texto: "Importe negativo: hay " + cand.length + " facturas con ese importe (" + cand.map(nombreFac).join(", ") + "); no se sabe cuál anula." });
    }
    for (const [fac, lst] of ncsDe) {
      const s = lst.reduce((t, x) => t + Math.abs(x.total || 0), 0), tot = Math.abs(fac.total || 0);
      fac.anulada = s >= tot * 0.98; fac.ncs = lst; fac.ncSuma = s;
    }
    porHoja.push({ h, todas, filas });

    // ---- 4. Totales de cada mes (la fila con el nombre del mes) ----
    for (const b of h.bloques) {
      const fs = h.filas.filter((r) => r.fila >= b.desde && r.fila <= b.hasta);
      if (desde && fs.length && fs.every((r) => { const f = C.fechaDe(r.fecha); return f && mesKey(f) < desde; })) continue;
      const sIva = r2(fs.reduce((t, r) => t + (C.importe(r.iva) || 0), 0)), sFin = r2(fs.reduce((t, r) => t + (C.importe(r.total) || 0), 0));
      const mal = [];
      if (b.iva !== null && Math.abs(sIva - b.iva) > 1) mal.push("IVA: la fila dice " + L.$(b.iva) + " y las filas suman " + L.$(sIva));
      if (b.final !== null && Math.abs(sFin - b.final) > 1) mal.push("FINAL: la fila dice " + L.$(b.final) + " y las filas suman " + L.$(sFin));
      if (mal.length) {
        // ¿Qué filas suma la fórmula? Busco un tramo seguido de filas que dé el total escrito
        let tramo = "";
        if (b.final !== null) {
          const cand = h.filas.filter((r) => r.fila >= b.desde - 40 && r.fila <= b.hasta);
          for (let i = 0; i < cand.length && !tramo; i++) {
            let t = 0;
            for (let j = i; j < cand.length; j++) { t += C.importe(cand[j].total) || 0; if (Math.abs(t - b.final) <= 1) { tramo = " La cifra escrita coincide con la suma de las filas " + cand[i].fila + " a " + cand[j].fila + ": revisá el rango de la fórmula SUM (debería ser " + b.desde + " a " + b.hasta + ")."; break; } }
          }
        }
        errores.push({ hoja: h.nombre, fila: b.fila, donde: h.nombre + " fila " + b.fila + " (total de " + b.nombre + ")", tipo: "total",
          texto: "El total de " + b.nombre + " no coincide con la suma de sus filas (" + b.desde + " a " + b.hasta + "): " + mal.join("; ") + "." + (tramo || " Puede que la fórmula SUM no abarque todas las filas del mes.") });
      }
      resumen.push({ hoja: h.nombre, mes: b.nombre, filas: fs.length, iva: sIva, final: sFin });
    }
    const abiertas = h.filas.filter((r) => !h.bloques.some((b) => r.fila >= b.desde && r.fila <= b.hasta));
    if (abiertas.length) resumen.push({ hoja: h.nombre, mes: abiertas[0].bloque, filas: abiertas.length, iva: r2(abiertas.reduce((t, r) => t + (C.importe(r.iva) || 0), 0)), final: r2(abiertas.reduce((t, r) => t + (C.importe(r.total) || 0), 0)) });

    // ---- 5. Números salteados de las facturas ----
    for (const s of ["A", "eA"]) {
      const ns = [...new Set(filas.filter((f) => !f.esNC && serie(f) === s && +f.numero).map((f) => +f.numero))].sort((x, y) => x - y);
      if (ns.length < 3) continue;
      const huecos = [];
      for (let i = 1; i < ns.length; i++) { const d = ns[i] - ns[i - 1]; if (d > 1 && d < 30) huecos.push(d === 2 ? String(ns[i] - 1) : (ns[i - 1] + 1) + "–" + (ns[i] - 1)); }
      if (!huecos.length) continue;
      const faltan = huecos.reduce((t, x) => t + (x.includes("–") ? +x.split("–")[1] - +x.split("–")[0] + 1 : 1), 0);
      info.push({ hoja: h.nombre, fila: null, donde: h.nombre, tipo: "numeracion", texto: huecos.length <= 6
        ? "Facturas " + s + " que no están en la hoja: " + huecos.join(", ") + ". Si esta razón social solo factura a Cook Master y Grupo L, puede faltar cargarlas."
        : "Faltan " + faltan + " números de factura " + s + " entre la " + ns[0] + " y la " + ns[ns.length - 1] + " (lo normal si esta razón social factura también a otros clientes). Los más nuevos: " + huecos.slice(-4).join(", ") + "." });
    }
  }

  // ---- 6. Facturas anuladas: ¿tienen reemplazo? (se busca en las dos hojas) ----
  const vivas = porHoja.flatMap((x) => x.todas.filter((f) => !f.esNC && !f.anulada));
  for (const { filas } of porHoja) {
    for (const fac of filas.filter((f) => f.ncs)) {
      const ncTxt = fac.ncs.map((x) => (x.ncRef ? "la NC " + x.numero : "la fila " + x.fila + " (" + L.$(x.total) + ")")).join(" + ");
      if (fac.ncSuma > Math.abs(fac.total || 0) * 1.02) { add(errores, fac, "Las notas de crédito (" + ncTxt + ") suman " + L.$(fac.ncSuma) + ", más que la factura (" + L.$(fac.total) + ").", "nc"); continue; }
      if (!fac.anulada) { info.push({ hoja: fac.hoja, fila: fac.fila, donde: lugar(fac), tipo: "nc", texto: "La " + nombreFac(fac) + " (" + queEs(fac) + ") tiene una nota de crédito parcial de " + L.$(fac.ncSuma) + " (" + ncTxt + "); queda vigente por " + L.$(r2(Math.abs(fac.total) - fac.ncSuma)) + "." }); continue; }
      if (!fac.cliente || !fac.rango) { info.push({ hoja: fac.hoja, fila: fac.fila, donde: lugar(fac), tipo: "nc", texto: "La " + nombreFac(fac) + " está anulada por " + ncTxt + ". La descripción no dice el período, así que no puedo buscar la factura que la reemplaza." }); continue; }
      const reemplazo = vivas.filter((v) => v.cliente === fac.cliente && (fac.cliente === "grupol" || !fac.oc || v.oc === fac.oc) && v.rango &&
        k(v.rango.desde) <= k(fac.rango.hasta) && k(fac.rango.desde) <= k(v.rango.hasta));
      const mismaOc = reemplazo.length || fac.cliente !== "cookmaster" ? [] : vivas.filter((v) => v.cliente === "cookmaster" && v.oc === fac.oc && !v.rango && v !== fac);
      if (mismaOc.length) info.push({ hoja: fac.hoja, fila: fac.fila, donde: lugar(fac), tipo: "nc", texto: "La " + nombreFac(fac) + " (" + queEs(fac) + ") está anulada por " + ncTxt + "; seguramente la reemplaza " + mismaOc.map((v) => "la " + nombreFac(v) + " (" + (v.hoja === fac.hoja ? "" : v.hoja + " ") + "fila " + v.fila + ", " + L.$(v.total) + ")").join(" o ") + ": es de la misma OC pero su descripción no dice el período." });
      else if (!reemplazo.length) add(avisos, fac, "La " + nombreFac(fac) + " (" + queEs(fac) + ") está anulada por " + ncTxt + " y no encuentro otra factura de ese período en ninguna de las dos hojas: ¿falta hacer la nueva?", "reemplazo");
      else info.push({ hoja: fac.hoja, fila: fac.fila, donde: lugar(fac), tipo: "nc", texto: "La " + nombreFac(fac) + " (" + queEs(fac) + ") está anulada por " + ncTxt + "; la reemplaza " + reemplazo.map((v) => "la " + nombreFac(v) + " (" + (v.hoja === fac.hoja ? "" : v.hoja + " ") + "fila " + v.fila + ")").join(", ") + "." });
    }
  }

  // ---- 7. Cobranza: facturas vigentes con ESTADO «DEBE» ----
  for (const { h, todas } of porHoja) {
    const debe = todas.filter((f) => !f.esNC && !f.anulada && /^DEBE$/i.test(f.estado));
    if (!debe.length) continue;
    const tot = r2(debe.reduce((t, f) => t + (f.total || 0) - (f.ncSuma || 0), 0)), vieja = debe.filter((f) => f.fecha && !f.raw.fechaDudosa).sort((x, y) => k(x.fecha) - k(y.fecha))[0];
    const dias = vieja ? Math.round((hoy - new Date(vieja.fecha.y, vieja.fecha.m - 1, vieja.fecha.d, 12)) / 864e5) : null;
    const porCliente = {}; debe.forEach((f) => { const c = f.cliente === "grupol" ? "Grupo L" : f.cliente === "cookmaster" ? "Cook Master" : "sin cliente"; porCliente[c] = (porCliente[c] || 0) + (f.total || 0) - (f.ncSuma || 0); });
    cobranza.push({ hoja: h.nombre, cantidad: debe.length, total: tot, porCliente, masVieja: vieja ? nombreFac(vieja) + " del " + fechaTxt(vieja.fecha) + " (fila " + vieja.fila + ", hace " + dias + " días)" : "" });
  }

  const ordenar = (xs) => xs.sort((x, y) => (x.hoja < y.hoja ? -1 : x.hoja > y.hoja ? 1 : 0) || ((x.fila || 0) - (y.fila || 0)));
  [errores, avisos, info].forEach(ordenar);
  if (a.json) { console.log(JSON.stringify({ hoy: L.ymd(hoy), hojas: pl.hojas.map((h) => ({ nombre: h.nombre, filas: h.filas.length, razon: h.razon[0] || "" })), errores, avisos, info, resumen, cobranza }, null, 1)); return; }

  const out = ["# Control de la planilla de Facturación", "",
    "Revisada al " + L.fechaLarga(hoy) + (desde ? ", filas desde " + String(desde).slice(4) + "/" + String(desde).slice(0, 4) : "") + ". " +
    pl.hojas.map((h) => "«" + h.nombre + "»" + (h.razon[0] ? " (" + h.razon[0] + ")" : "") + ": " + h.filas.length + " filas").join("; ") + ".", ""];
  const lst = (titulo, xs, vacio) => { out.push("## " + titulo + " (" + xs.length + ")"); out.push(xs.length ? xs.map((x) => "- **" + x.donde + "**: " + x.texto).join("\n") : vacio); out.push(""); };
  lst("Errores para corregir", errores, "No encontré errores.");
  lst("Para revisar", avisos, "Nada para revisar.");
  lst("Información", info, "—");
  out.push("## Totales por mes (sumando las filas)", "", "| Hoja | Mes | Filas | IVA | FINAL |", "|---|---|---|---|---|");
  resumen.forEach((r) => out.push("| " + r.hoja + " | " + r.mes + " | " + r.filas + " | " + L.$(r.iva) + " | " + L.$(r.final) + " |"));
  out.push("");
  if (cobranza.length) {
    out.push("## Por cobrar (ESTADO «DEBE»)", "");
    cobranza.forEach((r) => out.push("- **" + r.hoja + "**: " + r.cantidad + " factura(s) por " + L.$(r.total) + " (" + Object.entries(r.porCliente).map(([c, v]) => c + " " + L.$(r2(v))).join(", ") + ")" + (r.masVieja ? "; la más vieja: " + r.masVieja : "") + "."));
    out.push("");
  }
  console.log(out.join("\n"));
})().catch((e) => { console.error("Error: " + (process.env.LAG_DEBUG ? e.stack : e.message)); process.exit(1); });
