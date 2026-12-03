---
name: add-diagnostic
description: Recipe for adding a new validation/diagnostic check to SysMARA (AX code) — choosing the code range, implementing it in diagnostics/engine.ts, testing, and documenting it on the diagnostics reference page. Use when asked to "detect", "validate", "warn about", or "catch" a spec problem.
---

# Add a SysMARA diagnostic

## Code ranges (`core/src/diagnostics/engine.ts`)
| Range | Category | Function | In use |
|---|---|---|---|
| AX1xx | Duplicate names | `checkDuplicates` | 101–106 |
| AX2xx | Unresolved references | `checkReferences` | 201–210 |
| AX3xx | Module boundaries | `checkBoundaries` | 301–304 |
| AX4xx | Orphans | `checkOrphans` | 401–404 |
| AX5xx | Edit-zone safety | `checkSafety` | 501–502 |
| AX6xx | Config consistency | `checkConsistency` | 602 (601 retired: allowed/forbidden overlap is AX301; do not reuse) |

Find the next free code by running `grep -oE "'AX[0-9]{3}'" core/src/diagnostics/engine.ts | sort -u`. **Never reuse or renumber a code.** Users and agents match on codes.

There is also an older string-code family (`UNRESOLVED_*_REF`, `BOUNDARY_*`, `INV_*`, `MOD_*`) in `spec/validator.ts`, `boundaries/` and `invariants/`. New checks go in the AX engine unless they are local to one of those modules.

## Implement
- Use the existing `diag(code, severity, message, source, path?, suggestion?)` helper. Check its exact signature at the top of `engine.ts`.
- **Severity:**
  - `error`: the build or runtime would be wrong.
  - `warning`: likely a mistake.
  - `info`: advice.
- **Message:** name the specific item (`Capability "create_order" references unknown entity "Ordr"`).
- **Suggestion:** say what to change, so an AI agent can fix it without guessing.
- **Speed:** precompute `Set` / `Map` indexes once per check (see `nameSet`). No nested `.find` inside loops.
- **Determinism:** emit diagnostics in a stable order.

## Test (`core/tests/diagnostics/diagnostics.test.ts`)
Use the existing `makeSpecs()` factory:
- a fixture that triggers the code: assert the code, severity and a message substring
- a near-miss valid fixture that does **not** trigger it
- a check that all example projects stay clean: `tests/integration/examples-validation.test.ts` must still pass

## Document
- `website/src/pages/docs/reference/diagnostics.astro`: add a row with the code, severity, meaning, example and fix.
- `core/CHANGELOG.md`: an `Added` entry.
- If the check enforces a concept, mention it on that concept page.
