#!/usr/bin/env node
// pendientes.js — Qué período toca facturar hoy y qué OC + período falta facturar, cruzando con la planilla.
//
// Uso:
//   node pendientes.js [--hoy AAAA-MM-DD]                                  solo el período que toca (sin datos)
//   node pendientes.js --planilla planilla.json [--planilla otra.json]     lo leído de la planilla (las dos hojas)
//                      --ocs [AAAA-MM:]carpeta-o-pdf ...                    PDF de las OC (AAAA-MM: mes de la carpeta de Drive)
//                      --oc cliente:numero:AAAA-MM[:sede] ...               OC sin PDF (por el nombre del archivo)
//                      --oc-lista ocs.json                                  [{cliente, numero, anio, mes, sede}]
//                      --semanales carpeta-o-xlsx ...                       Excel semanales de Grupo L (más exacto)
//                      --despachos [AAAA-MM:]xlsx ...                       Excel de despachos de Cook Master del mes
//                      [--json]
// Solo lee: no escribe nada en Drive ni en la planilla.
"use strict";
const L = require("./lib/lag.js");
const { P, F } = L;

(async () => {
  const a = L.args(process.argv.slice(2)), hoy = L.hoy(a.hoy), avisos = [];
  // ---------- Período que toca ----------
  const cm = F.periodoActual("cookmaster", hoy), gl = F.periodoActual("grupol", hoy);
  const qSig = (() => { const q = cm.periodo; return q.from === 1 ? P.quincena(q.year, q.month, 2) : P.quincena(q.month === 12 ? q.year + 1 : q.year, q.month === 12 ? 1 : q.month + 1, 1); })();
  const finQ = (q) => new Date(q.year, q.month - 1, q.to, 12);
  const dias = (d) => Math.round((d - hoy) / 86400000);
  const semAnt = (() => { const d = new Date(hoy); d.setDate(d.getDate() - 7); return P.semanaActual(d); })();
  const piezas = (w) => P.splitByMonth(w.desde, w.hasta, "semanal", "semana").map((p) => F.rangoCorto(p));
  const toca = {
    hoy: L.ymd({ y: hoy.getFullYear(), m: hoy.getMonth() + 1, d: hoy.getDate() }),
    cookmaster: { periodo: cm.texto, desde: L.ymd(P.startOf(cm.periodo)), hasta: L.ymd(P.endOf(cm.periodo)), fechaFactura: cm.factura,
      terminado: finQ(cm.periodo) < hoy || dias(finQ(cm.periodo)) === 0,
      proxima: { periodo: qSig.label + " de " + P.MESES[qSig.month - 1].toLowerCase() + " (" + P.text(qSig) + "/" + qSig.month + ")", fechaFactura: qSig.to + "/" + qSig.month, enDias: dias(finQ(qSig)) } },
    grupol: { semana: gl.texto, partes: piezas(gl.semana), fechaFactura: gl.factura, enDias: dias(new Date(gl.semana.hasta.y, gl.semana.hasta.m - 1, gl.semana.hasta.d, 12)),
      anterior: { semana: "semana del " + L.dmy(semAnt.desde).replace(/\/\d{4}$/, "") + " al " + L.dmy(semAnt.hasta).replace(/\/\d{4}$/, ""), partes: piezas(semAnt) } }
  };

  // ---------- OC, Excel y planilla ----------
  const ent = await L.entradas(a, hoy), lasOcs = ent.ocs, semanas = ent.semanas, libros = ent.libros, pl = ent.pl;
  avisos.push(...ent.avisos);

  // ---------- Unidades y estado ----------
  const us = lasOcs.length ? L.unidades(lasOcs, pl, hoy, { semanas, libros }).filter((u) => u.started) : [];
  const fila = (u) => {
    const H = u.hoja || {}, est = !pl ? "sin cruzar (no se leyó la planilla)" : H.estado === "facturada" ? "facturada" : H.estado === "anulada" ? "anulada con NC, falta la nueva" : "sin factura";
    const nros = (fs) => (fs || []).map((f) => (f.tipo || "") + " " + f.numero + " (" + L.$(f.total) + ", fila " + f.fila + " de " + f.hoja + ")").join("; ");
    return {
      clave: u.key, cliente: F.CLIENTES[u.cliente].nombre, oc: u.oc.numero, sede: u.cliente === "cookmaster" ? (F.sedeNombre(u.oc) || "") : "", noCorresponde: u.noCorresponde || "",
      periodo: F.rangoCorto(u.periodo), desde: L.ymd(P.startOf(u.periodo)), hasta: L.ymd(P.endOf(u.periodo)),
      tocaHoy: F.esActual(u, hoy), terminado: u.ended, estado: est,
      facturas: nros(H.activas), anuladas: nros(H.anuladas),
      excel: u.excel ? (u.excel.ok ? "listo" : u.cliente === "cookmaster" && !(u.oc.items || []).length ? "falta el PDF de la OC (para saber la sede)" : u.excel.texto) : ""
    };
  };
  const todas = us.map(fila), filas = todas.filter((f) => !f.noCorresponde || /^facturada/.test(f.estado));
  const noCorr = todas.filter((f) => f.noCorresponde && !/^facturada/.test(f.estado));
  const grupos = {
    faltan: filas.filter((f) => f.terminado && !/^facturada/.test(f.estado)),
    enCurso: filas.filter((f) => !f.terminado && !/^facturada/.test(f.estado)),
    facturadas: filas.filter((f) => /^facturada/.test(f.estado))
  };
  if (a.json) { console.log(JSON.stringify({ toca, grupos, noCorresponde: noCorr, avisos, ocs: lasOcs.length, planilla: !!pl }, null, 1)); return; }

  // ---------- Informe ----------
  const out = [];
  out.push("# Facturación al " + L.fechaLarga(hoy), "");
  out.push("## Qué toca facturar");
  out.push("- **Cook Master:** " + toca.cookmaster.periodo + " — fecha de la factura: " + toca.cookmaster.fechaFactura + ". " +
    "La próxima es la " + toca.cookmaster.proxima.periodo + ", el " + toca.cookmaster.proxima.fechaFactura +
    (toca.cookmaster.proxima.enDias > 0 ? " (faltan " + toca.cookmaster.proxima.enDias + " días)." : "."));
  out.push("- **Grupo L:** " + toca.grupol.semana + (toca.grupol.partes.length > 1 ? " (se factura en dos partes, una por mes: " + toca.grupol.partes.join(" y ") + ")" : "") +
    " — se factura el sábado " + toca.grupol.fechaFactura + (toca.grupol.enDias > 0 ? " (faltan " + toca.grupol.enDias + " días)" : "") + ". " +
    "La " + toca.grupol.anterior.semana + " ya terminó" + (toca.grupol.anterior.partes.length > 1 ? " (partes: " + toca.grupol.anterior.partes.join(" y ") + ")" : "") + ".");
  out.push("");
  if (!lasOcs.length) out.push("_No se pasaron OC: para ver qué falta facturar, leé las OC de Drive y la planilla._", "");
  else {
    const conExcel = semanas.length > 0 || libros.length > 0;
    const tabla = (fs, conFact) => {
      const t = ["| Cliente | OC | Sede | Período | " + (conFact ? "Factura(s)" : "Estado") + " |" + (conExcel ? " Excel de despachos |" : ""), "|---|---|---|---|---|" + (conExcel ? "---|" : "")];
      fs.forEach((f) => t.push("| " + f.cliente + " | " + f.oc + " | " + (f.sede || "") + " | " + f.periodo + (f.tocaHoy ? " **(toca hoy)**" : "") + " | " +
        (conFact ? f.facturas : f.estado + (f.anuladas ? " — anulada(s): " + f.anuladas : "")) + " |" + (conExcel ? " " + (f.excel || "") + " |" : "")));
      return t.join("\n");
    };
    out.push("## Falta facturar (" + grupos.faltan.length + ")");
    out.push(grupos.faltan.length ? tabla(grupos.faltan) : "Nada: todos los períodos terminados tienen su factura en la planilla.", "");
    if (grupos.enCurso.length) out.push("## Todavía en curso (" + grupos.enCurso.length + ")", tabla(grupos.enCurso), "");
    out.push("## Ya facturadas según la planilla (" + grupos.facturadas.length + ")");
    if (grupos.facturadas.length) out.push(tabla(grupos.facturadas, true));
    out.push("");
  }
  if (noCorr.length) out.push("_No se cuentan " + noCorr.length + " período(s) que terminaron antes de que empiece su OC: " + noCorr.map((f) => "OC " + f.oc + " " + f.periodo + " (" + f.noCorresponde + ")").join(", ") + "._", "");
  if (avisos.length) out.push("## Avisos", ...avisos.map((x) => "- " + x), "");
  console.log(out.join("\n"));
})().catch((e) => { console.error("Error: " + (process.env.LAG_DEBUG ? e.stack : e.message)); process.exit(1); });
