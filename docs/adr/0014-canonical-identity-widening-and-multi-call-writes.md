# 0014. Canonical identity, widening, no-fabrication mapping, and multi-call writes

- **Status**: Accepted
- **Date**: 2026-12-19
- **Deciders**: project maintainers (HITL grilling, 2026-12-19)
- **Source**: GitHub issue #26; `docs/spec/host-expansion.md`

## Context

The six expanded Hosts do not share one resource-ID, UID, state, or write model.
Bitbucket uses UUIDs and has no issues, labels, or milestones; CNB has no independent
numeric issue/PR ID and can report a logical merge failure inside HTTP 200; Gitee
allows alphanumeric issue numbers; Gitea and Forgejo omit milestone numbers and split
some writes across endpoints. The canonical model and capability matrix must describe
these differences without fabricating values, silently substituting semantics, or
expanding the capability vocabulary per host.

## Decision

### Classification policy and resolution order

Classification follows spec 04 §5.3/§6 (not the existing GitLab descriptor drift):

- `S` (supported): canonical operation works with principal semantics; isolated
  missing read-only fields are noted as `unrepresentableFields` without downgrading.
- `P·d` (partial, `whenUnsupported: 'degrade'`): weaker/emulated form or absent
  capability-level concept; call succeeds with documented loss and a warning.
- `P·e` (partial, `whenUnsupported: 'error'`): operation exists for part of the
  canonical surface but cannot safely honor the missing part; unsupported cases throw
  before HTTP. `U` (unsupported, `whenUnsupported: 'error'`): no meaningful canonical
  path; always throws before HTTP.
- `feature-detect` is used only for repository-scoped `RepositoryFeatureId` flags,
  never as a capability descriptor behavior.
- Missing optional write inputs follow W4 (drop + warn) and do not by themselves
  downgrade a row when all capability-level operations are present (GitHub
  `pullRequests.merge` ignoring `deleteSourceBranch` precedent). Capability rows with
  their own concepts (`labels.default`, `comments.replies`, `issues.closeReason`,
  `issues.dueDate`, `pullRequests.draft`, etc.) are classified explicitly.
- Runtime resolution order: repository feature check (if repo-scoped) → static
  capability descriptor → input validation → host call. No silent skipping.

### Identity, IDs, UIDs, actors, and milestones

- `id: string` may hold decimal IDs, opaque IDs, or UUIDs. Bitbucket repo/actor IDs are
  UUIDs; Gitee/GitCode/CNB IDs stay host-native strings. Where a host exposes no
  independent resource ID (CNB issue/PR; missing Gitee/GitCode PR ID cases), use the
  host-native number rendered as a string; identity remains `(host, uid)`.
- Actor IDs omitted from payloads (CNB `UserInfo`) are resolved through the host user
  lookup endpoint and cached per Provider. If truly unresolvable, that host's mapping
  documents `id = login` as a last-resort fallback. No per-item actor enrichment in
  list responses; lookups happen only where the payload omits the ID and the object is
  returned.
- Milestones use host `number` where present. Gitea/Forgejo have no milestone `number`:
  use host milestone `id` as the UID component (`<repo>#milestones/<id>`) and
  `MilestoneRef.id = id`. No invented number; `MilestoneSelector.number` is unsupported
  on those hosts (select by `id`/`title`).
- UIDs: existing GitHub (`#`) and GitLab (`!`) forms remain. New PR UIDs use host-native
  notation: Gitee and GitCode `!`; Gitea, Forgejo, Bitbucket, and CNB `#` (GitCode
  verified in fixtures). Issues always use `#`. Comments/labels keep existing
  templates; label UIDs are name-based for hosts whose labels are addressed by name.
- `PullRequest.number` stays numeric on every new host. CNB/Gitee numeric-string PR
  numbers are parsed to integers (fixture gate); non-numeric PR numbers would error.

### Gitee alphanumeric issue numbers (Option A)

- `Issue.number` and `Comment.parent.number` widen to `number | string`; issue and
  comment selectors accept `number | string`. PR numbers remain numeric. Numeric hosts
  reject non-numeric string inputs client-side before HTTP.
- This is a breaking canonical-model change. The host-expansion specification is
  published as **v2** (`docs/spec/host-expansion.md`); the config schema remains
  `version: 1` because config changes are additive, and v1 stays the github/gitlab-only
  spec. v1 documents are not silently reinterpreted.

### Normalization and no semantic substitution

