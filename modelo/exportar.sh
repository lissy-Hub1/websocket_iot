#!/bin/sh
# Exporta cada pieza del gemelo digital a STL binario (un archivo por pieza, en su marco local).
# Uso (desde la raíz del repo):  sh modelo/exportar.sh
# Requiere OpenSCAD (macOS: brew install --cask openscad@snapshot).
set -e
cd "$(dirname "$0")"
OPENSCAD="${OPENSCAD:-$(command -v openscad || echo /Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD)}"
mkdir -p stl
for p in chassis rueda turret cabin glass boom stick bucket teeth; do
  "$OPENSCAD" -q -D "parte=\"$p\"" --export-format binstl -o "stl/$p.stl" excavadora.scad
  echo "stl/$p.stl  $(wc -c < "stl/$p.stl" | tr -d ' ') bytes"
done
# Vista previa del ensamble (para comparar contra las fotografías)
"$OPENSCAD" -q --render --imgsize=1200,800 --camera=0,0,40,62,0,-40,0 --viewall --autocenter --colorscheme=Tomorrow -o ensamble.png excavadora.scad
echo "ensamble.png"
