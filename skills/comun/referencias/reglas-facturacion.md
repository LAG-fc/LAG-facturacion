# Reglas de facturación de LAG Panificados

Son las mismas reglas que usa la página «Facturación LAG» (archivos `period.js`, `flujo.js` y `cruce.js` del proyecto;
los scripts de la skill los traen copiados en `scripts/lib/`).

## Clientes y períodos

**Cook Master** (receptor «COOK MASTER S R L»)
- Varias OC por mes: una por sede (comedor). Sedes habituales: Centro de Contención (CC), CSPLA / Penal de Menores (CS),
  La Plata (LP), UP 59, UP 60, Alcaidía Merlo; desde fines de 2026 también Campana (Alcaidía Campana, UP 21, UP 41, UP 57)
  y OC sueltas (repartos, buffet, hospital).
- Se factura **por quincena**: 1ª quincena = 1 al 15 (se factura el 15); 2ª quincena = 16 al último día (se factura el
  último día del mes).
- «Qué toca hoy»: del 15 al 29 → la 1ª quincena del mes; del 30 (o el último día, en febrero) al 14 del mes siguiente →
  la 2ª quincena (la del mes anterior, si ya cambió el mes).
- Una OC no se factura en un período que terminó antes de su fecha de entrega (por ejemplo, una OC que empieza el 30/11
  no tiene 1ª quincena).
- Cantidades: Excel mensual «Despachos Brussa <Mes>.xlsx», una hoja por sede (UP 59, UP 60 y Alcaidía comparten la hoja
  «Merlo»). Precios e IVA: los de la OC (IVA 10,5 % pan; 21 % otros productos).

**Grupo L** (receptor «TEYLEM S. A.» y otras razones sociales del grupo)
- Una OC por mes (formato SAP, número 44004…). Se factura **por semana de lunes a sábado**, el sábado.
- Una semana que cruza de mes se factura en dos partes, una con cada mes (ej.: semana del 30/11 al 5/12 → «30/11» con
  noviembre y «1 al 5/12» con diciembre). Una parte sin ninguna entrega no se factura.
- Cantidades: los Excel «PEDIDO SEMANAL» (uno por semana, a veces uno extra para un día suelto, ej. «3DF VIERNES 04-12»).
  El encabezado dice «FECHA: DEL dd/mm/aaaa AL dd/mm/aaaa» y a veces tiene errores de tipeo que la lógica corrige
  («DEL 30/12 AL 05/12» → 30/11).

## La planilla de Facturación

- Columnas (por el texto del encabezado): fecha (sin título o «FECHA»), `Nº FACT`, `TIPO FACT`, `RAZON SOCIAL`,
  `DESCRIPCIÓN`, `SUBTOTAL`, `IVA`, `FINAL`, `REMITOS ENV`, `REMITOS FALTANTE`, `FC (MAIL O PORTAL)`, `ESTADO`
  (pago / DEBE), `Fecha pago`, `Plazo`, `TOTAL DEBE`.
- Cada mes es un bloque que termina con una fila con el nombre del mes en la columna A (`NOVIEMBRE`) y las sumas de IVA
  y FINAL (`=SUM(...)`).
- Una hoja por emisor: `HERNAN BRUSSA` = Panificación Grand Bourg; `LAG PANIFICADOS` = LAG Panificados SRL. Los números
  de factura y de NC son de cada emisor: «A 22» de una hoja no es la misma factura que «A 22» de la otra.
- TIPO FACT: `A` (factura A, código 001), `eA` (factura de crédito electrónica MiPyME, 201), `NC FC<n>` (nota de crédito
  A que anula la factura A n.º n, 003), `NC eA<n>` (NC de la eA n.º n, 203). Las NC van con importes negativos.
- La DESCRIPCIÓN se escribe a mano y dice cliente, OC, período y sede: «Cook Master OC 93031 (16 al 30/11) C.Contencion»,
  «Grupo L (sem 16 al 21/11)». Formatos de período que se entienden: «16 al 30/11», «1/10 al 31/10», «11.3 AL 31.3»,
  «30 y 31/5», «7 al8/7», «13 al 18» (mes de la fecha de la fila), «10/10», «(Abril)». Las filas de Grupo L no llevan OC.

## Cuándo un período está facturado

- Una fila va a cada OC + período que su descripción cubre en al menos la mitad; si no, al que más se superpone. Una
  factura del mes entero cuenta para las dos quincenas. Una fila de Cook Master sin período va al último período de esa
  OC terminado antes de la fecha de la fila (hasta 60 días).
- Una factura está **anulada** si sus NC (de la misma hoja) suman al menos el 98 % de su total. Una fila negativa sin
  «NC …» anula una factura del mismo importe del mismo período.
- El período está **facturado** si tiene al menos una factura vigente; **anulado** si todas sus facturas se anularon y
  falta la nueva; **sin factura** si no hay filas.
