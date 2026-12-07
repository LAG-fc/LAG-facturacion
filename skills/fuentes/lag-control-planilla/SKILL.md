---
name: lag-control-planilla
description: Revisa la planilla de Facturación de LAG Panificados / Panificación Grand Bourg (Google Sheets, hojas HERNAN BRUSSA y LAG PANIFICADOS) y encuentra errores de carga - subtotal más IVA que no da el total, totales del mes con la fórmula SUM corrida, facturas repetidas, fechas imposibles, notas de crédito mal cargadas o sin su factura, facturas anuladas sin la de reemplazo, IVA raro, descripciones sin OC o sin período - y resume lo facturado por mes y lo que está por cobrar (ESTADO DEBE). Usala siempre que pidan controlar, revisar, auditar o chequear la planilla de facturación, buscar errores o duplicados, ver si cierran los totales o el IVA del mes, revisar las notas de crédito, o saber cuánto deben Cook Master o Grupo L, aunque no nombren la skill. Solo lee la planilla; no la modifica.
compatibility: Necesita el conector de Google Sheets (solo lectura; Google Drive para encontrar la planilla) y Node.js 18 o más nuevo para el script.
---

# Control de la planilla de Facturación (LAG Panificados)

La planilla «Facturación» la cargan a mano varias personas. Esta skill la revisa entera y dice qué está mal, qué
conviene mirar y cuánto hay por cobrar, con el número de fila de cada cosa para que la persona lo corrija.

Las reglas de la planilla (columnas, bloques por mes, tipos de comprobante, cómo se escriben las descripciones y las
NC) están en `references/reglas-facturacion.md`: leelas si tenés que explicar un hallazgo.

**Solo lectura.** No cambies la planilla. Las correcciones las hace la persona a mano. Si te pide expresamente que
corrijas algo vos, mostrale la celda exacta (hoja, fila, columna), el valor actual y el nuevo, y esperá un «sí» claro
antes de escribir; nunca borres ni muevas filas, y no toques la tabla de la derecha (columnas Q en adelante).

## Pasos

### 1. Leer la planilla
Buscala en Drive (`title = 'Facturación'` o `title contains 'Facturaci'`, tipo hoja de cálculo de Google, dentro de
la carpeta Facturacion) y leé las dos hojas como dice `references/datos-drive.md`, sección 3. Lo mejor es la
lectura con `includeGridData` (fechas e importes exactos). Guardá la respuesta en `trabajo/planilla.json`, o usá el
archivo donde el sistema la dejó.

### 2. Correr el control

```bash
node <carpeta de la skill>/scripts/control.js --planilla trabajo/planilla.json --hoy 2026-12-07
```

- Con `get_values`, pasá un `--planilla` por hoja.
- `--desde 2026-10` revisa solo desde ese mes (útil si piden «lo de este mes» o la planilla es muy larga).
- `--json` devuelve lo mismo en JSON.

El script devuelve, en Markdown:

| Sección | Qué trae |
|---|---|
| **Errores para corregir** | subtotal + IVA ≠ FINAL; faltan importes; número de factura repetido; fecha imposible (año 2626); NC en positivo; NC que anula una factura que no está en la hoja; NC que suman más que la factura; total del mes que no coincide con sus filas (y qué filas suma en realidad la fórmula) |
| **Para revisar** | importe negativo con tipo «A» (NC mal escrita); IVA que no es una alícuota de ARCA; fecha posterior a hoy o en el bloque de otro mes; Cook Master sin OC; Grupo L sin período; razón social distinta; factura anulada sin la de reemplazo |
| **Información** | qué NC anula a qué factura y cuál la reemplaza; NC parciales; números de factura salteados |
| **Totales por mes** | filas, IVA y FINAL de cada mes y hoja, sumando las filas |
| **Por cobrar** | facturas vigentes con ESTADO «DEBE», por cliente, y la más vieja |

### 3. La respuesta
En castellano rioplatense, sin jerga técnica, ordenado por importancia:

1. **Errores** primero, cada uno con hoja, fila y qué cambiar («En LAG PANIFICADOS fila 31, la A 10: subtotal + IVA da
   $ 1.016.750,33 y FINAL dice $ 1.016.950,33; sobran $ 200 en FINAL o falta en el IVA. Fijate en la factura»).
   Si son muchos del mismo tipo, agrupalos.
2. **Para revisar**, en pocas líneas.
3. **Por cobrar**: el total por hoja y cliente, y la factura más vieja impaga.
4. La información (NC, reemplazos, numeración) solo si la piden o si explica un error.

No inventes la causa: si el script dice «puede que la fórmula SUM no abarque todas las filas», decí eso y cómo
comprobarlo (hacer clic en la celda del total y mirar el rango). Si te preguntan por una fila puntual, leé esa fila
de la planilla y contestá con lo que dice.

## Cómo interpretar algunos hallazgos
- **«Importe negativo con tipo A»**: es una nota de crédito cargada como factura. En TIPO FACT va «NC FC<n.º de la
  factura que anula>». El script busca la factura del mismo importe y lo dice en Información.
- **Factura repetida con el mismo importe**: casi siempre una fila cargada dos veces; la que tiene la descripción
  incompleta suele ser la que sobra. Que lo decida la persona.
- **Factura anulada sin reemplazo**: puede faltar hacer la factura nueva o estar en la otra hoja con otra
  descripción. El script ya busca en las dos hojas; si encuentra una de la misma OC sin período, lo dice.
- **Números salteados**: normal en HERNAN BRUSSA, que factura también a otros clientes. En LAG PANIFICADOS, si son
  pocos, puede faltar cargar una factura.
- **NC con fecha de otro mes dentro del bloque de la factura**: el IVA de la NC cuenta en el mes del bloque donde
  está la fila, no en el de su fecha. Mencionalo como posible problema para la liquidación del IVA, sin afirmarlo.
