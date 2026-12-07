// correos.js — Mails de facturación (v10.2). Interpreta las conversaciones de Gmail que entrega el puente (acción
// «mails», puente v8):
//   · de qué cliente son (por el dominio de quienes escriben, por la OC que nombran o por el texto);
//   · qué OC nombran («Remitos OC 93009», «OC 93035 y OC 93032», «orden de compra 4400418259») y qué período
//     («(16/11 al 30/11)», «del 1/11 al 15/11»), para llevar a la OC y período de la página (cruce.js);
//   · de qué se trata: factura, nota de crédito, remitos, recepción (PR), portal, pago, estado de cuenta, problema;
//   · si falta responder (el último mail es de otra persona y vino dirigido a esta cuenta);
//   · en cada mail separa el texto nuevo de lo citado («El lun, 16 nov 2026 … escribió:», «De: … Enviado:») y de los
//     avisos legales de confidencialidad.
// Funciones puras (sin pantalla), se prueban en Node.
(function (root) {
  "use strict";
  const req = (n, g) => ((typeof require === "function" && typeof module === "object") ? require(n) : root[g]);
  const P = req("./period.js", "Period"), FP = req("./factparse.js", "FactParse"), C = req("./cruce.js", "Cruce");
  const norm = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  // Dominios de cada cliente (el puente manda los suyos, CONFIG.mails.clientes; estos son los de siempre)
  const DOMINIOS = { cookmaster: ["cook-master.com.ar"], grupol: ["grupolargentina.com"] };

  // ---------- direcciones ----------
  // «Carla Z <carla@x.com>, "Pérez, Juan" <jp@y.com>, z@w.com» → [{nombre, email}]
  function partes(s) {
    const out = []; let cur = "", q = false, a = false;
    for (const ch of String(s || "")) {
      if (ch === '"') q = !q;
      else if (ch === "<" && !q) a = true;
      else if (ch === ">" && !q) a = false;
      if ((ch === "," || ch === ";") && !q && !a) { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim()).filter(Boolean);
  }
  function direccion(p) {
    const m = /^(.*?)\s*<([^<>]+)>\s*$/.exec(p);
    const email = String(m ? m[2] : p).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return null;
    const nombre = (m ? m[1] : "").replace(/^"+|"+$/g, "").replace(/\\"/g, '"').trim();
    return { nombre: nombre && nombre.toLowerCase() !== email ? nombre : "", email };
  }
  const direcciones = (s) => partes(s).map(direccion).filter(Boolean);
  const nombreDe = (d) => (d ? d.nombre || d.email.split("@")[0] : "");
  function clienteDeCorreo(email, dominios) {
    const d = String(email || "").split("@")[1] || "", ds = dominios || DOMINIOS;
    for (const k of Object.keys(ds)) if (ds[k].some((x) => d === x || d.slice(-(x.length + 1)) === "." + x)) return k;
    return "";
  }

  // ---------- texto de un mail ----------
  // Avisos legales: párrafos largos que hablan de confidencialidad y del destinatario
  const esLegal = (p) => p.length > 140 && /confidencial|confidential/i.test(p) && /destinatari|recipient|divulgaci|disclos/i.test(p);
  const esAvisoExterno = (p) => /^\s*(ATENCI[OÓ]N|CAUTION|PRECAUCI[OÓ]N)\s*:.{0,60}(remitente externo|external sender|fuera de la organizaci)/i.test(p);
  // Dónde empieza lo citado (la respuesta anterior). No corta en un reenvío: lo reenviado es el contenido.
  const CITAS = [
    /^[ \t]*(El|On) [^\n]{0,240}?(\n[^\n]{0,240}?){0,2}(escribi[oó]|wrote)\s*:[ \t]*$/m,                       // Gmail
    /^[ \t]*_{8,}[ \t]*\n+[ \t]*\*?(De|From)\s*:/m,                                                            // Outlook
    /^[ \t]*\*?(De|From)\s*:\*?[^\n]*\n[ \t]*\*?(Enviado( el)?|Sent|Fecha|Date)\s*:\*?/m,                       // Outlook (otra forma)
    /^[ \t]*-{3,}\s*(Mensaje original|Original Message)\s*-{3,}/im,
    /^[ \t]*>/m
  ];
  const REENVIO = /^[ \t]*-{5,}\s*(Mensaje reenviado|Forwarded message|Mensaje original reenviado)\s*-{3,}[ \t]*$/im;
  function finCabecera(t, desde) {
    // Las líneas «De:», «Fecha:», «Asunto:», «Para:», «Cc:» que siguen al aviso de reenvío
    const re = /^[ \t]*\*?(De|From|Fecha|Date|Asunto|Subject|Para|To|Cc|CC|Enviado( el)?|Sent)\s*:\*?.*$/gm;
    re.lastIndex = desde; let fin = desde, m;
    while ((m = re.exec(t)) && t.slice(fin, m.index).trim() === "") fin = m.index + m[0].length;
    return fin;
  }
  function inicioCita(t) {
    let desde = 0;
    const f = REENVIO.exec(t);
    if (f) desde = finCabecera(t, f.index + f[0].length);
    let ini = -1;
    for (const re of CITAS) {
      const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
      g.lastIndex = desde;
      const m = g.exec(t);
      if (m && (ini < 0 || m.index < ini)) ini = m.index;
    }
    return ini;
  }
  // texto → {nuevo, citado, legal: true si se sacó un aviso legal}
  function limpiar(texto) {
    let t = String(texto || "").replace(/\r\n?/g, "\n").replace(/ /g, " ")
      .replace(/\[cid:[^\]]*\]/gi, "").replace(/<mailto:[^>]*>/gi, "").replace(/<(https?:\/\/[^>\s]+)>/gi, " $1");
    const i = inicioCita(t);
    let nuevo = i >= 0 ? t.slice(0, i) : t, citado = i >= 0 ? t.slice(i) : "";
    let legal = false;
    const parrafos = nuevo.split(/\n[ \t]*\n/).filter((p) => {
      const plano = p.replace(/\s+/g, " ").trim();
      if (esLegal(plano)) { legal = true; return false; }
      return !esAvisoExterno(plano);
    });
    nuevo = parrafos.join("\n\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    citado = citado.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    if (!nuevo && citado) { nuevo = citado; citado = ""; }                 // un mail que es todo cita: se muestra igual
    return { nuevo, citado, legal };
  }
  const resumen = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > (n || 180) ? t.slice(0, (n || 180) - 1).trimEnd() + "…" : t; };
  // Para el resumen de la lista: el aviso «---- Mensaje reenviado ----» y sus líneas De/Fecha/Asunto/Para se cambian por «Reenviado:»
  function sinCabeceraReenvio(t) {
    t = String(t || "");
    const f = REENVIO.exec(t);
    if (!f) return t;
    const antes = t.slice(0, f.index).trim(), despues = t.slice(finCabecera(t, f.index + f[0].length)).trim();
    return (antes ? antes + " · " : "") + "Reenviado: " + despues;
  }

  // ---------- OC, período y de qué se trata ----------
  // Números de OC: «OC 93009», «OC N° 93031», «O.C. 93031», «OC 93035 y 93032», «orden de compra 4400418259», y los
  // números de OC que ya conoce la página (conocidas) aunque no digan «OC».
  function ocsDe(texto, conocidas) {
    const t = norm(texto), out = [];
    const add = (n) => { const c = P.cleanOc(n); if (c && !out.includes(c)) out.push(c); };
    const re = /\b(?:O\.?\s?C\.?|ORDEN(?:ES)? DE COMPRA)\s*(?:N\s*[°ºO.]?\s*)?[:#-]?\s*(\d{4,10}(?:\s*(?:,|\/|\bY\b|-)\s*(?:OC\s*)?\d{4,10})*)/g;
    let m;
    while ((m = re.exec(t))) (m[1].match(/\d{4,10}/g) || []).forEach(add);
    if (conocidas && conocidas.length) {
      const set = new Set(conocidas.map((x) => P.cleanOc(x)));
      (t.match(/\b\d{5,10}\b/g) || []).forEach((n) => { if (set.has(P.cleanOc(n))) add(n); });
    }
    return out;
  }
  // Período escrito: solo rangos («16/11 al 30/11», «del 1 al 15/11», «7/12 al 12/12»), no fechas sueltas
  function periodoDe(texto, ref) {
    const r = C.periodoDe(String(texto || ""), ref);
    return r && (r.desde.d !== r.hasta.d || r.desde.m !== r.hasta.m) ? r : null;
  }
  const TIPOS = [
    { id: "problema", label: "Problema", cls: "bad", re: /\b(PROBLEMAS?|DIFERENCIAS?|NO COINCIDEN?|ERROR(ES)?|RECHAZAD[AO]S?|RECHAZO|NO APARECE|RECLAMO|INCORRECT[AO])\b/ },
    { id: "factura", label: "Factura", cls: "", re: /\b(FC|FCE|FACTURAS?)\b/ },
    { id: "nc", label: "Nota de crédito", cls: "", re: /\b(NC|NOTAS? DE CREDITO)\b/ },
    { id: "remitos", label: "Remitos", cls: "", re: /\bREMITOS?\b/ },
    { id: "recepcion", label: "Recepción", cls: "", re: /\b(RECEPCION(ES|AR)?|PR|PARTE DE RECEPCION)\b/ },
    { id: "portal", label: "Portal", cls: "", re: /\bPORTAL\b/ },
    { id: "pago", label: "Pago", cls: "ok", re: /\b(PAGOS?|PAGAD[AO]S?|TRANSFERENCIAS?|RETENCION(ES)?|COBRANZAS?|CIRCUITO DE PAGO|ORDEN DE PAGO)\b/ },
    { id: "estado", label: "Estado de cuenta", cls: "", re: /\bESTADOS? DE CUENTA\b/ },
    { id: "oc", label: "Orden de compra", cls: "", re: /\bORDEN(ES)? DE COMPRA\b|\bOC[\s_-]*\d{4,10}\.PDF\b/ }
  ];
  const tiposDe = (texto) => { const t = norm(texto); return TIPOS.filter((x) => x.re.test(t)).map((x) => ({ id: x.id, label: x.label, cls: x.cls })); };
  function clientePorOc(n) { return /^4\d{9}$/.test(n) ? "grupol" : /^\d{5,6}$/.test(n) ? "cookmaster" : ""; }

  // ---------- una conversación ----------
  const fechaYmd = (ms) => { const d = new Date(ms); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }; };
  // h: lo que manda el puente {id, asunto, fecha, sinLeer, mensajes: [{id, de, para, cc, fecha, enviado, aMi, sinLeer,
  //    texto, cortado, adjuntos: [{i, nombre, tipo, tam}]}]}
  // ctx: {dominios, units (Flujo.units), cuenta}
  function analizar(h, ctx) {
    ctx = ctx || {};
    const dominios = ctx.dominios || DOMINIOS, units = ctx.units || [];
    const ocsConocidas = new Map();
    units.forEach((u) => { const n = P.cleanOc(u.oc.numero); if (!ocsConocidas.has(n)) ocsConocidas.set(n, u.cliente); });
    const mensajes = (h.mensajes || []).slice().sort((a, b) => a.fecha - b.fecha).map((m) => {
      const de = direccion(partes(m.de)[0] || "") || { nombre: String(m.de || ""), email: "" };
      const limpio = limpiar(m.texto);
      const adjuntos = (m.adjuntos || []).map((a) => Object.assign({}, a, {
        factura: /\.pdf$/i.test(a.nombre) ? FP.parseName(a.nombre) : null,
        firma: /^image\//i.test(a.tipo || "") && (a.tam || 0) < 25000                    // logos de firmas
      }));
      return Object.assign({}, m, { deDir: de, paraDirs: direcciones(m.para), ccDirs: direcciones(m.cc), limpio, adjuntos, resumen: resumen(sinCabeceraReenvio(limpio.nuevo)) });
    });
    const ultimo = mensajes[mensajes.length - 1] || null;
    // texto de la conversación (sin lo citado): asunto, lo nuevo de cada mail y los nombres de los adjuntos
    const textos = [h.asunto].concat(mensajes.map((m) => m.limpio.nuevo), mensajes.map((m) => m.adjuntos.map((a) => a.nombre).join(" ")));
    const todo = textos.join("\n");
    // cliente: por los dominios de quienes participan; si no, por la OC; si no, por el texto (incluye reenvíos)
    const cuenta = String(ctx.cuenta || "").toLowerCase(), propio = cuenta.split("@")[1] || "";
    const votos = {};
    mensajes.forEach((m) => [m.deDir].concat(m.paraDirs, m.ccDirs).forEach((d) => { const c = d && clienteDeCorreo(d.email, dominios); if (c) votos[c] = (votos[c] || 0) + 1; }));
    const ocs = ocsDe(todo, [...ocsConocidas.keys()]);
    let cliente = Object.keys(votos).sort((a, b) => votos[b] - votos[a])[0] || "";
    if (!cliente) cliente = ocs.map((n) => ocsConocidas.get(n) || clientePorOc(n)).find(Boolean) || "";
    if (!cliente) {
      const crudo = String(mensajes.map((m) => m.texto).join("\n")).toLowerCase();
      const k = Object.keys(dominios).find((c) => dominios[c].some((d) => crudo.indexOf("@" + d) >= 0));
      cliente = k || (/\bCOOK\s*MAST/.test(norm(todo)) ? "cookmaster" : /\bGRUPO\s*L\b/.test(norm(todo)) ? "grupol" : "");
    }
    const interno = !cliente && !!propio && mensajes.every((m) => [m.deDir].concat(m.paraDirs, m.ccDirs).every((d) => !d.email || d.email.split("@")[1] === propio));
    // período: el del asunto; si no, el de las primeras líneas del primer mail que nombra una OC
    const ref = fechaYmd((mensajes[0] || h).fecha || Date.now());
    let rango = periodoDe(h.asunto, ref);
    if (!rango) { const m = mensajes.find((x) => ocsDe(x.limpio.nuevo).length) || mensajes[0]; if (m) rango = periodoDe(m.limpio.nuevo.slice(0, 400), fechaYmd(m.fecha)); }
    // a qué OC y período de la página corresponde
    const fechaRef = fechaYmd((ultimo || h).fecha || Date.now());
    const ocsInfo = ocs.map((n) => {
      const cl = ocsConocidas.get(n) || cliente || clientePorOc(n);
      const us = cl ? C.unidadesDe({ cliente: cl, oc: n, rango, fecha: fechaRef }, units) : [];
      return { numero: n, cliente: cl, conocida: ocsConocidas.has(n), unidades: us.map((u) => u.key) };
    });
    // de qué se trata: primero lo del asunto, después lo del último mail y después lo del resto
    const tipos = [];
    [tiposDe(h.asunto), tiposDe(ultimo ? ultimo.limpio.nuevo + " " + ultimo.adjuntos.map((a) => a.nombre).join(" ") : ""), tiposDe(todo)]
      .forEach((ts) => ts.forEach((x) => { if (!tipos.some((y) => y.id === x.id)) tipos.push(x); }));
    // estado: falta responder si el último mail es de otra persona y vino dirigido a esta cuenta
    const estado = !ultimo ? "" : ultimo.enviado ? "enviado" : ultimo.aMi === "para" ? "responder" : "copia";
    const sinLeer = mensajes.some((m) => m.sinLeer && !m.enviado);
    const personas = [];
    mensajes.forEach((m) => { const n = m.enviado ? "yo" : nombreDe(m.deDir); if (n && !personas.includes(n)) personas.push(n); });
    const adjuntos = mensajes.reduce((s, m) => s + m.adjuntos.filter((a) => !a.firma).length, 0);
    const busqueda = norm(textos.concat(mensajes.map((m) => [m.deDir].concat(m.paraDirs, m.ccDirs).map((d) => d.nombre + " " + d.email).join(" ")), ocs).join(" "));
    return {
      id: h.id, asunto: h.asunto || "(sin asunto)", fecha: (ultimo && ultimo.fecha) || h.fecha, n: mensajes.length, sinLeer, estado,
      cliente, interno, ocs: ocsInfo, rango, tipos, personas, adjuntos, mensajes, ultimo,
      resumen: ultimo ? ultimo.resumen : "", busqueda
    };
  }
  function analizarTodos(hilos, ctx) { return (hilos || []).map((h) => analizar(h, ctx)).sort((a, b) => b.fecha - a.fecha); }

  // ---------- filtros ----------
  // q: palabras (todas tienen que estar). Busca en asunto, texto, nombres, direcciones, adjuntos y números de OC.
  function buscar(hilos, q) {
    const ws = norm(q).split(" ").filter(Boolean);
    return ws.length ? hilos.filter((h) => ws.every((w) => h.busqueda.indexOf(w) >= 0)) : hilos;
  }
  // Conversaciones de una OC y período (unidad): las que llevan a esa unidad, o las que nombran la OC sin período claro
  function deUnidad(hilos, u) {
    const n = P.cleanOc(u.oc.numero);
    return hilos.filter((h) => h.ocs.some((o) => o.numero === n && (o.unidades.includes(u.key) || !o.unidades.length)));
  }
  // Fecha corta para la lista: «14:05» (hoy), «ayer», «16 nov», «16/11/25»
  const MES3 = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  function fechaCorta(ms, hoy) {
    const d = new Date(ms), h = hoy || new Date(), dia = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const dif = Math.round((dia(h) - dia(d)) / 864e5);
    if (dif === 0) return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    if (dif === 1) return "ayer";
    if (d.getFullYear() === h.getFullYear()) return d.getDate() + " " + MES3[d.getMonth()];
    return d.getDate() + "/" + (d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2);
  }
  const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  function fechaLarga(ms) {
    const d = new Date(ms);
    return DIAS[d.getDay()] + " " + d.getDate() + " " + MES3[d.getMonth()] + " " + d.getFullYear() + ", " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function tamano(b) { return b >= 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round((b || 0) / 1024)) + " KB"; }

  const api = { DOMINIOS, partes, direccion, direcciones, nombreDe, clienteDeCorreo, limpiar, resumen, sinCabeceraReenvio, ocsDe, periodoDe, tiposDe, analizar, analizarTodos, buscar, deUnidad, fechaCorta, fechaLarga, tamano };
  if (typeof module === "object" && module.exports) module.exports = api; else root.Correos = api;
})(typeof self !== "undefined" ? self : this);
