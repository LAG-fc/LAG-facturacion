---
name: lag-publicar-version
description: Prepara y controla la publicación de una versión nueva de la página «Facturación LAG» (repositorio LAG-facturacion, GitHub Pages) - sube el número de versión en app.js, index.html y sw.js, arma el bloque NOVEDADES de LEEME-PUBLICAR.txt con los archivos nuevos, cambiados y borrados, y revisa que todo esté listo (scripts de index.html en el service worker, archivos que existen, sintaxis de todos los .js y del puente, clave del puente sin poner, avisos de volver a publicar el puente o las reglas de Firebase). Usala siempre que haya que publicar, lanzar o sacar una versión de la página, subir el número de versión, escribir las novedades o el LEEME, revisar si un cambio está listo para subir a GitHub, o decirle al dueño qué archivos subir, aunque no nombren la skill.
compatibility: Para usar con el repositorio LAG-facturacion clonado (por ejemplo en Claude Code), con git y Node.js 18 o más nuevo.
---

# Publicar una versión de «Facturación LAG»

La página es un sitio estático en GitHub Pages (se publica desde `main`). Cada cambio sale con un número de versión
que tiene que coincidir en seis lugares, y con un bloque «NOVEDADES» en `LEEME-PUBLICAR.txt` que el dueño lee para saber
qué cambió y qué archivos subir (a veces los sube a mano por la web de GitHub). Las reglas completas están en la sección
«Releasing a version» del `CLAUDE.md` del repositorio: leela antes de empezar.

**Esta skill no hace commits ni publica.** Solo cambia archivos del repositorio con `subir --escribir`. Hacé el commit
y el push vos, en la rama que corresponda (la que te indicaron para la sesión; a `main` solo con permiso explícito), y
nunca escribas en Drive, la planilla ni Gmail para probar.

## Pasos

### 1. Antes de subir el número
- Los cambios de la página tienen que estar hechos y probados (ver «Running and testing» en `CLAUDE.md`).
- Mirá qué cambió desde la versión publicada:

```bash
node <carpeta de la skill>/scripts/version.js archivos --repo <repositorio>
```

### 2. Elegir el número
- Algo nuevo o un cambio de comportamiento: sube el segundo número (10.2 → **10.3**).
- Un arreglo chico sin cambios visibles: tercer número (10.2 → **10.2.1**).
- Un cambio grande que cambia cómo se usa la página: primer número (10.x → **11.0**).
Si no es obvio, preguntale al dueño.

### 3. Subir el número y armar las novedades
Primero en prueba (no cambia nada), después con `--escribir`:

```bash
node <carpeta de la skill>/scripts/version.js subir --a 10.3 --titulo "Lo nuevo en pocas palabras" --repo <repositorio>
node <carpeta de la skill>/scripts/version.js subir --a 10.3 --titulo "Lo nuevo en pocas palabras" --repo <repositorio> --escribir
```

Cambia `APP_VERSION` (app.js), `#verTag`, `#verLabel` y `.auth-ver` (index.html), `VERSION` del service worker
(`facturacion-v10.3.0`) y el título de `LEEME-PUBLICAR.txt`, y agrega arriba el bloque `NOVEDADES v10.3` con las listas
de archivos y, si cambiaron `puente-google/Codigo.gs` o `firestore.rules`, el aviso de que hay que volver a publicarlos.

### 4. Completar el bloque NOVEDADES
Reemplazá lo que está entre paréntesis. Escribilo para el dueño, que no es programador:
- castellano rioplatense con voseo («tocá», «fijate»), sin palabras técnicas;
- qué cambia en la pantalla y para qué sirve, con ejemplos reales («el botón «Ver» de la OC 93031…»);
- si hay que actualizar el puente o las reglas, los pasos clic por clic (copiá el estilo de los bloques anteriores);
- las listas de archivos NUEVOS / CAMBIADOS / BORRADOS, completas (el dueño puede subir exactamente esos).
Si cambió la arquitectura (archivos nuevos, acciones del puente, eventos), actualizá también `CLAUDE.md`.

### 5. Revisar

```bash
node <carpeta de la skill>/scripts/version.js revisar --repo <repositorio>
```

Tiene que decir **✔ Lista para publicar** (o «Lista, con avisos» si los avisos son esperables). Revisa: versión igual
en los seis lugares; bloque NOVEDADES completo y con todos los archivos cambiados; cada `<script>` de index.html existe
y está en `FILES` de sw.js (si falta, la página no anda sin internet); cada archivo de `FILES` existe (si no, el service
worker no se instala); orden de carga de los módulos; `node --check` de todos los .js y del puente; que la línea
`CLAVE` del puente siga en «CAMBIAR»; y lo que falta commitear. Corregí cada error y volvé a correrlo.

### 6. Commit y aviso al dueño
- Mensaje del commit como los anteriores: `v10.3: <resumen corto>`.
- Contale al dueño, en simple: qué cambió, si tiene que actualizar el puente o las reglas (y que siga el LEEME), y
  cómo comprobarlo: en la página, Ajustes muestra «Versión de la página: 10.3» (si sigue la vieja, cerrar y volver a
  abrir la página una o dos veces para que el service worker se actualice).
- Si el push fue a una rama que no es `main`, aclarale que la página publicada no cambia hasta que eso llegue a `main`.
