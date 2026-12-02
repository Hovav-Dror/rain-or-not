#!/usr/bin/env bash
# Deploy the site to numbersguys.com/weather/ as static files (same layout as /knesset26/).
#
#   tools/deploy.sh              assemble, upload a new release, switch to it, prune, check the live site
#   tools/deploy.sh --dry-run    assemble, then show what rsync would send; change nothing on the server
#   tools/deploy.sh --rollback   switch back to the release before the current one
#   tools/deploy.sh --no-check   skip the live-site check (for example before nginx is set up)
#   tools/deploy.sh --allow-dirty  deploy even with uncommitted changes (the release name says -dirty)
#
# On the server (one-time, needs sudo, done by the owner): install deploy/nginx/weather.conf as
# /etc/nginx/snippets/weather.conf, include it in the numbersguys.com HTTPS block, reload nginx.
#   /srv/static/weather            symlink to the live release
#   /srv/static/weather-releases/  one folder per release; unchanged files are hard links to the previous one
# Nothing here needs sudo, restarts a service, runs git or builds on the server.
#
# Settings, overridable from the environment:
#   W_HOST=personal-server  W_BASE=/srv/static  W_URL=https://numbersguys.com/weather/  W_KEEP=5
set -euo pipefail

HOST=${W_HOST-personal-server}
BASE=${W_BASE:-/srv/static}
URL=${W_URL-https://numbersguys.com/weather/}
KEEP=${W_KEEP:-5}
NAME=weather
IMS_DATA=${W_IMS_DATA:-$BASE/weather-data}
IMS_BIN=${W_IMS_BIN:-weather-ims}   # relative to the remote home directory
LINK="$BASE/$NAME"
RELS="$BASE/$NAME-releases"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

DRY=0 ROLLBACK=0 CHECK=1 DIRTY_OK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --rollback) ROLLBACK=1 ;;
    --no-check) CHECK=0 ;;
    --allow-dirty) DIRTY_OK=1 ;;
    -h|--help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n== %s\n' "$*"; }
die() { printf 'deploy: %s\n' "$*" >&2; exit 1; }
q() { printf '%q' "$1"; }
remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST" "$1"; }

# Point the live symlink at a release atomically: a new link under a temporary name, then a rename over the old one.
switch_to() {
  local rel="$1" tmp="$BASE/.$NAME.tmp"
  remote "ln -sfn $(q "$rel") $(q "$tmp") && mv -Tf $(q "$tmp") $(q "$LINK")"
  echo "live: $(remote "readlink $(q "$LINK")")"
}

header() {
  curl -fsS --max-time 20 -o /dev/null -D - ${3:+-H "Accept-Encoding: $3"} "$1" | tr -d '\r' \
    | awk -F': ' -v h="$2" 'tolower($1)==h{print $2}'
}

check_live() {
  [ "$CHECK" = 1 ] || { echo "live check skipped (--no-check)"; return 0; }
  say "Checking $URL"
  local tmpd f; tmpd="$(mktemp -d)"
  curl -fsS --max-time 20 -H 'Cache-Control: no-cache' -o "$tmpd/index.html" "$URL" || { rm -rf "$tmpd"; die "home page did not load"; }
  cmp -s "$tmpd/index.html" "$SITE/index.html" || { rm -rf "$tmpd"; die "the live home page is not this build (cache, wrong symlink or nginx root?)"; }
  rm -rf "$tmpd"
  echo "home page: matches this build"
  for f in version.json js/core.js css/style.css sw.js manifest.webmanifest icons/icon-192.png rain-or-not.html ims/stations.json ims/fc/index.json ims/grid/ecmwf_ifs025.json; do
    curl -fsS --max-time 20 -o /dev/null "$URL$f" || die "missing on the live site: $f"
    echo "ok: $f  ($(header "$URL$f" content-type))"
  done
  [ "$(header "$URL"manifest.webmanifest content-type)" = "application/manifest+json" ] \
    || echo "warning: manifest.webmanifest is not served as application/manifest+json" >&2
  echo "compression (js): $(header "$URL"js/core.js content-encoding gzip || true)"
  echo "redirect without slash: $(curl -fsS -o /dev/null -w '%{http_code} -> %{redirect_url}' "${URL%/}")"
}

