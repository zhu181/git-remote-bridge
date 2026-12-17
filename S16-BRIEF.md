# S16 — compat REST residue: label update + README fetch (chapter 11 §4)

**Branch**: `s16-compat-rest-residue` (base: current `main` after S15 merge)
**Spec**: `docs/spec/v1.md` chapter 11 — the two §4 REST rows not covered by S15: `PATCH /repos/{owner}/{repo}/labels/{name}` and `GET /repos/{owner}/{repo}/readme`.
**Context from S15 (out-of-scope note)**: these two rows were deferred as "follow-up slice unless trivially small"; S15 confirmed they were not. This is that slice.

## Goal

Close the chapter 11 §4 REST table: after S16 every row in §4 is implemented on the facade, so `gh`'s phase-A command set has no remaining REST residue.

## Scope

1. **`PATCH /repos/{owner}/{repo}/labels/{name}`** (facade, packages/server): map to the existing canonical `labels.update` operation (`v1.md` line 6465: `provider.labels.update(repo, name, { name, color, description })`; at least one field required). No canonical-model change — the operation already exists and the capability matrix already lists it supported on both hosts. GitHub request fields: `new_name`, `color`, `description`; respond with the GitHub label DTO shape (see the `POST /labels` row's DTO, plus the S15 live-test normalization rules). Unknown label → the GitHub-shaped 404 of chapter 11 §6; invalid color → `ValidationError` mapping per chapter 09.
2. **Canonical `repos.readme` capability** (packages/core):
   - Add `repos.readme` to the `CapabilityId` union (chapter 04 §5) with support `supported` on GitHub, `unsupported` / `whenUnsupported: 'error'` on GitLab (matrix rows + `v1.md` §6.1 style), matching the `pullRequests.mergeRebase` precedent.
   - Provider method returns a small canonical shape (decide the minimal fields the facade needs: base64 `content`, encoding, `htmlUrl`, `name`, `path`, `sha` — keep it to what the facade consumes, nothing speculative).
   - GitHub adapter: `GET /repos/{owner}/{repo}/readme`. GitLab adapter: raise `CapabilityUnsupportedError { capability: 'repos.readme', reason: 'unsupported' }` without any HTTP call.
3. **`GET /repos/{owner}/{repo}/readme`** (facade): map to `repos.readme`; render the GitHub DTO (`content` base64, `encoding: "base64"`, `html_url`, `name`, `path`, `sha`). On a host where the capability is unsupported the facade's error path is the GitHub-shaped error of chapter 11 §6 (the facade is GitHub-flavoured only; the row simply cannot 200 from a GitLab-backed Remote).
4. **Doc**: none beyond the spec — the `/v1`-fallback decision is already recorded in chapter 11 §3 (2026-12-14 edit); do not duplicate it here.

## Out of scope

- Any compat GraphQL change; any change to C6/C7 behavior.
- GitLab `/api/v4` facade (phase A2).
- CLI/HTTP `/v1` exposure of `repos.readme` beyond the capability matrix rows (no `grb repo readme` command in v1).
- Hosts-file or TLS work (S15 territory).

## Definition of done

- Every chapter 11 §4 row is implemented and covered by hermetic tests (fixture-replay per chapter 11 §7): happy path, unknown label 404, invalid color validation error, unsupported-capability error path, `repos.readme` on a GitLab-backed Remote.
- Capability matrix tests assert `repos.readme`: GitHub supported, GitLab unsupported/error; GitLab adapter makes no HTTP call for it.
- `npm run check` exit 0 from the worktree root.
- No `as any`; prettier clean; no CA or credential material in the repo (`fixtures:lint` green).
- Commit: `S16: compat REST residue — labels.update row, canonical repos.readme, GET readme`.
- Do not push.
- Report: files changed, test count, check exit code, the minimal `repos.readme` field set chosen with rationale, and any chapter 11 statement you could not satisfy.
