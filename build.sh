#!/usr/bin/env bash
# Inline CSS + JS into a single self-contained HTML file: dist/rain-or-not.html
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
python3 - <<'PY'
import re
h = open('index.html', encoding='utf-8').read()
h = re.sub(r'<link rel="stylesheet" href="(css/[\w.]+)">', lambda m: '<style>\n' + open(m.group(1), encoding='utf-8').read() + '\n</style>', h)
h = re.sub(r'<script (?:async )?src="(js/[\w.]+)"></script>', lambda m: '<script>\n' + open(m.group(1), encoding='utf-8').read() + '\n</script>', h)
from urllib.parse import quote
fav = open('icons/favicon.svg', encoding='utf-8').read().strip()
h = h.replace('href="icons/favicon.svg"', 'href="data:image/svg+xml,' + quote(fav, safe=' =:/') + '"')
open('dist/rain-or-not.html', 'w', encoding='utf-8').write(h)
PY
echo "built dist/rain-or-not.html"
