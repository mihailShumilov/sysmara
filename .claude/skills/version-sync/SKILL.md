---
name: version-sync
description: Check and fix that every hard-coded SysMARA version (website Nav/Footer/homepage/CLI reference/roadmap, core CLI --version constant, CHANGELOG) matches core/package.json. Use after any version bump, before release, or when the docs-sync audit flags versions.
---

# Version sync

Core and website must always show the same version.

## Check
```bash
bash .claude/skills/version-sync/check-versions.sh    # from the core repo root; exit 1 = drift
```
The script checks:
- **Exact match**: `website/src/components/Nav.astro` and `Footer.astro`. They may not contain any other `vX.Y.Z`.
- **Must mention the current version**: `website/src/pages/index.astro`, `docs/reference/cli.astro`, `docs/reference/roadmap.astro` (the "Current Status" line too) and `core/CHANGELOG.md`.
- **`core/src/cli/index.ts`**: the `VERSION` constant.
- It also lists, for manual review, other pages that mention the same minor version.

## Fix
1. **Nav and Footer.** Replace the version stat, the chip and the ticker text. The masthead "Issue NNN" counter in `Nav.astro` is incremented by hand on each release.
2. **Homepage.** Update the version badges and the "NEW IN vX.Y" copy.
3. **`cli.astro`.** Update the version line.
4. **`roadmap.astro`.** Update "Current Status" and add a history entry. Move any shipped items out of "What Is Coming Next".
5. **`sysmara-orm.astro`** and other concept pages. Only change them if the statement is about the current version. Historical mentions ("since v0.7.0") stay.
6. **`core/CHANGELOG.md`.** Make sure there is a `## [X.Y.Z] - date` section. Versions 0.8.1–0.8.3 have been missing, so backfill them from `git -C core log --oneline v0.8.0..` if needed.
7. **`core/src/cli/index.ts`.** The best fix is to stop hard-coding: read the version from `package.json` at runtime, resolved relative to the compiled file:
   ```ts
   import { readFileSync } from 'node:fs';
   const VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;
   ```
   Check that the relative path is right from `dist/cli/index.js`, and test `node dist/cli/index.js --version`. This is a core change, so it follows the `ship-feature` skill (CHANGELOG `Fixed`).

Don't edit historical blog posts.

Run the script again and make sure it exits 0.
