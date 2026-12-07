#!/usr/bin/env python3
"""Arma los .zip de las skills de LAG Panificados.

Uso (desde la carpeta del proyecto):
    python3 skills/empaquetar.py            # todas las skills
    python3 skills/empaquetar.py lag-control-planilla

Para cada carpeta de skills/fuentes/<skill>:
  1. la copia a skills/.armado/<skill>/ (carpeta temporal, no se sube a GitHub);
  2. si sus scripts usan la ayuda común, le agrega scripts/lib/ con los módulos de la página (period.js, ...) y lag.js,
     así la skill usa exactamente la misma lógica que la página, y las guías de skills/comun/referencias que su
     SKILL.md nombra (references/<guía>.md);
  3. revisa el SKILL.md (nombre y descripción) y que los scripts no tengan errores de sintaxis (si hay node);
  4. arma skills/<skill>.zip con la carpeta <skill>/ adentro (el formato que acepta Claude al subir una skill).
"""
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent          # carpeta del proyecto
SKILLS = RAIZ / "skills"
FUENTES = SKILLS / "fuentes"
ARMADO = SKILLS / ".armado"
MODULOS = ["period.js", "pdfcrypt.js", "pdftext.js", "ocparse.js", "factparse.js", "xlsx.js",
           "despachos.js", "grupol.js", "cruce.js", "flujo.js", "correos.js"]


def revisar(carpeta: Path):
    md = (carpeta / "SKILL.md").read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n", md, re.S)
    if not m:
        raise SystemExit(f"{carpeta.name}: el SKILL.md no empieza con el encabezado --- name / description ---")
    cab = m.group(1)
    nombre = re.search(r"^name:\s*(.+)$", cab, re.M)
    desc = re.search(r"^description:\s*(.+)$", cab, re.M)
    if not nombre or nombre.group(1).strip() != carpeta.name:
        raise SystemExit(f"{carpeta.name}: el name del SKILL.md tiene que ser igual al nombre de la carpeta")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", carpeta.name) or len(carpeta.name) > 64:
        raise SystemExit(f"{carpeta.name}: el nombre tiene que ser en minúsculas con guiones (máx. 64)")
    if not desc:
        raise SystemExit(f"{carpeta.name}: falta description")
    d = desc.group(1).strip()
    if len(d) > 1024 or "<" in d or ">" in d:
        raise SystemExit(f"{carpeta.name}: la description tiene más de 1024 caracteres o usa < >")
    if len(md.splitlines()) > 500:
        print(f"  ! {carpeta.name}: el SKILL.md tiene más de 500 líneas")


def sintaxis(carpeta: Path):
    if not shutil.which("node"):
        return
    for js in sorted(carpeta.rglob("*.js")):
        r = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True)
        if r.returncode:
            raise SystemExit(f"Error de sintaxis en {js.relative_to(ARMADO)}:\n{r.stderr}")


def armar(nombre: str) -> Path:
    fuente = FUENTES / nombre
    if not (fuente / "SKILL.md").exists():
        raise SystemExit(f"No existe {fuente}/SKILL.md")
    destino = ARMADO / nombre
    if destino.exists():
        shutil.rmtree(destino)
    shutil.copytree(fuente, destino, ignore=shutil.ignore_patterns("__pycache__", "node_modules", ".DS_Store", "evals"))
    # Guías compartidas (skills/comun/referencias) que el SKILL.md nombra como references/<archivo>.md
    md = (destino / "SKILL.md").read_text(encoding="utf-8")
    for ref in sorted(set(re.findall(r"references/([\w.-]+\.md)", md))):
        comun = SKILLS / "comun" / "referencias" / ref
        if not (destino / "references" / ref).exists():
            if not comun.exists():
                raise SystemExit(f"{nombre}: el SKILL.md nombra references/{ref}, que no existe")
            (destino / "references").mkdir(exist_ok=True)
            shutil.copy2(comun, destino / "references" / ref)
    scripts = destino / "scripts"
    # solo si algún script usa la ayuda común (require("./lib/lag.js"))
    if any("./lib/" in f.read_text(encoding="utf-8") for f in scripts.glob("*.js")):
        lib = scripts / "lib"
        lib.mkdir(parents=True, exist_ok=True)
        for m in MODULOS:
            shutil.copy2(RAIZ / m, lib / m)
        shutil.copy2(SKILLS / "comun" / "lag.js", lib / "lag.js")
    revisar(destino)
    sintaxis(destino)
    zip_path = SKILLS / f"{nombre}.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(destino.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(ARMADO))
    print(f"  ✔ {zip_path.relative_to(RAIZ)}  ({zip_path.stat().st_size // 1024} KB)")
    return zip_path


def main():
    nombres = sys.argv[1:] or sorted(p.name for p in FUENTES.iterdir() if (p / "SKILL.md").exists())
    ARMADO.mkdir(parents=True, exist_ok=True)
    print("Armando skills:")
    for n in nombres:
        armar(n)


if __name__ == "__main__":
    main()
