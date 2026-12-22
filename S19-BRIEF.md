# S19 — release 0.2.0 (eight-host expansion, GitHub release only)

**Branch**: `main` (version bump, changelog, notes, README matrix, one tag — no feature code)
**Spec**: chapter 10 §8.3–§9.4 (Changesets, release checklist, `release.yml`); host expansion §7.6
(per-host DoD item 9), §9.2–§9.3 (unverified list).
**Why now**: the release path is the only mechanism in the repository that has never run, and the
artifacts it produces are the ones every claim about the product rests on. Today there is no tag on
`origin` and no GitHub release; the local tag is misplaced; the release notes assert a dry run that
never happened; and the version that exists (`0.1.0`) predates the eight-host expansion by 12
commits, with no changeset covering it. S17 built the release machinery and stopped at the boundary
of pushing. This slice crosses that boundary and makes the release honest.

## What is wrong today (verified 2026-12-22)

1. `git ls-remote --tags origin` is empty and `gh release list` is empty. Nothing has been released.
2. The local `v0.1.0` tag peels to `30f47ef` ("Merge S16"), but its release commit is
   `7c5afb2` ("S17: release 0.1.0 — fix changesets config, honest changelog, release notes"), a
   child of it. The tag therefore does not contain the changelog, the fixed `.changeset/config.json`
   or the release notes. S17's own DoD ("annotated tag on the release commit") is unmet by the tag
   that exists, so #17 cannot be closed by pushing it.
3. `docs/release-notes/v0.1.0.md:22-23` says the publish path "has only been exercised as a dry
   run". No `release.yml` run exists at all — not a dry run, not a publish (`gh run list` has only
   CI and Live smoke).
4. `v0.1.0` predates the eight-host expansion by 12 commits (`git rev-list --count 30f47ef..main`).
   No changeset covers the six new adapters or the breaking `Issue.number: number | string`
   widening, so the pending `.changeset/compat-breadth.md` alone would ship both as `0.1.1` with a
   changelog that never mentions them.
5. `changeset version` has never run: there are no `packages/*/CHANGELOG.md` files and `0.1.0`'s
   versions were hand-set.
6. `release.yml` publishes on `push: tags: '@git-remote-bridge/*@*'`, but `changeset publish` is what
   creates those per-package tags — so the publish job can only fire if someone hand-creates a tag.
   A product tag like `v0.2.0` matches nothing and runs no workflow.

## Decisions

| decision              | choice                                                                                | why                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| version               | `0.2.0`, minor ×4                                                                     | two breaking-ish changes ride along (six new adapters as default surface, `Issue.number` widening); in `0.x` minor is the breaking slot |
| tag                   | single annotated `v0.2.0` on the release commit                                       | matches the `v0.1.0` convention; per-package tags exist only to trigger a publish that is deferred                                      |
| `v0.1.0`              | leave the tag, never push it, mark its notes never-published, close #17 as superseded | pushing a tag that predates its own release commit would publish the wrong tree; 0.2.0 supersedes it                                    |
| publish action        | agent pushes the release commit + tag, creates a **draft** GitHub release             | the release body is the artifact readers trust without checking the repo; the last judgment call stays with the maintainer              |
| live verification     | deferred, stated explicitly in changelog + notes                                      | no host tokens exist; a smoke run that executes 0 tests is worse than an absent one                                                     |
| `release.yml` trigger | file its own issue, do not edit here                                                  | the workflow has never run; changing it in the release commit means shipping an unexecuted mechanism                                    |

## 1. Changeset

Add `.changeset/host-expansion.md`, `minor` for all four packages (the exact `0.x` pins force them to
move together; `npm run release:verify` enforces it). Text must name: the six new hosts
(gitea, forgejo, bitbucket, gitee, gitcode, cnb) and their capability matrices; the canonical model
widening `Issue.number: number | string`; the `gh` compat breadth from S18; and the fact that the new
hosts' fixtures are **transcribed**, not recorded — no host has been exercised against a live API.