- Canonical names/slugs come from host path/owner/name, not display names; URLs come
  from web URLs, not API/clone URLs; timestamps normalize to UTC with the original
  preserved in `raw`; known state aliases normalize (`opened`/`progressing` → `open`,
  `rejected` → `closed`, `active` → `open`, Bitbucket `DECLINED`/`SUPERSEDED` →
  `closed`, Gitee/GitCode `merged` stays `merged`). Unknown states are preserved in
  `raw` and never coerced.
- Never substitute semantics: do not map `updated_at` → `pushedAt`, host PR "assignees"
  that mean reviewers → canonical assignees, reviewers → assignees, or legacy Bitbucket
  `has_issues`/`has_wiki` → availability.
- Companion GETs may complete a single-object read/write result (e.g. CNB `/git/head`
  for default branch, Gitee branch-protection GET), but there is no per-item N+1
  enrichment in list responses. Missing nullable fields become `null`; missing required
  scalars use the documented neutral value and appear as unrepresentable where the host
  truly cannot supply them.

### Visibility fallbacks

- `internal` degrades to `private` only where the host allows private repos and has no
  internal write path: Gitea/Forgejo writes and GitCode. Gitee create supports internal
  (`public=2`) while update is private-only; CNB has no internal concept, so
  `repos.internalVisibility` is unsupported/error.
- CNB `Secret` repos map to canonical `private` with a loss note and `raw` preservation;
  `Secret` is not treated as `internal`.

### Multi-call writes and non-atomic exceptions

- Extend W14's explicit multi-call exception list where the host splits canonical
  fields across endpoints: Forgejo PR create → reviewer request; Gitea/Forgejo/Gitee/
  GitCode label, assignee, and reviewer follow-ups; Gitee issue create owner path; CNB
  issue/PR create and update splits.
- These are best-effort **non-atomic** sequences: each exception is documented, the
  canonical result is re-fetched per W12, and a failure in a later call propagates as a
  host error with earlier writes remaining committed. Never report partial success as
  success.

### Capability vocabulary

No new `CapabilityId`s are added. Every host feature is either one of the existing 55
capabilities or host-only `raw` data. Review/diff threads, merge queues (raw/async
status only), repository transfer/fork, approvals, release/actions data, and similar
host-only surfaces do not become canonical capabilities.

## Alternatives considered

- Keep `Issue.number` numeric and emulate Gitee alphanumeric numbers via mapping tables
  or adapter-side keys (Option B) — rejected: canonical identity would not be the
  host's identity, selectors/UIDs would drift, and round-tripping would be lossy.
- Fabricate numeric IDs or milestone numbers where the host exposes none — rejected:
  violates no-fabrication and makes `(host, uid)` unstable across calls.
- Enrich list responses with per-item actor lookups — rejected: N+1 transport cost and
  non-deterministic pagination; lookups stay only for single-object payloads.
- Substitute semantically adjacent host fields (`updated_at` → `pushedAt`, reviewers →
  assignees, `has_issues` → availability) — rejected: silently changes canonical
  meaning; missing values stay `null`/neutral with `raw` preserved.
- Add host-specific `CapabilityId`s for review threads, merge queues, transfer, or
  actions — rejected: inflates the canonical vocabulary and forces unsupported rows on
  other adapters. Bump config version with the canonical model — rejected: config
  changes are additive, so config stays `version: 1`.

## Consequences

- The host-expansion specification is v2 because of the `Issue.number` /
  `Comment.parent.number` union; v1 remains valid for GitHub/GitLab and is not silently
  rewritten. Config remains `version: 1`.
- Selectors, UID construction, serializers, and surface types touching issue numbers
  must handle `number | string`; numeric hosts validate before HTTP.
- The 6 × 55 capability matrix and per-host mapping/unrepresentable/raw tables become
  normative and fixture-gated; descriptor drift (including GitLab's) is reconciled in #29.
- Multi-call writes expose non-atomic failure modes: callers may see a host error after
  an earlier partial write succeeded, and canonical output is re-fetched, not synthesized.
- Gitee/GitCode/CNB parser assumptions (numeric PR numbers, state spellings, ID shapes)
  are explicit fixture gates before decoders freeze.

## Notes

Accepted from GitHub issue #26 (HITL grilling, 2026-12-19), per its §7 ADR 0014
recommendation. The current capability union has 55 IDs (verified in
`packages/core/src/provider/capabilities.ts`), not the "40" sometimes stated in research
briefs; `Issue.dueOn` and `Issue.isInternal` already exist in
`packages/core/src/model/issue.ts`. Config/auth/host-ID decisions live in ADR 0013
(#25); transport/pagination in ADR 0015 (#27); fixture/testing gates in ADR 0016 (#28).
#29 carries the v2 versioning note, syncs stale v1 spec sections, and materializes this ADR.
