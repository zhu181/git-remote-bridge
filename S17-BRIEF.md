# S17 — release 0.1.0 (GitHub only)

**Branch**: `main` (no code changes; the slice is config, changelog and a tag)
**Spec**: chapter 10 §8.3–§9.4 (Changesets, release checklist, `release.yml`).
**Why now**: no git tag has ever existed, so the release path has never been exercised. Cut it on
the smallest possible diff — zero code — before the next program, so a broken pipeline cannot
contaminate the compat slice.

## What was wrong

1. **`.changeset/config.json` was invalid for the installed Changesets (2.31.1).**
   `"snapshot": { "prereleaseTemplate": null }` makes every `changeset` command die with
   `ValidationError: The 'snapshot.prereleaseTemplate' option is set as null when the only valid
   values are undefined, or a template string.` `npm run release:plan` exited 1, so the release
   workflow could never have passed its "Release plan" step. Fixed by dropping the key
   (`"snapshot": { "useCalculatedVersion": false }`).
2. **The `0.1.0` changelog entry described the skeleton**, not what ships ("the npm workspace, the
   TypeScript solution, the ESLint/Prettier toolchain, and the CI pipeline"). It is now the release
   note for the actual v1 surface.
3. **npm publishing is deferred.** `@git-remote-bridge/*` has never been published (`npm view`
   → 404), so the tag is `v0.1.0`, which deliberately does **not** match `release.yml`'s
   `@git-remote-bridge/*@*` trigger — a publish cannot fire by accident.

## Scope

- `.changeset/config.json`: drop `snapshot.prereleaseTemplate`.
- `CHANGELOG.md`: rewrite the `0.1.0` entry to describe the v1 packages.
- `docs/release-notes/v0.1.0.md`: the GitHub release body (`gh release create --notes-file`).
- Annotated tag `v0.1.0` on the release commit.
- Local proof of the workflow's steps (`npm run release:plan`, `npm run release:verify`,
  `npm run check`) — the workflow itself cannot be dispatched until `main` is on `origin`, because
  `workflow_dispatch --ref main` runs the _remote_ branch.

## Out of scope

- Any npm publish, any changeset file, any version bump (packages stay `0.1.0`).
- Per-package `CHANGELOG.md` files — those are written by `changeset version`, which never ran.
- Pushing. The tag and the release are the maintainer's to push.

## Definition of done

- `npm run release:plan` exits 0 ("NO packages to be bumped"), `npm run release:verify` exits 0,
  `npm run check` exits 0.
- `git tag -n v0.1.0` shows the annotated tag on the release commit.
- `docs/release-notes/v0.1.0.md` is a complete, honest release body.
- Report: the config diff, the changelog diff, the three command outputs, and the exact two
  commands the maintainer runs to publish the tag and the GitHub release.
