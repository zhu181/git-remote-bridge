# 0015. Profile-driven transport, pagination, and adapter families

- **Status**: Accepted
- **Date**: 2026-12-19
- **Deciders**: project maintainers (HITL grilling, 2026-12-19)
- **Source**: GitHub issue #27; `docs/spec/host-expansion.md`

## Context

The v1 transport and error code hardcodes GitHub/GitLab branches. Six new Hosts bring
heterogeneous auth placements (headers, query, form fields), form-encoded write
bodies, pagination styles (page/limit, Link headers, opaque next URIs, bare arrays,
unpaginated endpoints), partial or absent rate-limit headers, status-specific error
envelopes, Gitea/Forgejo product divergence, Bitbucket asynchronous merges, and CNB
logical merge failures carried in HTTP 200 responses. Adapter organization must make
these behaviors fixture-testable without leaking host switches through core transport
and error dispatch.

## Decision

### Pure-data Host profiles, auth, and request encoding

- `HostProfile` remains pure data and describes all eight Hosts: deployment/API base,
  API path template, optional version header, Accept/User-Agent, auth placement,
  rate-limit header interpretation, request-id headers, and optional idempotency header.
  Hardcoded host branches in auth/error dispatch are replaced by profile data.
- Unsupported `(host, kind)` pairs throw `AuthError` before any request. `Credential`
  stays a single token and `TOKEN_KINDS` is unchanged; OAuth flows, Basic auth, and OTP
  headers remain out of scope.
- Gitee auth placement: query parameter `access_token` on GET/DELETE; form field on
  form-encoded writes; query fallback on JSON-bodied writes (e.g. label-assignment
  arrays). Never send an `Authorization` header for Gitee. CNB uses its profile Accept
  header (`application/vnd.cnb.api+json`). All auth/query/form tokens are redacted in
  logs and error messages, including timeout and network errors.
- Extend `HttpRequest` additively with an explicit request encoding (`json` or `form`)
  and form-field representation. Form encoding uses `URLSearchParams`, sets
  `Content-Type: application/x-www-form-urlencoded`, and sends `Content-Length`.
  `AuthTransport` injects the Gitee `access_token` form field only for form-encoded
  requests; JSON writes use the query fallback above. Explicit caller content types are
  preserved; JSON remains the default for existing adapters; adapters select encoding
  per documented endpoint (Gitee writes, documented GitCode form endpoints).

### Base URL, product identity, and version policy

- Implement #25's `apiBaseUrl` normalization and API path templates as profile/registry
  data. The selected `HostId` is the product discriminator: `gitea` and `forgejo` never
  auto-detect or switch into each other.
- Documented Gitea/Forgejo divergences live in a quirks table keyed by `HostId`: merge
  request keys, lock-reason key, label removal, sort/filter differences, reviewer
  follow-up, quota errors, and related product differences.
- Normal requests do not call `/version`; no speculative version checks or gates are
  added. Version-specific behavior requires a concrete verified incompatibility and a
  future change. Tested baselines are documented; `/version` remains only a
  diagnostic/future hook.

### Rate-limit model

- Extend `rateLimitStrategy` with `none`. Gitea, Forgejo, GitCode, and CNB use `none`
  (parse headers only where documented/verified; no hardcoded quotas). Gitee maps
  `X-RateLimit-Limit` → `limit` and `X-RateLimit-Remaining` → `remaining` when present,
  leaves `resetAt` undefined (unverified), and never hardcodes the anonymous
  60-request quota.
- Bitbucket maps `X-RateLimit-Limit` → `limit` and `X-RateLimit-Resource` → `resource`;
  it never treats `Limit` as `remaining`, never infers exhaustion from
  `X-RateLimit-NearLimit`, and leaves absent reset/remaining undefined. Unknown or
  unimplemented header fields remain undefined; `RateLimitState` keeps its canonical
  shape.
- `rateLimit()` is observability state only — no pre-request blocking from cached
  header state. Rate-limit errors/retries are driven by 429, profile-recognized 403
  signals, or explicit exhaustion.

