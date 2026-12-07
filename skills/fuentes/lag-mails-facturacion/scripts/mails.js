#!/usr/bin/env node
// mails.js — Resumen de los mails de facturación (Cook Master, Grupo L, OC, facturas, NC, remitos, pagos…), con el
// mismo análisis que la pantalla «Mails» de la página de Facturación.
//
// Uso:
//   node mails.js --mails carpeta-o-json ... [--cuenta mi@dominio] [--hoy AAAA-MM-DD] [--dias 30]
//                 [--planilla planilla.json] [--ocs [AAAA-MM:]carpeta ...] [--oc cliente:numero:AAAA-MM]
//                 [--hilo <id>] [--todos] [--json]
//     --mails   respuestas del conector de Gmail guardadas tal cual: search_threads (cualquier vista) y/o get_thread.
//               Si una conversación está en las dos, vale la de get_thread (tiene todos los mensajes).
//     --hilo    muestra una conversación entera (sin lo citado)
//     --todos   incluye las conversaciones que no son de facturación (avisos automáticos, etc.)
// Solo lee archivos locales: no manda, responde, archiva, etiqueta ni marca nada en Gmail.
"use strict";
const L = require("./lib/lag.js");
const { Co } = L;

// Lo mismo que el puente (CONFIG.mails): palabras del asunto y remitentes automáticos
const ASUNTO = ["OC", "FC", "NC", "factura", "facturas", "facturacion", "remito", "remitos", "recepcion", "nota de credito",
  "orden de compra", "portal", "estado de cuenta", "despachos", "cobranza", "pago", "pagos", "retencion", "retenciones"];
