# 0016. Transcribed fixtures and capability-aware conformance testing

- **Status**: Accepted
- **Date**: 2026-12-19
- **Deciders**: project maintainers (HITL grilling, 2026-12-19)
- **Source**: GitHub issue #28; `docs/spec/host-expansion.md`

## Context

The six expanded Hosts are heterogeneous, and no fixture accounts or tokens exist for
them initially. The v1 testing specification assumes recorded fixtures and requires the
same scenarios for every Host, while capabilities differ sharply: Bitbucket has no
issues, labels, or milestones API, CNB lacks some identifying IDs, and Gitee has
alphanumeric issue numbers. The test strategy must let all eight adapters be implemented
and merged hermetically, before live credentials exist, without weakening existing
integrity, secret-scanning, or one-Provider-surface guarantees.

## Decision

### Fixture corpus and optional provenance

- Each of the eight Host IDs gets fixtures under `packages/core/test/fixtures/<host>/`
  (existing `github`, `gitlab`, plus `gitea`, `forgejo`, `bitbucket`, `gitee`, `gitcode`,
  `cnb`), keeping the existing `manifest.json` and exchange-file format.
- Fixture schema stays `version: 1`; provenance is additive and optional:
  `provenance: { kind: "recorded" | "transcribed", references: string[] }`. Existing
  fixtures without `provenance` are interpreted as `recorded`; new-host fixtures must
  declare it; `transcribed` requires at least one reference; `recorded` may also carry
  references. Optional `source.product` and `source.productVersion` carry baseline
  labels, omitted rather than guessed when unverified.
- `scenarios.ts` declares per-host applicability; a scenario is required for a Host only
  when its capability descriptors make it applicable, while universal scenario IDs keep
  the same semantic names across Hosts where the operation exists.
- The loader accepts all eight Host IDs; `fixtures:lint`, fixture-integrity tests, and
  manifest checks enumerate all eight and enforce scenario applicability per Host.
  Existing GitHub and GitLab fixture files remain byte-for-byte unchanged. The old 2 MB
  corpus ceiling becomes a documented soft target of 8 MB for the eight-host corpus, not
  a hard CI failure.

### Transcribed-first corpus

- The initial corpus for the six new Hosts is transcribed from official API
  documentation plus the live observations in the five parity briefs. Transcriptions
  preserve wire shape exactly: HTTP status, headers, query, JSON string bodies, and
  observed quirks.
- Transcribed fixtures are explicitly labelled `provenance.kind = "transcribed"` and
  cite documentation/observation references. No fixture is falsely labelled `recorded`,
  and no fixture contains fake real tokens or real accounts; canonical pseudo-identities
  and `.example.invalid` hosts are used throughout.
- When credentials and fixture accounts are provisioned later, the recorder may
  re-record a scenario and replace a transcribed fixture; the new file is labelled
  `recorded` while Git history preserves the transcription and references. Existing
  GitHub/GitLab fixtures remain recorded and untouched.

### Integrity, redaction, and credential-blind replay

Every host corpus must pass the same six integrity mechanisms as v1: manifest pinning;
per-body `bodySha256` checksums; secret scan (no tokens, private keys, or real email
addresses); sanitizer idempotency; capability-aware scenario coverage and orphan
detection; and no-network enforcement with `ENOMATCH` for unrecorded requests.

- Extend host-name replacement to all new Hosts, replacing API/web host occurrences in
  fixture text with `*.example.invalid` while preserving paths.
- Sanitization and recording remove credentials from auth headers and JSON keys, query
  strings (`access_token`, `token`, `private_token`), and form-urlencoded bodies;
  Gitee's query/form token placement must never leave a secret in a fixture.
- `RecordedTransport` matching normalizes away credential-bearing auth material
  (headers/query/form) so replays work with the synthetic test token while fixtures
  remain credential-free. Adapter tests still assert the real request shape, including
  token placement, against the transport's recorded calls.
- Add secret-scan patterns for new host token prefixes established from primary
  documentation; retain generic authorization/query/form token checks even when no
  prefix is known. New fixtures use canonical pseudo-identities (`octo-org`,
  `demo-project`, `octo-user`, `octo-user@example.invalid`) and preserve sanitizer
  idempotency byte-for-byte.

### Capability-aware contract suite

- Generalize the provider test harness (`packages/core/test/support/harness.ts`) to
  construct any `HostId` through registry/profile/capability plumbing rather than binary
  GitHub/GitLab branches. `CONTRACT_HOSTS` covers all eight Hosts; keep the existing
  provider-surface signature test (same Provider sub-providers/methods, correct `host`
  and `remote`).
