---
name: add-cli-command
description: Recipe for adding or changing a `sysmara` CLI command or flag in core/src/cli — handler, wiring, help text, --json support, tests, README + website CLI reference + llms-full.txt. Use when a request mentions a new command, subcommand, or flag.
---

# Add a SysMARA CLI command

## Files
| Step | File |
|---|---|
| Handler | `core/src/cli/commands/<name>.ts` |
| Wiring and help | `core/src/cli/index.ts`: add an import, a `case '<name>':` in `main()`, and a line in the help text |
| Output helpers | `core/src/cli/format.ts`: use these; never call raw `console.log` with ad-hoc formatting |
| Tests | `core/tests/integration/<name>.test.ts`, or extend `cli.test.ts` |

## Handler shape
```ts
/** @module cli/commands/<name> */
import type { SysmaraConfig } from '../../types/index.js';
import { header, success, error, warning, info, table, section, bullet } from '../format.js';

export async function command<Name>(
  cwd: string,
  args: string[],            // only if it takes positionals
  config: SysmaraConfig,
  jsonMode: boolean,
): Promise<void> {
  // 1. validate the arguments; on bad input print usage and set process.exitCode = 1
  // 2. call LIBRARY functions (src/<module>) to do the work; keep the logic out of the CLI
  // 3. if jsonMode: console.log(JSON.stringify(result, null, 2)); return
  // 4. otherwise print human output through the format helpers
}
```

## Flags
- `parseFlags` in `src/cli/index.ts` handles `--k=v`, `--k v` and `--no-x`. On main, **a bare boolean `--flag` at the end of argv is dropped**. Check whether that fix has been merged from the benchmarks branch, and test your flag in the last position.
- Every command must support `--json` with a stable, documented shape. Treat that shape as a public contract.

## Tests
Call the handler directly, spy on `console.log`, and use a `mkdtemp` project dir. Cover:
- the happy path
- bad arguments (sets the exit code and prints a usage message)
- `--json` output parses and has the expected keys
- the flag in the last position of argv

## Docs (all required)
1. `core/README.md`: the CLI section.
2. `core/CHANGELOG.md`: an entry under `Added`.
3. `website/src/pages/docs/reference/cli.astro`: an `<h2>` section with the synopsis, flags table, example, and `--json` example output.
4. `website/public/llms-full.txt`: the CLI section.
5. If the command belongs to a concept, link it from that concept page.

Run `bash .claude/skills/version-sync/check-versions.sh` and the **docs-sync-auditor** agent at the end.