# ---------- rollback ----------
if [ "$ROLLBACK" = 1 ]; then
  say "Rolling back"
  cur="$(remote "readlink $(q "$LINK")")" || die "no live release at $LINK"
  prev="$(remote "ls -1 $(q "$RELS")" | sort | awk -v c="$(basename "$cur")" '$0 < c' | tail -1)"
  [ -n "$prev" ] || die "no release older than $(basename "$cur")"
  echo "from $(basename "$cur") to $prev"
  switch_to "$RELS/$prev"
  curl -fsS --max-time 20 -o /dev/null "$URL" && echo "home page loads"
  exit 0
fi

# ---------- assemble ----------
rev="$(git -C "$ROOT" rev-parse --short HEAD)"
if ! git -C "$ROOT" diff --quiet HEAD -- . ':!dist'; then
  [ "$DIRTY_OK" = 1 ] || die "uncommitted changes; commit first, or pass --allow-dirty"
  rev="$rev-dirty$(date +%H%M%S)"   # unique, so the page sees each dirty deploy as new
fi
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
SITE="$WORK/site"
say "Assembling ($rev)"
"$ROOT/tools/assemble-site.sh" "$SITE" "$rev"
rm -f "$SITE/.nojekyll"   # only GitHub Pages needs it
REL="$RELS/$(date +%Y%m%d-%H%M%S)-$rev"

say "Server $HOST:$BASE"
remote "test -d $(q "$BASE") && test -w $(q "$BASE")" || die "$BASE is missing or not writable on $HOST"
remote "mkdir -p $(q "$RELS")"
prev="$(remote "readlink $(q "$LINK") 2>/dev/null || true")"
echo "current: ${prev:-none}"
echo "new:     $REL"
link_dest=()
[ -n "$prev" ] && link_dest=(--link-dest="$prev")

if [ "$DRY" = 1 ]; then
  say "Dry run: what rsync would send"
  out="$(rsync -a -c -n -i ${link_dest[@]+"${link_dest[@]}"} "$SITE/" "$HOST:$REL/")" || die "rsync dry run failed"
  printf '%s\n' "$out" | grep -v -E '^(hf|cd)' || true
  echo "(nothing changed on the server)"
  exit 0
fi

say "Uploading"
out="$(rsync -a -c --stats ${link_dest[@]+"${link_dest[@]}"} "$SITE/" "$HOST:$REL/")" || die "rsync failed; the live site is unchanged"
printf '%s\n' "$out" | grep -E 'Number of (regular )?files transferred|Total transferred file size' || true
remote "chmod -R u+rwX,go+rX $(q "$REL")"

# Never switch to a partial release: same file count, and the same home page.
want="$(cd "$SITE" && find . -type f | wc -l | tr -d ' ')"
got="$(remote "cd $(q "$REL") && find . -type f | wc -l" | tr -d ' ')"
[ "$got" = "$want" ] || die "the new release has $got files, the build has $want; the live site is unchanged"
remote "cat $(q "$REL/index.html")" | cmp -s - "$SITE/index.html" || die "index.html on the server differs from the build; the live site is unchanged"
echo "verified: $got files"

# IMS data: the cron collector (server/ims-collect.py) writes into $IMS_DATA; each release links it as ims/.
say "IMS collector"
rsync -a "$ROOT/server/" "$HOST:$IMS_BIN/" || die "could not copy the IMS collector"
remote "mkdir -p $(q "$IMS_DATA/public") && ln -sfn $(q "$IMS_DATA/public") $(q "$REL/ims")"
echo "collector in $IMS_BIN, data linked as $REL/ims"
# The IMS API token (for `ims-collect.py backfill`) lives outside the repo, in ~/.ims-token here and on the server.
if [ -f "$HOME/.ims-token" ]; then
  remote "umask 077 && cat > .ims-token" < "$HOME/.ims-token" || die "could not copy the IMS API token"
  echo "IMS API token copied to ~/.ims-token on $HOST"
fi

say "Switching"
switch_to "$REL"

say "Pruning: keeping the newest $KEEP releases"
remote "cd $(q "$RELS") && ls -1 | sort -r | tail -n +$((KEEP + 1)) | while read -r d; do
  [ \"\$(readlink $(q "$LINK"))\" = \"$RELS/\$d\" ] && continue; rm -rf -- \"\$d\" && echo \"removed \$d\"; done
  du -sh . | cut -f1 | sed 's/^/releases on disk: /'"

check_live
say "Done"
