#!/usr/bin/env bash
# Automated code-quality signals for core/. Read-only. Prints a report; exit 0.
# Usage: bash <path-to>/quality-audit/quality-scan.sh [srcDir]   (from anywhere inside core or the workspace)
set -u
# Locate core/: the @sysmara/core package dir, or a workspace containing core/.
find_core() { local d; for d in "$PWD" "$(cd "$(dirname "$0")" && pwd)"; do
  while [ "$d" != "/" ]; do
    grep -qs '"name": "@sysmara/core"' "$d/package.json" && { echo "$d"; return; }
    grep -qs '"name": "@sysmara/core"' "$d/core/package.json" && { echo "$d/core"; return; }
    d=$(dirname "$d"); done; done; }
CORE=$(find_core); [ -n "$CORE" ] || { echo "cannot find @sysmara/core"; exit 2; }
SRC="${1:-$CORE/src}"; case "$SRC" in /*) ;; *) [ -d "$PWD/$SRC" ] && SRC="$PWD/$SRC" || SRC="$CORE/${SRC#core/}";; esac
h() { printf '\n== %s\n' "$1"; }
cd "$CORE"

h "Typecheck";  npx tsc --noEmit >/dev/null 2>&1 && echo "clean" || echo "FAILING (run npm run typecheck)"
h "Tests";      npx vitest run 2>&1 | grep -E "Test Files|Tests " | sed 's/^ *//'
h "ESLint errors by rule (src + tests)"
npx eslint src tests -f json 2>/dev/null | node -e '
let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const r=JSON.parse(d);const m={};let src=0;
for(const f of r)for(const x of f.messages){m[x.ruleId||"fatal"]=(m[x.ruleId||"fatal"]||0)+1;if(f.filePath.includes("/src/"))src++;}
const t=Object.values(m).reduce((a,b)=>a+b,0);console.log("total:",t,"(in src/:",src+")");
Object.entries(m).sort((a,b)=>b[1]-a[1]).forEach(([k,v])=>console.log(String(v).padStart(5),k));}catch{console.log("eslint output unparseable")}})'
h "Largest files (>400 lines)"
find "$SRC" -name '*.ts' -exec wc -l {} + | grep -v ' total$' | awk '$1>400' | sort -rn | sed "s#$CORE/##"
h "Long functions (>60 lines, heuristic)"
for f in $(find "$SRC" -name '*.ts'); do
  awk -v F="${f#$CORE/}" '
    /^(export )?(async )?function |^  (private |public |static |async )*[a-zA-Z_]+\(.*\)[^;]*\{$/ { if (name!="" && NR-start>60) print NR-start, F":"start, name; name=$0; start=NR }
    END { if (name!="" && NR-start>60) print NR-start, F":"start, name }' "$f"
done | sort -rn | head -15 | cut -c1-140
h "Duplicate top-level function names across files"
grep -rhoE '^(export )?function [A-Za-z0-9_]+' "$SRC" | awk '{print $NF}' | sort | uniq -c | awk '$1>1' | sort -rn | while read -r c n; do
  printf '%3s × %s: ' "$c" "$n"; grep -rlE "^(export )?function $n\b" "$SRC" | sed "s#$CORE/##" | tr '\n' ' '; echo; done
h "Type-safety escapes in src/"
printf 'non-null assertions (!.|!) ~ %s\n' "$(grep -rEo '[A-Za-z0-9_\)\]]!(\.|\)|;|,| )' "$SRC" | grep -v '!=' | wc -l | tr -d ' ')"
printf "'as unknown as' casts: %s\n" "$(grep -rn 'as unknown as' "$SRC" | wc -l | tr -d ' ')"
printf "': any' / '<any>': %s\n" "$(grep -rnE ':\s*any\b|<any>' "$SRC" | wc -l | tr -d ' ')"
h "Error-handling smells"
printf 'empty catch blocks: %s\n' "$(grep -rnE 'catch\s*(\([^)]*\))?\s*\{\s*\}' "$SRC" | wc -l | tr -d ' ')"
echo "process.exit outside src/cli:"; grep -rn 'process\.exit' "$SRC" | grep -v '/cli/' | sed "s#$CORE/##" || true
h "Perf smells"
grep -rn '\.shift()' "$SRC" | sed "s#$CORE/##" | sed 's/^/  queue.shift (O(n) dequeue): /'
h "TODO / FIXME (excluding template strings is manual)"
grep -rnE '//\s*(TODO|FIXME|HACK|XXX)' "$SRC" | sed "s#$CORE/##" | head -20
h "Optional tools"
for t in knip jscpd madge; do [ -x "node_modules/.bin/$t" ] && echo "$t: installed" || echo "$t: not installed (npx $t works ad hoc)"; done
echo; echo "Done. Feed hotspots to the code-quality-auditor agent."
