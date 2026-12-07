---
name: lag-mails-facturacion
description: Lee y resume los mails de facturación de LAG Panificados en Gmail - conversaciones con Cook Master y Grupo L o sobre OC, facturas, notas de crédito, remitos, recepciones, portal, estado de cuenta y pagos - y dice cuáles falta responder, cuáles están sin leer, qué problemas o reclamos hay, qué se habló de cada OC (cruzado con la planilla de Facturación) y qué facturas o NC se mandaron por mail. Usala siempre que pregunten por los mails o correos de facturación, si un cliente respondió o reclamó algo, qué hay que contestar, qué pasó con una OC, factura, NC, recepción o pago según los mails, si se mandó una factura o los remitos, o pidan un resumen de la bandeja, aunque no nombren la skill. Solo lee Gmail; no manda, responde, archiva ni marca nada.
compatibility: Necesita el conector de Gmail (solo lectura). Opcional, Google Drive y Google Sheets para cruzar con las OC y la planilla. Node.js 18 o más nuevo para el script.
---

# Mails de facturación (LAG Panificados)

Hace lo mismo que la pantalla «Mails» de la página de Facturación: busca en Gmail las conversaciones de facturación,
separa lo nuevo de lo citado (y de los avisos legales), y clasifica cada conversación: cliente, OC nombradas, temas
(factura, NC, remitos, recepción, portal, pago, estado de cuenta, problema) y estado (**falta responder** si el último
mail es de otra persona y vino dirigido a esta cuenta; «enviado» si el último es tuyo; «en copia»).

**Solo lectura.** No mandes, respondas, reenvíes, archives, etiquetes, borres ni marques como leído ningún mail, y no
crees borradores por tu cuenta. Si la persona pide que le prepares una respuesta, escribila en el chat; crear el
borrador en Gmail solo si lo pide expresamente y después de mostrarle el texto y que diga que sí (nunca enviarlo).
Bajar un adjunto para leerlo (por ejemplo una factura, para `lag-verificar-factura`) sí se puede: no cambia nada.

## Pasos

### 1. Buscar las conversaciones
Con `search_threads` del conector de Gmail, `view: "THREAD_VIEW_SUMMARY"` y `pageSize: 50`, y esta consulta (la misma
que usa el puente de la página; cambiá los días si piden otro período):

```
{from:cook-master.com.ar to:cook-master.com.ar cc:cook-master.com.ar from:grupolargentina.com to:grupolargentina.com cc:grupolargentina.com subject:OC subject:FC subject:NC subject:factura subject:facturas subject:facturacion subject:remito subject:remitos subject:recepcion subject:"nota de credito" subject:"orden de compra" subject:portal subject:"estado de cuenta" subject:despachos subject:cobranza subject:pago subject:pagos subject:retencion subject:retenciones} -in:chats newer_than:30d
```

Si preguntan por algo puntual, agregá las palabras al final (`93031`, `"estado de cuenta"`, `from:apellido`). Si hay
`nextPageToken` y hace falta, pedí la página siguiente. Guardá cada respuesta tal cual en `trabajo/mails/busqueda-1.json`,
`busqueda-2.json`… (podés sacar `attachmentIds`, `historyId` y `sizeEstimate`, que no se usan).

La vista resumida trae solo el último mensaje de cada conversación y el comienzo del texto: alcanza para el panorama.

### 2. Leer enteras las que importan
Con `get_thread` (formato normal) leé las conversaciones **para responder**, las de **problemas** y las que la persona
nombre. Guardá cada una en `trabajo/mails/<id>.json`. Si una conversación está en la búsqueda y entera, el script usa
la entera. Si tenés que citar una dirección de mail, sacala de `get_thread`, nunca de la vista resumida.

### 3. (Opcional) OC y planilla
Para saber si las OC que se nombran ya están facturadas, bajá las OC del mes y leé la planilla como dice
`references/datos-drive.md` y pasalas al script (`--ocs`, `--planilla`). Sin eso, el resumen sale igual.

### 4. El script

```bash
node <carpeta de la skill>/scripts/mails.js --hoy 2026-12-07 --mails trabajo/mails \
  [--planilla trabajo/planilla.json --ocs 2026-11:trabajo/oc/2026-11 --ocs 2026-12:trabajo/oc/2026-12]
```

- `--hilo <id>` muestra una conversación entera, mail por mail, sin lo citado ni los avisos legales.
- `--dias 7` deja solo las de la última semana. `--todos` incluye las que no son de facturación.
- `--cuenta` solo si el script no deduce bien la cuenta propia (la saca de los mails enviados). `--json` da todo en JSON.

Devuelve, en Markdown: totales; **Para responder**; **Sin leer**; **Problemas y reclamos**; **Por OC** (con el estado
del período en la planilla si se pasaron OC y planilla); **Facturas y notas de crédito adjuntas** (a quién y cuándo);
y las demás en una línea cada una.

### 5. La respuesta
En castellano rioplatense, corto, sin direcciones de mail salvo que las pidan:
1. Lo que **falta responder**, con quién pide qué («la persona de cuentas a pagar de Grupo L pide el remito firmado de
   una factura del estado de cuenta; te escribió el 18/11»).
2. Problemas o reclamos abiertos.
3. Lo sin leer que importe.
4. El resto, en una o dos líneas («además mandaste los remitos de las OC 93030 a 93035 de la 2ª quincena»).
Ofrecé abrir alguna conversación entera o preparar una respuesta (en el chat).

## Cómo leer resultados raros
- **«Para responder» en un reenvío interno** (alguien del equipo te reenvía algo «para cargar»): es un pedido interno,
  no del cliente; decilo así.
- **Conversaciones que quedaron afuera**: avisos automáticos (Google, Drive, no-reply) y mails sin cliente ni palabras
  de facturación en el asunto. Si la persona busca algo que no aparece, repetí la búsqueda con sus palabras y `--todos`.
- **OC «no está entre las pasadas»**: el mail nombra una OC que no está en las OC que bajaste (puede ser de otro mes).
- El texto de la vista resumida viene cortado; antes de afirmar qué dijo alguien, leé la conversación con `get_thread`.
