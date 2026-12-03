---
name: ship-feature
description: End-to-end workflow for any meaningful change to SysMARA core — implement + test, then the MANDATORY README / CHANGELOG / website / version updates from CLAUDE.md, review, and the two-repo commit order. Use whenever a feature, fix, or behaviour change in core/ is requested.
---

# Ship a SysMARA feature

SysMARA's rule is that **documentation is the product**. A change is not done until the code, the tests, the README, the CHANGELOG and the website all agree.

## 0. Preflight
- `git -C core branch --show-current` and `git -C website branch --show-current` should name the same feature branch. If they don't, create a matching branch in both (`feature/<slug>` from `origin/main`).
- Both working trees are clean, or the existing changes are understood.
- Baseline: `npm run typecheck && npm test` passes.

## 1. Design (only for non-trivial work)
New spec concepts, graph node or edge types, new targets or breaking changes go to the **architect** agent first. Agree on the design, then continue.

## 2. Implement and test (core)
Delegate to the **core-engineer** agent. If the area has no test coverage, have **test-engineer** add characterization tests first. Use the specialised skills where they fit:
- New CLI command: `add-cli-command`
- New validation check: `add-diagnostic`
- New spec field, type or graph concept: `add-spec-concept`

Exit criteria: `npm run typecheck && npm test` is green, and `npx eslint <touched files>` is clean.

## 3. Update the core docs (mandatory)
- `core/README.md`: the feature list, Quick Start (if it is affected), the CLI reference and the API docs. Move items between **Production-Ready / Experimental / Planned** if their status changed. Every code example must still run.
- `core/CHANGELOG.md`: add an entry under the version that will ship (`## [x.y.z] - YYYY-MM-DD`), using `### Added / Fixed / Changed / Removed`. Write about the user-visible effect, not the implementation.

## 4. Update the website (mandatory)
Delegate to the **website-engineer** agent, or use the skills directly:
- New concept: the `docs-page` skill, for a page in `docs/concepts/`
- CLI change: `website/src/pages/docs/reference/cli.astro`, plus the CLI section of `website/public/llms-full.txt`
- Roadmap change: `docs/reference/roadmap.astro`
- Major feature: consider the homepage (`index.astro`) and a release post (`blog-post` skill)
- New pages: register them in `components/DocsSidebar.astro`, and add them to `public/llms.txt`

## 5. Version
- Significant feature or breaking change: bump `core/package.json` (minor for features, major for breaks before 1.0 as agreed with the user), then run the `version-sync` skill so the website matches.
- Read the `release` skill first. **CI already auto-bumps the patch version and publishes on every push to `core` main**, so a manual bump has to be coordinated with that.

## 6. Review
- Run the **docs-sync-auditor** agent. It must report no ❌ items.
- Run the **sysmara-reviewer** agent. Its verdict must be "ready".

## 7. Commit and push (order matters)
1. `core/`: code, tests, README and CHANGELOG, committed as `feat: …` / `fix: …` / `chore: …`
2. `website/`: committed as `docs: …`
3. Push both: `git -C core push -u origin HEAD` and `git -C website push -u origin HEAD`

Commit messages carry **no AI or assistant attribution**: no Co-Authored-By trailers and no "Generated with" lines. Open PRs only when the user asks.