- Split contract assertions into:
  - **Universal invariants**: repository get, PR list/get, cursor opacity, error
    normalization, raw escape hatch, no-network/`ENOMATCH`, and shared Provider shape.
  - **Capability-aware conformance**, driven by `capabilitiesFor(host)` and the #26/#27
    matrix: `supported` → positive fixture-driven test; `partial` + `degrade` → success
    plus documented degradation/drop-warning assertion; `partial` + `error` or
    `unsupported` → preflight capability error with **zero transport requests**;
    raw-only rows (e.g. `mergeQueue`) → raw escape-hatch behavior; repo-level feature
    flags → feature-detect tests using repository GET fixtures.
- Bitbucket is not required to run issue/label/milestone scenarios; its unsupported
  rows get zero-request preflight tests while its PR/comment scenarios participate.
  Gitee alphanumeric issue numbers are tested explicitly under the `number | string`
  widening from #26. Existing GitHub/GitLab contract expectations remain unchanged and
  keep passing.
- Mapping unit tests live under `packages/core/test/unit/mapping/<host>/` and use inline
  host DTOs, never fixtures. Adapter tests live under
  `packages/core/test/adapters/<host>/` and replay fixtures. Surface tests extend to new
  Host IDs where config/host selection is exposed.
- Gitea and Forgejo have separate fixture directories and contract runs even though they
  share one adapter implementation; every documented divergence gets fixture/test
  coverage (merge request keys, label removal, lock body key, issue PATCH field,
  reviewer follow-up, feature flags, error/quota shape). Self-hosted deployments are
  covered by `apiBaseUrl` normalization/subpath unit tests, not new Host IDs.

### Per-host coverage and definition of done

For each new Host adapter, definition of done includes:

1. Host ID registered across config, defaults, token env, registry, adapter/profile,
   capability descriptors, docs, and surface layers.
2. Every capability row matches #26/#27 behavior and has a test: supported/partial-
   degrade rows have a fixture-driven adapter test; partial-error/unsupported rows have
   a preflight test asserting the normalized error and zero transport calls; W3/W4
   optional-field drop-warn/unrepresentable rules and documented multi-call write
   sequences are asserted; raw-only behavior is asserted where specified; capability
   descriptors themselves are asserted against the #26 matrix.
3. Unit mapping tests cover canonical fields, nulls/missing fields, enum fallbacks,
   `raw`, and host quirks for all five canonical resources. Adapter tests cover request
   method/path/query/body encoding, headers, canonical output, and error translation per
   supported operation.
4. Fixtures cover every supported/partial capability scenario applicable to the Host;
   auth/header wiring and Gitee query/form token placement (asserted on requests, never
   stored as secrets); pagination modes and last-page/opaque-cursor behavior including
   unpaginated endpoints and local slicing; host error envelopes, status overrides,
   non-JSON fallbacks, rate-limit/retry signals, and 200-hidden-failure cases; feature
   flags; multi-call write flows and follow-up GETs; and Gitea/Forgejo quirks.
5. Destructive operations are exercised only with recorded exchanges and
   `allowDestructive` enabled; they never run in default live smoke. All fixtures pass
   manifest/checksum/secret-scan/idempotency/coverage/no-network checks, and existing
   GitHub/GitLab fixtures and tests are unchanged.
6. `npm run check` (including `fixtures:lint`, coverage thresholds, typecheck, and
   surface tests) is green; new mapping/adapter code is included in existing `c8`
   coverage thresholds.
7. Live smoke exists for the Host and skips cleanly when token/target are absent;
   provisioning a live account is a follow-up, not a merge blocker.

### Read-only live smoke and skip semantics

- `npm run test:live` requires `GRB_LIVE=1`; otherwise all live tests skip without
  network access. A Host runs only when its token and target are both configured;
  missing either produces an explicit skip message with no failed assertion or network
  call.
- Primary token variables: `GRB_GITHUB_TOKEN`, `GRB_GITLAB_TOKEN`,
  `GRB_GITEA_TOKEN`, `GRB_FORGEJO_TOKEN`, `GRB_BITBUCKET_TOKEN`, `GRB_GITEE_TOKEN`,
  `GRB_GITCODE_TOKEN`, `GRB_CNB_TOKEN`. Fallbacks stay consistent with #25:
  `GITHUB_TOKEN`/`GH_TOKEN`, `GITLAB_TOKEN`/`GL_TOKEN`, `GITEA_TOKEN`,
  `FORGEJO_TOKEN`, `BITBUCKET_TOKEN`, `GITEE_TOKEN`, `GITCODE_TOKEN`, `CNB_TOKEN`.
