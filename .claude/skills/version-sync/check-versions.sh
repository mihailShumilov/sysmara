#!/usr/bin/env bash
# Verify every hard-coded SysMARA version matches core/package.json.
# Usage: bash <path-to>/version-sync/check-versions.sh   (from anywhere inside the workspace)
# Exit 1 if any location is out of sync.
set -u
# Locate the workspace that holds both repos (works from root .claude, core/.claude or website/.claude).
find_ws() { local d; for d in "$PWD" "$(cd "$(dirname "$0")" && pwd)"; do
  while [ "$d" != "/" ]; do [ -f "$d/core/package.json" ] && [ -d "$d/website/src" ] && { echo "$d"; return; }; d=$(dirname "$d"); done; done; }
ROOT=$(find_ws)
[ -n "$ROOT" ] || { echo "Need core/ and website/ checked out side by side (workspace layout)."; exit 2; }
V=$(node -p "require('$ROOT/core/package.json').version")
MM=$(echo "$V" | cut -d. -f1,2)
fail=0
ok()  { printf '  \033[32mOK\033[0m   %s\n' "$1"; }
bad() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=1; }

echo "core/package.json version: $V"
# 1. Exact-version locations: must contain $V and no other x.y.z
check_exact() {
  local f="$ROOT/$1"
  [ -f "$f" ] || { bad "$1 (missing file)"; return; }
  local others
  others=$(grep -noE '\bv[0-9]+\.[0-9]+\.[0-9]+' "$f" | grep -vE "v${V//./\\.}\$" | grep -vE ':0\.0\.0$' || true)
  if grep -qE "${V//./\\.}" "$f" && [ -z "$others" ]; then ok "$1"
  else bad "$1 — expected $V; found: $(echo "$others" | tr '\n' ' ')"; fi
}
check_exact website/src/components/Nav.astro
check_exact website/src/components/Footer.astro

# 2. Must mention current version (may also contain history)
check_mentions() {
  local f="$ROOT/$1"
  [ -f "$f" ] || { bad "$1 (missing file)"; return; }
  if grep -qE "${V//./\\.}" "$f"; then ok "$1 mentions $V"; else bad "$1 does not mention $V"; fi
}
check_mentions website/src/pages/index.astro
check_mentions website/src/pages/docs/reference/cli.astro
check_mentions website/src/pages/docs/reference/roadmap.astro
check_mentions core/CHANGELOG.md
grep -qE "Current Status: v${V//./\\.}" "$ROOT/website/src/pages/docs/reference/roadmap.astro" \
  && ok "roadmap 'Current Status' = v$V" || bad "roadmap 'Current Status' != v$V"

# 3. CLI --version constant (should read package.json; flag if hard-coded and stale)
CLI="$ROOT/core/src/cli/index.ts"
if grep -qE "const VERSION = '" "$CLI"; then
  CV=$(grep -oE "const VERSION = '[^']+'" "$CLI" | cut -d"'" -f2)
  [ "$CV" = "$V" ] && ok "core/src/cli/index.ts VERSION=$CV (hard-coded)" \
    || bad "core/src/cli/index.ts VERSION=$CV (hard-coded, stale; prefer reading package.json)"
else ok "core/src/cli/index.ts reads version dynamically"; fi

# 4. Informational: other version mentions on site
echo "Other mentions of v$MM.x on the site (review manually):"
grep -rlE "v?${MM//./\\.}\.[0-9]+" "$ROOT/website/src" 2>/dev/null | sed "s#$ROOT/#    #"
exit $fail
