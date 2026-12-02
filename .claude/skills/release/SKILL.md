---
name: release
description: Release procedure for SysMARA — merge feature branches, handle the CI auto-patch-bump + npm publish on core main, intentional minor/major bumps via workflow_dispatch, website deploy, version sync, and the two-repo commit/push order. Use when the user says release, publish, ship to npm, merge to main, or "push to live".
---

# Release SysMARA

## How CI behaves (read before doing anything)
- **core** `.github/workflows/release.yml` runs on **every push to `main`**, except changes that only touch `**.md` or `docs/**`. Each run does the following:
  1. typecheck, test and build
  2. `npm version patch`
  3. commit `chore: bump version to vX [skip ci]` back to `main`
  4. `npm publish --provenance` (OIDC)
  5. create a GitHub release

  So **every merge to main publishes a patch release**. For a minor or major release, start the workflow by hand: `gh workflow run release.yml -R mihailShumilov/sysmara -f bump=minor`.
- Consequence: **don't hand-edit the `version` in `core/package.json` on a branch that will merge to main.** CI bumps from whatever is there, so a branch set to `0.9.0` would publish `0.9.1`. Either leave the version alone and use `workflow_dispatch` with `bump=minor`, or set it to one below the target. The unmerged `feature/empirical-validation-and-benchmarks` branch hard-codes `0.9.0`; resolve that before merging it.
- **core** `ci.yml` runs typecheck and test on Node 20 and 22 for PRs and pushes. Lint isn't gated yet.
- **website** `deploy.yml` builds on PRs and `main` and deploys `main` to GitHub Pages. There is also a `wrangler.jsonc` (Cloudflare Workers assets). Ask the user which one serves production if it matters.

## Pre-release checklist
1. Both repos are on the same feature branch and clean. `npm run typecheck && npm test && npm run build` passes, and `cd website && npm run build` passes.
2. The **docs-sync-auditor** agent reports no ❌ items, and the **sysmara-reviewer** agent says "ready".
3. `core/CHANGELOG.md` has a section for the version CI **will** produce (current patch + 1, or the next minor or major if you'll use `workflow_dispatch`).
4. Run the `version-sync` skill and update the website to the **upcoming** version, so the site and npm agree once both are deployed.
5. `npm pack --dry-run` in `core/` publishes only `dist/` and the docs, with no `.env`, no benchmarks results bloat and no tests.

## Ship (user confirmation required at each push to main)
1. Open the PRs: core first, then website. `gh pr create` in each repo, with bodies that summarise the user-visible changes.
2. After approval, merge core first and watch the release with `gh run watch -R mihailShumilov/sysmara`. Confirm with `npm view @sysmara/core version`.
3. If the published version differs from what the website says, fix the website branch (`version-sync`) and only then merge the website.
4. Pull both `main` branches locally: `git -C core pull` and `git -C website pull`. Note that CI pushed a bump commit to core main.

## Rules
- Pushing to `main` or merging publishes to npm, which can't be undone. **Always confirm with the user first.**
- Commit messages and PR bodies carry **no AI or assistant attribution of any kind**.
- Never force-push `main`.