### Retries, idempotency, success codes, and redirects

- Automatic retry is limited to safe/idempotent methods `GET`, `HEAD`, `OPTIONS`, `PUT`,
  `DELETE`. `POST` and `PATCH` (merge, create, comment, label, reviewer, state changes)
  are never automatically retried.
- New Hosts have no documented idempotency-key header: send none, and do not treat a
  locally supplied key as permission to retry POST/PATCH unless a Host profile declares
  an idempotency header.
- For retry-eligible requests, a 429 without a server-provided wait uses bounded
  exponential backoff; `Retry-After` or a computable reset wait takes precedence. Do
  not automatically retry 409, 412, 423, 413, 410, 418, or 555. Map 555 to
  `HostUnavailable` with `retryable: true`.
- Accept any 2xx as success, including 201, 202, and body-less 204; handle empty bodies
  without JSON parsing. Follow at most three same-origin 301/302/307/308 redirects,
  preserving method and auth headers. Cross-origin redirects are rejected as upstream
  failures; never forward credentials across origins. HTTP 303 is not followed for API
  requests.

### Shared pagination helper and cursor contract

- Add a shared pagination/cursor helper in the provider layer, not `HostProfile`
  (spec 05 keeps pagination adapter-owned). Each adapter owns a `PaginationSpec` for its
  Host/endpoints and uses the helper.
- Cursor contract: host-bound `grb_<base64url-json>` with versioned envelope
  `{v:1, host, ...}`. Decoders keep accepting legacy GitHub/GitLab
  `{host, page, perPage}` cursors; foreign/malformed cursors raise `ValidationError`.
- Support three continuation forms: numeric page+limit, Bitbucket opaque `next` URI,
  and local offset slices. `Page.cursor` never contains a raw URL; a Bitbucket `next`
  URI is wrapped in the opaque cursor and validated for same-origin/API-path before use.
- Canonical list default limit remains 30; new adapters clamp to host maximum (100 for
  these Hosts) and send an explicit page-size parameter.

### Pagination modes and unpaginated slicing

- Gitea/Forgejo: `page` + `limit`; detect next via `Link` first, total-count/header
  fallback where reliable, then full-page heuristic. Bitbucket: advance only through the
  response `next`; absence means last page.
- Gitee, GitCode, CNB: page parameters with `Link` when available, otherwise full-page
  heuristic; an extra empty follow-up page is the normal end signal and returns no
  cursor.
- Unpaginated endpoints (Gitea/Forgejo per-issue/PR comments and Gitee labels) fetch the
  complete list once and slice locally with an offset cursor so canonical limits still
  apply. These exceptions are documented; never loop page numbers indefinitely against
  an endpoint that ignores paging.

### Error profiles, status overrides, and CNB logical failures

- Host-specific error parsing and status mapping live in per-host error profiles, not
  shared `host === 'gitlab'` branches. Extractors: Gitea/Forgejo `message` (plus Forgejo
  typed fields where present); Bitbucket `error.message`/detail; Gitee and GitCode
  `message`; CNB `errmsg`/`errcode`/`errparam`. Non-JSON responses fall back to a
  status-derived message.
- Status overrides: 410 → `NotFoundError` (Bitbucket legacy); 412 → `ConflictError`
  (Gitea/Forgejo and GitCode); 423 → `ConflictError` (Gitea/Forgejo); 413 Forgejo quota
  → `RateLimitError` (not auto-retried); 555 → `HostUnavailable`; 411, 418, and other
  unclassified 4xx → `UpstreamError`. 403 is rate-limit only with a profile-recognized
  signal or explicit exhaustion; otherwise `PermissionError`.
- CNB HTTP 200 `{merged:false}` maps to `ConflictError` with host message and preserved
  raw payload. No new error classes: preserve HTTP status, host code, raw body, and
  validation fields; Gitee `X-Request-Id` populates `hostRequestId` when present.

### Bitbucket asynchronous merge

