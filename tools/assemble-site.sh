#!/usr/bin/env bash
# Assemble the publishable site into OUTDIR. Used by both the GitHub Pages workflow and tools/deploy.sh,
# so the two hosts always get the same files.
#
#   tools/assemble-site.sh OUTDIR VERSION
#
# VERSION (usually the short commit) is added as ?v=VERSION to the JS/CSS links in index.html,
# so browsers never mix a new page with cached old scripts.
set -euo pipefail
[ $# -eq 2 ] || { echo "usage: $0 OUTDIR VERSION" >&2; exit 2; }
OUT="$1" V="$2"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
./build.sh >/dev/null
mkdir -p "$OUT"
cp -R index.html css js icons manifest.webmanifest sw.js .nojekyll "$OUT/"
cp dist/rain-or-not.html "$OUT/"
python3 - "$OUT/index.html" "$V" <<'PY'
import re, sys
path, v = sys.argv[1], sys.argv[2]
h = open(path, encoding='utf-8').read()
h, n1 = re.subn(r'(src="js/[a-z]+\.js)"', r'\1?v=' + v + '"', h)
h, n2 = re.subn(r'(href="css/(?:leaflet|style)\.css)"', r'\1?v=' + v + '"', h)
if n1 < 7 or n2 != 2:
    sys.exit(f'assemble: expected 7 scripts and 2 stylesheets in index.html, found {n1} and {n2}')
open(path, 'w', encoding='utf-8').write(h)
PY
# The page compares this with its own ?v= when it comes back to the screen and picks up a new deploy
# (an installed app on iOS resumes the old page from memory and never reloads by itself).
printf '{"v":"%s"}\n' "$V" > "$OUT/version.json"
echo "assembled $(find "$OUT" -type f | wc -l | tr -d ' ') files in $OUT (v=$V)"