const EXCLUIR = ["noreply", "no-reply", "donotreply", "notify", "notifications", "mailer-daemon", "workspace"];
const sinAcentos = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const RE_ASUNTO = new RegExp("(^|[^a-z0-9])(" + ASUNTO.map((p) => sinAcentos(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|") + ")([^a-z0-9]|$)", "i");
const entidades = (s) => String(s || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const MAX_TEXTO = 12000;
// En la vista resumida solo viene el comienzo del mail («snippet»), con lo citado pegado en la misma línea: se corta
// en «El lun, 16 nov 2026 a las 17:08, X escribió:» o en «De: …» (Outlook), salvo que sea un reenvío (eso es contenido)
function sinCitaSnippet(t) {
  t = entidades(t);
  if (/mensaje reenviado|forwarded message/i.test(t)) return t;
  const m = /\s(El\s+(lun|mar|mi[eé]|jue|vie|s[aá]b|dom)[a-záéíóú]*\.?,?\s+\d{1,2}\s+[a-z]{3,}\.?\s+\d{4}.{0,160}?escribi[oó]:|(De|From):\s)/i.exec(t);
  return m ? t.slice(0, m.index).trim() + " […]" : t;
}

// ---------- Lo que devuelve el conector de Gmail → el formato del puente (el que entiende correos.js) ----------
function hilosDeArchivo(o, out) {
  if (!o) return;
  if (Array.isArray(o)) { o.forEach((x) => hilosDeArchivo(x, out)); return; }
  if (o.threads) { hilosDeArchivo(o.threads, out); return; }
  if (o.hilos) { o.hilos.forEach((h) => out.push(Object.assign({ formato: "puente" }, h))); return; }   // lo que manda el puente
  if (o.messages && o.id) out.push(o);
}
function adaptar(t, cuenta) {
  if (t.formato === "puente") return Object.assign({ completo: true }, t);
  const nombres = new Map();
  const ms = (t.messages || []).map((m) => {
    (m.addressDisplayNames || []).forEach((a) => { if (a.emailAddress && a.displayName) nombres.set(a.emailAddress.toLowerCase(), a.displayName); });
    return m;
  });
  const dir = (e) => { const x = String(e || "").trim(); if (!x) return ""; const n = nombres.get(x.toLowerCase()); return n ? '"' + n.replace(/"/g, "") + '" <' + x + ">" : x; };
  const lista = (xs) => (xs || []).map(dir).filter(Boolean).join(", ");
  const tiene = (xs, e) => (xs || []).some((x) => String(x).toLowerCase() === e);
  const mensajes = ms.map((m) => {
    const labels = m.labelIds || [], de = String(m.sender || "").toLowerCase();
    const enviado = labels.includes("SENT") || (!!cuenta && de === cuenta);
    const aMi = enviado || !cuenta ? "" : tiene(m.toRecipients, cuenta) ? "para" : tiene(m.ccRecipients, cuenta) ? "cc" : "";
    let texto = m.plaintextBody != null ? String(m.plaintextBody) : sinCitaSnippet(m.snippet);
    const cortado = texto.length > MAX_TEXTO; if (cortado) texto = texto.slice(0, MAX_TEXTO);
    return {
      id: m.id, de: dir(m.sender), para: lista(m.toRecipients), cc: lista(m.ccRecipients), fecha: Date.parse(m.date) || Number(m.internalDate) || 0,
      enviado, aMi, sinLeer: labels.includes("UNREAD"), texto, cortado, soloResumen: m.plaintextBody == null, asunto: m.subject || "", url: m.viewUrl || "",
      adjuntos: (m.attachments || []).map((a, i) => ({ i, nombre: a.filename || "adjunto", tipo: a.mimeType || "", tam: a.size || null }))
    };
  }).sort((a, b) => a.fecha - b.fecha);
  const etiquetas = new Set(ms.flatMap((m) => m.labelIds || []));
  const total = Number(t.messageCount) || mensajes.length;
  return {
    id: t.id, asunto: (mensajes.find((m) => m.asunto) || {}).asunto || "", fecha: mensajes.length ? mensajes[mensajes.length - 1].fecha : 0,
    sinLeer: mensajes.some((m) => m.sinLeer), destacado: etiquetas.has("STARRED"), enBandeja: etiquetas.has("INBOX"), url: t.viewUrl || "",
    mensajes, total, completo: mensajes.length >= total && mensajes.every((m) => !m.soloResumen)
  };
}
// La cuenta propia: el remitente de los mails con la etiqueta SENT (o --cuenta)
function cuentaDe(crudos) {
  const n = new Map();
  crudos.forEach((t) => (t.messages || []).forEach((m) => { if ((m.labelIds || []).includes("SENT") && m.sender) { const e = m.sender.toLowerCase(); n.set(e, (n.get(e) || 0) + 1); } }));
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || "";
}
// ¿Es de facturación? (como el puente): con alguien de un cliente, o asunto con una palabra de facturación y no automático
function esDeFacturacion(h) {
  const mail = (s) => (Co.direcciones(s)[0] || {}).email || "";
  const cliente = h.mensajes.some((m) => [mail(m.de)].concat(Co.direcciones(m.para).map((d) => d.email), Co.direcciones(m.cc).map((d) => d.email)).some((e) => Co.clienteDeCorreo(e)));
  if (cliente) return true;
  const automatico = h.mensajes.every((m) => EXCLUIR.some((x) => mail(m.de).indexOf(x) >= 0));
  return !automatico && RE_ASUNTO.test(sinAcentos(h.asunto));
}

(async () => {
  const a = L.args(process.argv.slice(2)), hoy = L.hoy(a.hoy);
  const archivos = L.archivos(a.mails, /\.json$/i);
  if (!archivos.length) throw new Error("Falta --mails (las respuestas del conector de Gmail guardadas en .json).");
  const crudos = [];
  for (const f of archivos) hilosDeArchivo(L.leerJson(f), crudos);
  const cuenta = String(a.cuenta && a.cuenta !== true ? a.cuenta : cuentaDe(crudos)).toLowerCase();
  // juntar: si la misma conversación viene dos veces, queda la más completa
  const porId = new Map();
  for (const t of crudos) {
    const h = adaptar(t, cuenta), prev = porId.get(h.id);
    if (!prev || (h.completo && !prev.completo) || (h.completo === prev.completo && h.mensajes.length > prev.mensajes.length)) porId.set(h.id, h);
  }
  let hilos = [...porId.values()];
  const dias = Number(a.dias) || 0;
  if (dias) hilos = hilos.filter((h) => h.fecha >= hoy.getTime() - dias * 864e5);
  const fuera = hilos.filter((h) => !esDeFacturacion(h));
  if (!a.todos) hilos = hilos.filter((h) => !fuera.includes(h));

  // OC y planilla (opcionales): para ligar los mails a OC + período y decir si ese período ya está facturado
  const ent = await L.entradas(a, hoy);
  const units = ent.ocs.length ? L.unidades(ent.ocs, ent.pl, hoy, { semanas: ent.semanas, libros: ent.libros }) : [];
  const an = Co.analizarTodos(hilos, { dominios: Co.DOMINIOS, units, cuenta });
  const porIdH = new Map(hilos.map((h) => [h.id, h]));
  an.forEach((x) => { const h = porIdH.get(x.id); x.url = h.url; x.completo = h.completo; x.total = h.total; });

  const cli = (c) => (c === "grupol" ? "Grupo L" : c === "cookmaster" ? "Cook Master" : "");
  const fecha = (ms) => Co.fechaCorta(ms, hoy);
  const quien = (m) => (m ? (m.enviado ? "vos" : Co.nombreDe(m.deDir)) : "");

  // ---------- Una conversación entera ----------
  if (a.hilo && a.hilo !== true) {
    const x = an.find((h) => h.id === a.hilo) || Co.analizarTodos([...porId.values()].filter((h) => h.id === a.hilo), { units, cuenta })[0];
    if (!x) throw new Error("No encontré la conversación " + a.hilo + " en los archivos.");
    if (a.json) { console.log(JSON.stringify(x, null, 1)); return; }
    const out = ["# " + x.asunto, "", [cli(x.cliente), x.n + " mail(s)", x.estado === "responder" ? "**falta responder**" : "", x.sinLeer ? "sin leer" : "", x.ocs.map((o) => "OC " + o.numero).join(", ")].filter(Boolean).join(" · ")];
    if (!x.completo) out.push("", "_" + (x.mensajes.length < x.total ? "Solo tengo " + x.mensajes.length + " de los " + x.total + " mensajes" : "Solo tengo el comienzo del texto") + " (vista resumida): para leerla entera, abrila con get_thread._");
    for (const m of x.mensajes) {
      out.push("", "## " + Co.fechaLarga(m.fecha) + " — " + (m.enviado ? "vos" : (m.deDir.nombre || m.deDir.email)) + " → " + m.paraDirs.map((d) => d.nombre || d.email).join(", ") + (m.ccDirs.length ? " (cc " + m.ccDirs.map((d) => d.nombre || d.email).join(", ") + ")" : ""));
      out.push("", m.limpio.nuevo.trim() || "(sin texto nuevo)");
      const adj = m.adjuntos.filter((j) => !j.firma);
      if (adj.length) out.push("", "Adjuntos: " + adj.map((j) => j.nombre + (j.factura ? " (" + j.factura.label + " " + j.factura.short + ")" : "")).join(", "));
    }
    if (x.url) out.push("", "[Abrir en Gmail](" + x.url + ")");
    console.log(out.join("\n"));
    return;
  }

  // ---------- Resumen ----------
  const responder = an.filter((x) => x.estado === "responder");
  const sinLeer = an.filter((x) => x.sinLeer && x.estado !== "responder");
  const problemas = an.filter((x) => x.tipos.some((t) => t.id === "problema"));
  // facturas y NC de ARCA mandadas como adjunto
  const enviadas = [];
  an.forEach((x) => x.mensajes.forEach((m) => m.adjuntos.forEach((j) => { if (j.factura && j.factura.known) enviadas.push({ hilo: x, m, f: j.factura, nombre: j.nombre }); })));
  // OC nombradas
  const porOc = new Map();
  an.forEach((x) => x.ocs.forEach((o) => { if (!porOc.has(o.numero)) porOc.set(o.numero, { o, hilos: [] }); porOc.get(o.numero).hilos.push(x); }));
  const parciales = an.filter((x) => !x.completo).length;

  if (a.json) {
    console.log(JSON.stringify({ hoy: L.ymd({ y: hoy.getFullYear(), m: hoy.getMonth() + 1, d: hoy.getDate() }), cuenta, total: an.length, fuera: fuera.length,
      hilos: an.map((x) => ({ id: x.id, asunto: x.asunto, fecha: new Date(x.fecha).toISOString(), cliente: x.cliente, estado: x.estado, sinLeer: x.sinLeer, n: x.n, total: x.total, completo: x.completo,
        ocs: x.ocs, tipos: x.tipos.map((t) => t.id), personas: x.personas, resumen: x.resumen, url: x.url })) }, null, 1));
    return;
  }
  const linea = (x) => "- **" + x.asunto + "**" + (cli(x.cliente) ? " · " + cli(x.cliente) : x.interno ? " · interno" : "") + " · " + fecha(x.fecha) + " · último: " + quien(x.ultimo) +
    (x.total > 1 ? " · " + x.total + " mails" : "") + (x.ocs.length ? " · OC " + x.ocs.map((o) => o.numero).join(", ") : "") +
    (x.tipos.length ? " · " + x.tipos.slice(0, 3).map((t) => t.label.toLowerCase()).join(", ") : "") + "\n  > " + (x.resumen || "(sin texto)") + (x.url ? " — [Gmail](" + x.url + ")" : "");
  const out = ["# Mails de facturación", "",
    "Al " + L.fechaLarga(hoy) + (cuenta ? " · cuenta " + cuenta : "") + ". " + an.length + " conversaciones de facturación" + (dias ? " de los últimos " + dias + " días" : "") +
    " · " + an.filter((x) => x.sinLeer).length + " sin leer · " + responder.length + " para responder." + (fuera.length && !a.todos ? " Quedaron afuera " + fuera.length + " que no son de facturación (avisos automáticos y otros temas)." : ""), ""];
  if (parciales) out.push("_" + parciales + " conversación(es) se leyeron solo con el último mensaje (vista resumida). Para el detalle, leelas con get_thread._", "");
  out.push("## Para responder (" + responder.length + ")", responder.length ? responder.map(linea).join("\n") : "Nada: en todas las conversaciones el último mail es tuyo o te llegó en copia.", "");
  if (sinLeer.length) out.push("## Sin leer (" + sinLeer.length + ")", sinLeer.map(linea).join("\n"), "");
  if (problemas.length) out.push("## Problemas y reclamos (" + problemas.length + ")", problemas.map(linea).join("\n"), "");
  if (porOc.size) {
    out.push("## Por OC", "", "| OC | Cliente | Conversaciones | Último mail | Temas | Período / planilla |", "|---|---|---|---|---|---|");
    const fila = (n, v) => {
      const us = units.filter((u) => v.o.unidades.includes(u.key));
      const est = !units.length ? "—" : !v.o.conocida ? "OC no está entre las pasadas" : us.length ? us.map((u) => L.textoPeriodo(u) + ": " + (!ent.pl ? "sin planilla" : u.hoja && u.hoja.estado === "facturada" ? "facturada (" + u.hoja.activas.map((f) => (f.tipo || "") + " " + f.numero).join(", ") + ")" : u.hoja && u.hoja.estado === "anulada" ? "anulada con NC, falta la nueva" : "sin factura")).join("; ") : "sin período claro";
      const temas = [...new Set(v.hilos.flatMap((x) => x.tipos.map((t) => t.label.toLowerCase())))].slice(0, 4).join(", ");
      const ult = v.hilos.slice().sort((p, q) => q.fecha - p.fecha)[0];
      return "| " + n + " | " + (cli(v.o.cliente) || "?") + " | " + v.hilos.length + " | " + fecha(ult.fecha) + " (" + quien(ult.ultimo) + ") | " + (temas || "—") + " | " + est + " |";
    };
    [...porOc.entries()].sort((p, q) => Math.max(...q[1].hilos.map((x) => x.fecha)) - Math.max(...p[1].hilos.map((x) => x.fecha))).forEach(([n, v]) => out.push(fila(n, v)));
    out.push("");
  }
  if (enviadas.length) {
    out.push("## Facturas y notas de crédito adjuntas", "");
    enviadas.sort((p, q) => q.m.fecha - p.m.fecha).forEach((e) => out.push("- " + e.f.label + " " + e.f.short + " — " + (e.m.enviado ? "mandada a " + (e.m.paraDirs.map((d) => Co.clienteDeCorreo(d.email) ? cli(Co.clienteDeCorreo(d.email)) : d.nombre || d.email).filter((v, i, s) => s.indexOf(v) === i).join(", ") || "?") : "recibida de " + quien(e.m)) + " el " + fecha(e.m.fecha) + " («" + e.hilo.asunto + "»)"));
    out.push("");
  }
  const resto = an.filter((x) => !responder.includes(x) && !sinLeer.includes(x) && !problemas.includes(x));
  if (resto.length) {
    out.push("## Las demás (" + resto.length + ")", "");
    resto.forEach((x) => out.push("- " + fecha(x.fecha) + " · **" + x.asunto + "**" + (cli(x.cliente) ? " · " + cli(x.cliente) : "") + " · " + (x.estado === "enviado" ? "último: vos" : x.estado === "copia" ? "en copia" : quien(x.ultimo)) + " — " + (x.resumen || "")));
    out.push("");
  }
  if (a.todos && fuera.length) out.push("_Incluí " + fuera.length + " conversación(es) que no son de facturación (por --todos)._", "");
  if (ent.avisos.length) out.push("## Avisos de lectura", ent.avisos.map((x) => "- " + x).join("\n"), "");
  console.log(out.join("\n"));
})().catch((e) => { console.error("Error: " + (process.env.LAG_DEBUG ? e.stack : e.message)); process.exit(1); });