- On merge 202 + `Location`, poll the same-origin task-status link with bounded
  exponential backoff (default 1s → 2s → 4s → 5s cap, respecting `Retry-After` when
  present), treating 202 as pending and 200 as terminal. After completion, GET the pull
  request and require its canonical state to be merged.
- Missing/cross-origin/invalid `Location` or invalid task responses → `UpstreamError`.
  409/503/555 surface canonical errors without automatic POST retry.
- Add additive optional `ProviderOptions.mergeWaitMs` (default 60,000 ms) for the total
  poll budget; `timeoutMs` remains the per-HTTP-attempt timeout. Exhaustion raises
  `TimeoutError`; repeating a queued merge is safe because Bitbucket returns the same
  queued task link.

### Adapter-family layout and refactoring scope

- Shared Gitea/Forgejo implementation lives under
  `packages/core/src/adapters/gitea-forgejo/` and
  `packages/core/src/mapping/gitea-forgejo/`, registered for both `gitea` and `forgejo`
  HostIds and parameterized by a host-keyed quirks table.
- Separate `adapters/{bitbucket,gitee,gitcode,cnb}/` and
  `mapping/{bitbucket,gitee,gitcode,cnb}/` directories; share only generic cursor,
  error, and request utilities. Register all eight HostIds in the profile/capability/
  adapter registries; add no new `CapabilityId`s.
- Do not rewrite GitHub/GitLab request logic; touch them only for profile/auth/error
  dispatch generalization. Adopt the shared cursor helper in new adapters first;
  migrating existing adapters is an optional follow-up that must keep existing fixtures
  green.

## Alternatives considered

- Keep host `if`/`switch` branches in core transport and error code — rejected:
  duplicated host logic and drift as Hosts are added.
- Put pagination descriptors in `HostProfile` or expose host-native pagination tokens or
  raw URLs in `Page.cursor` — rejected: pagination stays adapter-owned per spec 05, and
  raw tokens break cursor opacity, host binding, and legacy cursor compatibility.
- Invent idempotency-key headers or auto-retry POST/PATCH mutations — rejected: none are
  documented for the new Hosts, and retrying mutations risks duplicate writes.
- Add new error classes or treat all 403s as rate limits — rejected: the closed
  canonical error taxonomy suffices; 403 maps to rate limit only with a recognized signal.
- Probe `/version` and auto-switch Gitea/Forgejo or behavior by version — rejected:
  nondeterministic requests and speculative branches without verified incompatibility.
- Rewrite GitHub/GitLab adapters onto the new helper/profile machinery — rejected:
  unnecessary risk to existing fixtures; generalization stays limited to dispatch seams.
- Follow cross-origin redirects or HTTP 303 for API requests — rejected: credential
  forwarding and method rewriting are unsafe for API calls.

## Consequences

- All eight Hosts use one canonical Provider surface; new Hosts remain fixture-testable
  via profiles, quirks tables, and adapter specs.
- Config and canonical schema stay v1-compatible except #26's Gitee issue-number
  widening; the Provider interface gains only the additive optional
  `ProviderOptions.mergeWaitMs`.
- Quirks tables, error profiles, and rate-limit mappings must be maintained as Hosts
  evolve; verification gates remain explicit and must not be replaced by invented
  assumptions. Gitee query/form tokens and credential-bearing redirect/timeout paths
  require redaction coverage in tests (#28).

## Notes

Accepted from GitHub issue #27 (HITL grilling, all eleven items; 2026-12-19).
Materialized with the v2 host-expansion documentation in #29. Verification gates include
subpath/reverse-proxy URLs, exact Link/total headers, Forgejo quota status, Bitbucket
202 task schema/555 shapes/429 behavior, Gitee form-vs-JSON auth and quotas, GitCode
success/error shapes, CNB quota/`errparam`/identity-ticket/200-hidden-failure matrix, and
idempotency-header absence for new Hosts. Related: ADR 0013 (#25), ADR 0014 (#26),
ADR 0016 (#28).