- New Hosts take a canonical repository target from `GRB_<HOST>_TARGET` (e.g.
  owner/repo, workspace/repo, or host path) and optional `GRB_<HOST>_API_BASE_URL` for
  self-hosted/enterprise bases. Existing GitHub/GitLab behavior remains compatible and
  may also use `GRB_<HOST>_TARGET`. `GRB_LIVE_HOSTS` optionally filters to a
  comma-separated Host list.
- Scheduled live smoke is read-only: repository/PR/issue/comment/label gets and lists
  for capabilities the Host supports; no create, update, delete, comment posting, or
  merge. It asserts structural/canonical invariants, not volatile values, and prints no
  response bodies or secrets. Write smoke is manual behind a write flag (e.g.
  `GRB_LIVE_WRITES=1`), never scheduled and never required for PR CI. Add tests proving
  skip semantics with env absent (no network attempts, no failures, explicit skip
  reporting). Token/account provisioning is a follow-up checklist, not a blocker.

### Recorder and live drift verification

- Extend `scripts/record-fixtures.ts`, `scripts/verify-fixtures-live.ts`, and relevant
  workflows to understand all eight Hosts using #25/#27 profiles/auth logic rather than
  GitHub/GitLab conditionals.
- The recorder captures only expected statuses, sanitizes headers/query/form credentials,
  writes `recorded` provenance, and updates the manifest. Re-recording a transcribed
  fixture replaces its provenance with `recorded`; references may be retained. Recording
  remains manual `workflow_dispatch`, never commits, and uploads changed fixtures as
  artifacts for human review.
- `fixtures:verify-live` supports new Hosts, skips those without token/target, replays
  only read-only GET exchanges, compares key paths only, and never edits fixtures. Drift
  in a transcribed fixture prompts manual review/re-recording. The scheduled workflow
  opens one tracker issue per drifted scenario only for Hosts that actually ran with
  credentials; absent credentials skip cleanly.

### Hermetic CI and deferred Docker live jobs

- Default CI stays fully hermetic, tokenless, and networkless. Existing Node 22/24
  matrix and jobs remain; test globs automatically pick up new unit/adapter/contract
  directories. `fixtures:lint` and integrity tests cover all eight Hosts and
  capability-applicable scenario coverage.
- No Docker/service-container jobs are added to PR CI or the scheduled workflow for this
  expansion. Self-hosted Gitea/Forgejo/GitLab Docker-based live smoke is explicitly
  deferred to a separate follow-up; until then, self-hosted base-URL/subpath behavior is
  verified by unit tests and fixtures pin documented baselines. Live smoke workflows
  gain new Host choices/secrets/targets, but Hosts without secrets skip cleanly;
  recording remains manual and artifact-only.

## Alternatives considered

- Block the expansion on recorded fixtures and provisioned credentials — rejected:
  impossible for all six Hosts now and would stall adapter implementation.
- Label transcribed fixtures as recorded — rejected: misrepresents provenance and
  defeats drift review. Provenance tagging is mandatory.
- Fork the contract suite per Host or require every scenario on every Host — rejected:
  loses the one-Provider surface guarantee and fails on legitimate host capability gaps.
  Capability-aware applicability preserves both.
- Add Docker service containers to required CI for self-hosted smoke — rejected:
  network/image flakiness with no baseline version guarantee; deferred.
- Store real tokens in fixtures or leave credentials in recorded exchanges — rejected:
  security risk; sanitization and credential-blind replay are mandatory.
- Add a Host ID per self-hosted product — rejected: self-hosted deployments are addressed
  by `apiBaseUrl` and covered by normalization/subpath unit tests.

## Consequences

- Adapters can be implemented, tested, and merged hermetically before tokens or fixture
  accounts exist.
- Only live verification catches later provider drift for transcribed fixtures; drift
  surfaces as manual review or a tracker issue, not silent fixture edits.
- Fixture corpus, provenance metadata, and capability matrix metadata must stay aligned;
  schema remains version 1 with additive provenance fields.
- CI stays fast and secret-free; Docker coverage for self-hosted Hosts requires a
  follow-up job.

## Notes

Accepted from GitHub issue #28 (confirmed by the user, "confirm all"). Ticket #29 must
include the v2 testing chapter, test slices, and per-host definition-of-done above and
materialize this ADR alongside ADRs 0013–0015. Follow-ups (not blockers): provision
fixture accounts/tokens for the six new Hosts and re-record/verify transcribed fixtures;
add deferred self-hosted Docker live smoke; establish provider token-prefix scan patterns
as they are verified. An editorial cross-reference in `docs/spec/v1.md` or the testing
spec is preferred over silently rewriting v1.