## 2. Version

`npm run release:version` (`changeset version`). Expected: the four packages go to `0.2.0`, internal
exact pins move, `packages/{core,sdk,cli,server}/CHANGELOG.md` are created from the two changesets,
`.changeset/*.md` are consumed. Keep the generated per-package changelogs — they are what a consumer
of each package reads.

## 3. Root `CHANGELOG.md`

Hand-written `0.2.0` section above `0.1.0` (the root package is private, so Changesets does not touch
it). Must contain:

- the eight-host expansion and what each adapter covers;
- the breaking `Issue.number` widening, called out as breaking;
- the S18 `gh` compat breadth;
- a **Verification status** subsection: six adapters are fixture-transcribed against documented wire
  shapes; `github`/`gitlab` fixtures carry no `provenance` key and default to `recorded`; no host has
  been exercised against a live API; `docs/spec/host-expansion.md` §9.2 lists the unverified
  behaviors and is the tracking list.

## 4. `docs/release-notes/v0.2.0.md`

The GitHub release body, same shape as `v0.1.0.md` but honest: what ships, the breaking change with a
one-line migration note (`issue.number` is now `number | string`), the verification-status paragraph,
and "not in this release" (npm publish deferred; cross-host mirroring, git transport, webhooks,
`glab` facade).

## 5. `docs/release-notes/v0.1.0.md`

- Header line: never published; superseded by v0.2.0.
- Correct lines 22-23: `release.yml` has never run — neither a dry run nor a publish.

## 6. README compatibility matrix

`npm run release:verify --write` regenerates the `<!-- compatibility-matrix:begin/end -->` block from
the new versions. Commit the result.

## 7. Verify

`npm run check` exits 0 (lint, format, typecheck, build, test, coverage, fixtures:lint); test count
must not fall below 1731. `npm run release:plan` exits 0 and reports `0.2.0` for all four packages.
`npm run release:verify` exits 0.

## 8. Commit, tag, push

One commit on `main`: `chore(release): v0.2.0 — eight-host expansion`. Then

```sh
git tag -a v0.2.0 -m "git-remote-bridge v0.2.0 - eight-host Provider expansion (npm not published)"
git push origin main
git push origin v0.2.0
gh release create v0.2.0 --draft --title "v0.2.0 — eight-host Provider expansion" \
  --notes-file docs/release-notes/v0.2.0.md
```

Pushing `v0.2.0` runs no workflow — that is expected and correct (see decision table).

## 9. Tracker

- Close #17 as superseded (comment linking this brief and the v0.2.0 release), not as done.
- File one issue: `release.yml` publish trigger is unreachable — retarget to `v*` or keep
  per-package tags and gate `publish` on npm readiness; note that npm trusted publishing (OIDC) is
  not configured and `.npmrc` has no token.

## Out of scope

- Any npm publish, per-package tags, any `release.yml` edit.
- Live verification: provisioning tokens/targets, widening `live-smoke` beyond `repos.get`,
  re-recording fixtures, resolving §9.2/§9.3.
- The `glab` facade (chapter 11 §8, phase A2).
- The two stale spec claims (`host-expansion.md:1031` GitLab degrade drift; §9.1's "02 §2.9 is
  stale" item) — file them, do not fix them in the release commit.

## Definition of done

1. `npm run release:plan` exits 0 and reports `0.2.0` for core, sdk, cli, server.
2. `npm run release:verify` exits 0; the README matrix shows `0.2.0`.
3. `npm run check` exits 0; test count ≥ 1731.
4. `git tag -n v0.2.0` shows the annotation, and the tag is on the release commit.
5. `origin/main` and `origin`'s `v0.2.0` both point at that commit; `gh release view v0.2.0` shows a
   **draft** with the notes file body.
6. #17 closed as superseded; publish-trigger issue filed.
7. Report: the changeset text, the version diff, the changelog/notes text, the three command outputs,
   the tag/commit hashes, and the draft release URL.
