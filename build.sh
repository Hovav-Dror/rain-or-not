#!/usr/bin/env bash
# Inline CSS + JS into a single self-contained HTML file: dist/rain-or-not.html
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
python3 - <<'PY'
import re
h = open('index.html', encoding='utf-8').read()
h = h.replace('<link rel="stylesheet" href="css/style.css">', '<style>\n' + open('css/style.css', encoding='utf-8').read() + '\n</style>')
h = re.sub(r'<script src="(js/[\w.]+)"></script>', lambda m: '<script>\n' + open(m.group(1), encoding='utf-8').read() + '\n</script>', h)
open('dist/rain-or-not.html', 'w', encoding='utf-8').write(h)
PY
echo "built dist/rain-or-not.html"
