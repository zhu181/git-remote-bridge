# 05 — HTTP transport: auth headers, retry, backoff, rate limits, error translation

Status: proposed (resolves issue #7)
Scope: `packages/core` — the single HTTP transport layer used by every adapter. CLI and HTTP server call core in-process, so they inherit this behaviour; the server re-maps core errors to HTTP statuses (see §8).

---

## 1. Overview and invariants

The transport lives in `packages/core/src/transport/`. It is a thin, host-agnostic layer with two responsibilities:

1. turn a **canonical request** (method, path, query, body) plus a **resolved credential** into an HTTP request with the right host-specific headers;
2. turn the HTTP response into either a decoded payload or a **normalized typed error**, applying a retry/backoff policy and tracking **rate-limit state**.

Invariants:

- The transport **never** knows about `Repo` / `PullRequest` / `Issue`; it only knows bytes and headers.
- The transport **never** performs host-specific business logic. The only per-host knowledge it holds is: base URL, auth-header shape, and rate-limit header names (all data, in a `HostProfile`).
- Every request passes through: **auth → concurrency gate → timeout → send → rate-limit bookkeeping → retry decision → error translation**.
- All retry decisions, rate-limit values, and log lines are deterministic given an injected clock and RNG (§7.3).

Non-goals for this layer: pagination (adapter-owned), caching/ETag, request signing (AWS-style), proxy configuration.

---

## 2. Module layout

```
packages/core/src/transport/
  index.ts            // public exports
  types.ts            // HttpRequest, HttpResponse, TransportError, RateLimitState, ...
  profile.ts          // HostProfile + GITHUB_PROFILE + GITLAB_PROFILE
  auth.ts             // buildAuthHeaders(credential, profile)
  retry.ts            // RetryPolicy, isRetriable, computeDelay
  ratelimit.ts        // RateLimitTracker, parseRateLimit
  errors.ts           // host response -> normalized error
  redact.ts           // header/body redaction
  transport.ts        // HttpTransport interface
  fetch-transport.ts  // FetchTransport (undici / global fetch)
  recorded-transport.ts // RecordedTransport (replay recorded responses for tests)
  concurrency.ts      // Semaphore
```

Public surface (imported by adapters and re-exported by `packages/sdk`):

```ts
export { HttpTransport, FetchTransport, RecordedTransport } from './transport/index';
export { HostProfile, GITHUB_PROFILE, GITLAB_PROFILE } from './transport/profile';
export { buildAuthHeaders } from './transport/auth';
export { RateLimitState, RateLimitTracker } from './transport/ratelimit';
export { TransportError, TransportErrorKind } from './transport/errors';
```

---

## 3. Host profiles

A `HostProfile` is pure data. It contains everything the transport needs to know about a host, so adding a host never means editing transport code.

```ts
export type HostId = 'github' | 'gitlab';

export interface RateLimitHeaderNames {
  limit: string;        // e.g. 'x-ratelimit-limit'
  remaining: string;    // e.g. 'x-ratelimit-remaining'
  reset: string;        // e.g. 'x-ratelimit-reset' (GitHub), 'ratelimit-reset' (GitLab)
  resetTime?: string;   // e.g. 'ratelimit-reset-time' (GitLab only, ISO-8601 fallback)
  used?: string;        // e.g. 'x-ratelimit-used' (GitHub only)
  observed?: string;    // e.g. 'ratelimit-observed' (GitLab only)
  resource?: string;    // e.g. 'x-ratelimit-resource'
  retryAfter?: string;  // 'retry-after' (both hosts)
}

export interface HostProfile {
  id: HostId;
  apiBaseUrl: string;             // no trailing slash
  webBaseUrl: string;             // for building html_url fallbacks
  userAgent: string;              // default UA string
  acceptHeader: string;           // default Accept
  apiVersionHeader?: { name: string; value: string };  // GitHub: { name: 'X-GitHub-Api-Version', value: '2022-11-28' }
  /** How the host reports rate limits: one header per value ('flat', both v1 hosts), or one
   *  inline comma-separated list ('inline', unused in v1). */
  rateLimitStrategy: 'flat' | 'inline';
  rateLimitHeaders: RateLimitHeaderNames;
  requestIdHeaders: string[];     // e.g. ['x-github-request-id', 'x-request-id']
  idempotencyHeader: string;      // 'Idempotency-Key' (both hosts)
}
```

### 3.1 `GITHUB_PROFILE`

```ts
export const GITHUB_PROFILE: HostProfile = {
  id: 'github',
  apiBaseUrl: 'https://api.github.com',
  webBaseUrl: 'https://github.com',
  userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
  acceptHeader: 'application/vnd.github+json',
  apiVersionHeader: { name: 'X-GitHub-Api-Version', value: '2022-11-28' },
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'x-ratelimit-limit',
    remaining: 'x-ratelimit-remaining',
    reset: 'x-ratelimit-reset',
    used: 'x-ratelimit-used',
    resource: 'x-ratelimit-resource',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-github-request-id'],
  idempotencyHeader: 'Idempotency-Key',
};
```

Every GitHub request additionally sends `X-GitHub-Api-Version: 2022-11-28`.

### 3.2 `GITLAB_PROFILE`

```ts
export const GITLAB_PROFILE: HostProfile = {
  id: 'gitlab',
  apiBaseUrl: 'https://gitlab.com/api/v4',
  webBaseUrl: 'https://gitlab.com',
  userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
  acceptHeader: 'application/json',
  rateLimitStrategy: 'flat',
  rateLimitHeaders: {
    limit: 'ratelimit-limit',
    remaining: 'ratelimit-remaining',
    reset: 'ratelimit-reset',
    resetTime: 'ratelimit-reset-time',
    observed: 'ratelimit-observed',
    resource: 'ratelimit-resource',
    retryAfter: 'retry-after',
  },
  requestIdHeaders: ['x-request-id'],
  idempotencyHeader: 'Idempotency-Key',
};
```

GitLab v4 sends **one response header per value**, like GitHub, but with different names:
`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (epoch seconds),
`RateLimit-ResetTime` (ISO-8601), `RateLimit-Observed` (epoch seconds) and
`RateLimit-Resource`.

```ts
// GitHub: header 'x-ratelimit-limit'        (flat)
// GitLab: header 'ratelimit-limit'          (flat)
```

`parseRateLimit` implements two strategies:

- `flat` (both v1 hosts): every value is its own response header, and the profile maps the
  logical name to the physical header name.
- `inline` (unused in v1): one header whose value is parsed as `key=value, key=value`; the
  transport lowercases each key and strips `-` and `_`. Kept because proxies and future hosts
  may use it.

**Decision:** the profile stores the *logical* names above; a per-profile
`rateLimitStrategy: 'flat' | 'inline'` selects the parser.
`GITHUB_PROFILE.rateLimitStrategy = 'flat'`, `GITLAB_PROFILE.rateLimitStrategy = 'flat'`.

---

## 4. Authentication

### 4.1 Credential shape

Credential resolution itself is owned by issue #5 (remote addressing). The transport consumes only the result:

```ts
export type TokenKind =
  | 'pat'          // classic personal access token / API token
  | 'fine-grained' // GitHub fine-grained PAT
  | 'oauth'        // OAuth2 access token (GitHub App user token, GitLab OAuth2)
  | 'job'          // CI job token (GitLab only)
  | 'installation' // GitHub App installation token (a short-lived OAuth token)

export interface Credential {
  host: HostId;
  token: string;
  kind: TokenKind;
}
```

`kind` is **explicit** — the config layer (§4.4) resolves it. The transport never guesses.

### 4.2 Header construction

```ts
export function buildAuthHeaders(
  credential: Credential,
  profile: HostProfile,
): Record<string, string>;
```

**GitHub**

| `kind` | Header | Value |
|---|---|---|
| `pat` | `Authorization` | `token <token>` |
| `fine-grained` | `Authorization` | `Bearer <token>` |
| `oauth` | `Authorization` | `Bearer <token>` |
| `installation` | `Authorization` | `Bearer <token>` |
| `job` | — | not supported on GitHub; `buildAuthHeaders` throws `AuthError` |

**Yes, OAuth tokens differ**: GitHub's classic PATs use the `token` scheme; every OAuth2/App token (GitHub App user token, GitHub App installation token, GitLab OAuth2 access token) uses the `Bearer` scheme. GitHub accepts `Bearer` for fine-grained PATs and it is the only scheme GitHub documents for OAuth2 tokens.

**GitLab**

| `kind` | Header | Value |
|---|---|---|
| `pat` | `PRIVATE-TOKEN` | `<token>` |
| `oauth` | `Authorization` | `Bearer <token>` |
| `job` | `job-token` | `<token>` |
| `fine-grained` / `installation` | — | not supported; `buildAuthHeaders` throws `AuthError` |

GitLab PATs go in `PRIVATE-TOKEN` (raw value, no scheme). GitLab OAuth2 access tokens go in `Authorization: Bearer <token>`. `job-token` is used for CI job tokens against the CI API; the bridge does not target the CI API in v1, but the header is defined here so a future adapter can opt in.

**Decision — one credential, one auth header per request.** The transport never sends both `Authorization` and `PRIVATE-TOKEN`.

### 4.3 Other standard headers

Every request carries:

```
Accept: <profile.acceptHeader>
User-Agent: <profile.userAgent>
```

GitHub additionally carries `X-GitHub-Api-Version: 2022-11-28`.

Content type is set by the caller, not the transport: `Content-Type: application/json` when a body is present and the caller did not set one; `Accept: application/vnd.github+json` is not overridden by a caller-provided `Accept`.

**GitLab API version pinning:** the profile pins `/api/v4` in `apiBaseUrl`. A self-hosted GitLab may override `apiBaseUrl` in the remote config; the path prefix stays `/api/v4` unless the remote explicitly sets `apiVersion`. Out of scope for v1 beyond the base-URL override.

### 4.4 Token kind resolution (config layer, referenced)

The config file stores the token kind explicitly so the transport never guesses:

```jsonc
{
  "remotes": {
    "gh-main": {
      "host": "github",
      "account": "zhu181",
      "tokenEnv": "GITHUB_TOKEN",
      "tokenKind": "pat"
    },
    "gl-main": {
      "host": "gitlab",
      "account": "acme",
      "tokenEnv": "GITLAB_TOKEN",
      "tokenKind": "oauth"
    }
  }
}
```

`tokenKind` is required when a token is present. **Assumption recorded:** if `tokenKind` is missing, the config loader defaults to `pat` and logs a warning — this keeps hand-written config files working while making the common case explicit.

Token sources, in precedence order (first hit wins): `tokenEnv` (environment variable) → `token` (inline in the config file). Inline tokens are allowed but the config file must be mode `0600`; the loader warns if the file is world-readable.

---

## 5. Request and response types

```ts
export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  /** Path relative to profile.apiBaseUrl, e.g. '/repos/o/r/pulls'. */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  headers?: Record<string, string>;
  /** Already-serialized body. */
  body?: string | Uint8Array;
  /** Per-request overrides of the host defaults. */
  timeoutMs?: number;
  /** Set to make a non-idempotent method safe to retry. */
  idempotencyKey?: string;
  /** Advisory label used in logs and error messages. */
  operation?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;   // lower-cased names, joined values
  body: Uint8Array;
  /** Host request id, when the host sent one. */
  requestId?: string;
  /** Number of attempts that produced this response (1 = no retry). */
  attempts: number;
  /** Parse the body as JSON; throws TransportError{kind:'malformed'} on failure. */
  json<T = unknown>(): T;
}

export interface TransportOptions {
  profile: HostProfile;
  credential: Credential;
  timeoutMs?: number;              // default 30000
  maxConcurrency?: number;         // default 4
  retry?: Partial<RetryPolicy>;
  logger?: Logger;
  clock?: Clock;                   // default globalThis
  rng?: () => number;              // default Math.random
  userAgent?: string;
}
```

`Clock`:

```ts
export interface Clock {
  now(): number;            // epoch ms
  sleep(ms: number): Promise<void>;
}
```

`Logger` (see §9):

```ts
export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}
```

---

## 6. Rate limiting

### 6.1 State exposed to callers

```ts
export interface RateLimitState {
  host: HostId;
  /** Quota for the current window; undefined when the host did not report one. */
  limit?: number;
  /** Requests left in the current window. */
  remaining?: number;
  /** Epoch ms at which the window resets. */
  resetAt?: number;
  /** Requests used in the current window (GitHub reports this). */
  used?: number;
  /** Which quota the numbers refer to, e.g. 'core', 'search'. */
  resource?: string;
  /** True when the host reports the quota is exhausted. */
  exhausted: boolean;
  /** When the state was last refreshed (epoch ms). */
  observedAt: number;
}
```

The tracker lives on the transport instance (one per host):

```ts
export class RateLimitTracker {
  constructor(profile: HostProfile, clock?: Clock);
  /** Fold a response's headers into the state. */
  observe(response: HttpResponse): RateLimitState;
  /** Current state without observing anything. */
  get state(): RateLimitState;
  /** Milliseconds until resetAt, or 0 if unknown/not exhausted. */
  msUntilReset(): number;
}
```

Adapters and the SDK surface this state:

```ts
// packages/core
export interface Provider {
  /** Last observed rate-limit state for the host. */
  rateLimit(): RateLimitState;
}

// packages/sdk
await client.rateLimit('gh-main');   // -> RateLimitState
```

The CLI prints it via `grb remote rate-limit <name>` (`07-cli.md` §3.1 owns the command surface; the transport guarantees only the field names above).

### 6.2 Header parsing per host

**GitHub** (`flat`) — physical header names:

| Logical | Header |
|---|---|
| limit | `x-ratelimit-limit` |
| remaining | `x-ratelimit-remaining` |
| reset | `x-ratelimit-reset` (epoch **seconds**) |
| used | `x-ratelimit-used` |
| resource | `x-ratelimit-resource` |

**GitLab** (`flat`) — physical header names:

| Logical | Header |
|---|---|
| limit | `RateLimit-Limit` |
| remaining | `RateLimit-Remaining` |
| reset | `RateLimit-Reset` (epoch **seconds**) |
| resetTime | `RateLimit-ResetTime` (ISO-8601) |
| observed | `RateLimit-Observed` (epoch **seconds**) |
| resource | `RateLimit-Resource` |

Header names are matched case-insensitively. When only `RateLimit-ResetTime` is present, the
parser reads the ISO-8601 instant instead of the epoch value.

`reset` is epoch **seconds** on both hosts. The parser converts to epoch **ms** in `RateLimitState.resetAt`.

**Caveat:** GitLab omits the informational rate-limit headers on throttled responses of the
Projects, Groups and Users APIs, so a `429` can arrive with headers that look healthy. The
transport therefore treats **any** `429` as a rate-limit failure, even when no rate-limit
header was present, and leaves the previous `RateLimitState` untouched.

When a host reports no rate-limit headers (e.g. a proxy stripped them, or a 401), the tracker leaves the previous state untouched and updates only `observedAt`.

### 6.3 Behaviour on quota exhaustion

- `remaining === 0` on a **successful** response: the transport does **not** sleep. It records the state. The next request is allowed to proceed; if the host then returns `403`/`429`, §7 applies. Rationale: sleeping proactively on every request wastes wall-clock when the caller is not rate limited in practice, and hosts disagree on whether `remaining=0` blocks the next call.
- `429 Too Many Requests` → treated as a rate-limit failure (§7.4). The error carries the rate-limit state.
- GitHub **secondary rate limit** (`403` with body `message` containing `secondary rate limit`, or `x-ratelimit-remaining: 0` and `retry-after` present): treated as a rate-limit failure and retried with the `Retry-After` delay.
- GitLab `403` with body `message` containing `Retry later` / `429` → rate-limit failure.

---

## 7. Retry and backoff

### 7.1 Policy

```ts
export interface RetryPolicy {
  /** Total attempts, including the first. */
  maxAttempts: number;          // default 4
  /** First backoff delay in ms. */
  baseDelayMs: number;          // default 500
  /** Growth factor per attempt. */
  factor: number;               // default 2
  /** Upper bound on a single computed backoff, in ms. */
  maxDelayMs: number;           // default 30000
  /** Upper bound on a server-directed wait (Retry-After / reset), in ms. */
  maxWaitMs: number;            // default 60000
  /** Upper bound on total time spent sleeping across all retries, in ms. */
  maxTotalDelayMs: number;      // default 120000
  /** Methods eligible for automatic retry. */
  retryMethods: string[];       // ['GET','HEAD','OPTIONS','PUT','DELETE']
  /** Retry non-idempotent methods when an Idempotency-Key is present. */
  retryWithIdempotencyKey: boolean; // default true
  /** HTTP status codes that are retried. */
  retryStatusCodes: number[];   // [408, 425, 429, 500, 502, 503, 504]
  /** Socket/transport error codes that are retried. */
  retryErrorCodes: string[];    // see below
}
```

Defaults, spelled out (these are the numbers an implementer must use verbatim):

```ts
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 4,
  baseDelayMs: 500,
  factor: 2,
  maxDelayMs: 30_000,
  maxWaitMs: 60_000,
  maxTotalDelayMs: 120_000,
  retryMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'],
  retryWithIdempotencyKey: true,
  retryStatusCodes: [408, 425, 429, 500, 502, 503, 504],
  retryErrorCodes: [
    'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
    'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
  ],
};
```

Meaning: **4 total attempts** (1 initial + up to 3 retries), backoff `500ms, 1000ms, 2000ms` before attempts 2, 3, 4 — before jitter.

### 7.2 Jitter

**Full jitter** (AWS-style), computed on the *n*-th retry (n = 1 for the first retry):

```
base   = min(maxDelayMs, baseDelayMs * factor^(n-1))
delay  = random(0, base)          // uniform over [0, base)
```

`random` comes from the injected `rng` (`Math.random` by default). A test injects `rng: () => 0` to get the deterministic lower bound and `rng: () => 0.999999` to get the upper bound.

**Exception:** when the server directs the wait (§7.4), jitter is **not** applied — the server's instruction is honoured exactly, capped at `maxWaitMs`. Rationale: a server-directed wait is already a deliberate signal; adding jitter to it wastes the granted window.

### 7.3 What is retried

| Condition | Retried? |
|---|---|
| Status ∈ `retryStatusCodes` (408, 425, 429, 500, 502, 503, 504) | Yes, if the method is eligible |
| Status 401, 403 (non-rate-limit), 404, 409, 422 | No |
| Socket error whose `code` ∈ `retryErrorCodes` | Yes, if the method is eligible |
| Socket error whose `code` ∉ the list (e.g. `ECONNABORTED`, `ERR_INVALID_URL`) | No |
| Request timeout (client-side, §10) | No — a timeout means the server may have processed the request; only idempotent methods are retried, and timeouts are **not** in `retryErrorCodes` |
| Method ∈ `retryMethods` (GET, HEAD, OPTIONS, PUT, DELETE) | Eligible |
| Method POST/PATCH without `idempotencyKey` | **Never** retried |
| Method POST/PATCH with `idempotencyKey` | Eligible when `retryWithIdempotencyKey` is true; the header `Idempotency-Key: <key>` is sent on every attempt |

`PUT`/`DELETE` are treated as idempotent per HTTP semantics. GitHub's `PUT`/`DELETE` endpoints are idempotent; GitLab's `DELETE` is idempotent.

**409 Conflict** is *not* retried by the transport. Adapters that need conflict retry (e.g. GitLab label creation) implement it themselves.

### 7.4 Server-directed waits

When a response is retriable, the transport computes the wait in this precedence order:

1. **`Retry-After`** — present on 429 and on GitHub secondary-rate-limit 403.
   - If the value is an integer number of seconds: `waitMs = value * 1000`.
   - If the value is an HTTP-date: `waitMs = date - now()`, floored at 0.
   - Capped at `maxWaitMs` (60 000).
2. **GitHub `x-ratelimit-reset`** — epoch seconds. `waitMs = resetAtMs - now()`, floored at 0, capped at `maxWaitMs`. Used when the response is a rate-limit failure and no `Retry-After` is present.
3. **GitLab `RateLimit-Reset`** — same computation (epoch seconds); when only
   `RateLimit-ResetTime` is present, the ISO-8601 instant is used.
4. **Otherwise** — the jittered exponential backoff of §7.2.

The chosen wait is added to the running `totalDelayMs`. If `totalDelayMs + waitMs > maxTotalDelayMs` (120 000), the transport **stops retrying** and throws the error immediately — it will not sleep past the budget.

**Absolute rule:** if a rate-limit failure has no usable wait hint (`Retry-After` absent and `reset` unknown), the transport does **not** retry on its own schedule; it throws `RateLimitError` with `retryAfterMs: undefined` so the caller decides.

### 7.5 Retry loop

```
attempt = 0
totalDelay = 0
loop:
  attempt += 1
  try:
    response = await send(request)          // may throw a socket error
  catch (err):
    if (!isRetriableSocketError(err)) throw translateSocketError(err)
    if (attempt >= maxAttempts) throw translateSocketError(err)
    delay = jitter(baseDelayMs * factor^(attempt-1))
    if (totalDelay + delay > maxTotalDelayMs) throw translateSocketError(err)
    totalDelay += delay
    await clock.sleep(delay)
    continue

  tracker.observe(response)

  if (response.status >= 200 && response.status < 300)
    return response

  error = translateResponse(response)        // normalized error (§8)
  if (!isRetriableError(error, request)) throw error
  if (attempt >= maxAttempts) throw error

  waitMs = computeServerWait(response)       // §7.4
  if (waitMs === undefined) throw error     // no usable hint
  if (totalDelay + waitMs > maxTotalDelayMs) throw error
  totalDelay += waitMs
  await clock.sleep(waitMs)
  continue
```

`isRetriableError(error, request)` is true when:

- `error.kind === 'rate-limit'` and the method is eligible, **and** §7.4 yields a wait hint; or
- `error.kind === 'http'` and `error.status` ∈ `retryStatusCodes` and the method is eligible; or
- `error.kind === 'network'` and `error.code` ∈ `retryErrorCodes` and the method is eligible.

Method eligibility: `request.method ∈ policy.retryMethods`, or (`policy.retryWithIdempotencyKey` and `request.idempotencyKey` is set).

### 7.6 `Retry-After` parsing, precisely

```ts
export function parseRetryAfter(value: string | undefined, nowMs: number): number | undefined;
// integer seconds:  "120"        -> 120000
// HTTP-date:       "Wed, 21 Oct 2026 07:28:00 GMT" -> date - nowMs (floored at 0)
// anything else:   undefined
```

`Retry-After` values that are not an integer or a valid HTTP-date are ignored (treated as absent).

---

## 8. Error translation

### 8.1 Normalized error type

The transport produces the transport-level errors. Issue #10 owns the full cross-surface taxonomy and the CLI exit-code / HTTP-status mapping; the transport's errors are the subset below and are the ones §8.3 maps onto #10's taxonomy.

```ts
export type TransportErrorKind =
  | 'auth'          // 401, and 403 that is a permission failure
  | 'forbidden'     // 403 that is not a rate limit
  | 'not-found'     // 404
  | 'conflict'      // 409
  | 'validation'    // 400, 422
  | 'rate-limit'    // 429, and 403-with-rate-limit-signals
  | 'server'        // 5xx
  | 'network'       // socket/transport failure
  | 'timeout'       // client-side timeout
  | 'malformed'     // body is not JSON when JSON was required
  | 'unknown';

export class TransportError extends Error {
  readonly kind: TransportErrorKind;
  readonly host: HostId;
  readonly status?: number;
  readonly code?: string;            // host error code, e.g. 'Not Found'
  readonly requestId?: string;
  readonly method?: string;
  readonly url?: string;             // redacted
  readonly attempts: number;
  readonly retryAfterMs?: number;
  readonly rateLimit?: RateLimitState;
  readonly body?: unknown;           // parsed JSON body when available (redacted)
  readonly raw?: string;             // raw body text, truncated to 2048 chars
}
```

### 8.2 Status → kind mapping

| Status | `kind` | Notes |
|---|---|---|
| 400 | `validation` | |
| 401 | `auth` | |
| 403 | `forbidden`, **or** `rate-limit` | `rate-limit` when the body message matches `/secondary rate limit/i` (GitHub) or `/retry later|429/i` (GitLab), **or** when `retry-after` is present and `x-ratelimit-remaining`/`ratelimit-remaining` reports `remaining=0` |
| 404 | `not-found` | |
| 409 | `conflict` | |
| 422 | `validation` | GitHub validation error; GitLab returns 400 for validation, 409 for conflicts |
| 429 | `rate-limit` | |
| 500, 502, 503, 504 | `server` | |
| other 5xx | `server` | |
| other 4xx | `unknown` | |

Socket errors → `network` with the socket `code` preserved (e.g. `ECONNRESET`). Client timeouts → `timeout`. A non-JSON body where JSON was expected → `malformed` (the raw text is kept in `raw`, truncated).

### 8.3 Relationship to the #10 taxonomy

#10's canonical error classes are the public surface. The transport's `TransportError` is mapped into them by a single adapter function in `packages/core/src/errors/from-transport.ts`:

| `TransportError.kind` | Canonical error (#10) | CLI exit code | HTTP status |
|---|---|---|---|
| `auth` | `AuthError` | 77 | 401 |
| `forbidden` | `PermissionError` | 77 | 403 |
| `not-found` | `NotFoundError` | 4 | 404 |
| `validation` | `ValidationError` | 2 | 400 |
| `conflict` | `ConflictError` | 3 | 409 |
| `rate-limit` | `RateLimitError` | 75 | 429 |
| `server` | `HostUnavailableError` | 70 | 502 |
| `network` | `NetworkError` | 70 | 502 |
| `timeout` | `TimeoutError` | 124 | 504 |
| `malformed` | `UpstreamError` | 70 | 502 |
| `unknown` | `UpstreamError` | 70 | 502 |

**Owner:** the class names and the exit-code / HTTP-status values above are owned by `09-errors.md` §3, §7.2 and §8.2, and this table agrees with them. The transport does not depend on the taxonomy — the mapping table lives in exactly one file, `packages/core/src/errors/from-transport.ts`.

### 8.4 Body handling

The transport parses the error body as JSON when the content type is JSON. On success, the **adapter** decodes the body (the transport returns raw bytes plus a `json()` helper that parses and throws `malformed` on failure).

```ts
export interface HttpResponse {
  // ... as in §5
  json<T = unknown>(): T;   // throws TransportError{kind:'malformed'} on parse failure
}
```

Error bodies are truncated to 2048 characters in `raw` to bound log size. `body` (the parsed object) is retained as-is but is **redacted** before it reaches a log line or an error message (§9.3).

---

## 9. Logging and redaction

### 9.1 Log levels

| Level | Emitted when |
|---|---|
| `debug` | Every request and response (method, redacted URL, status, duration, attempts, requestId). Off unless the logger is at debug level. |
| `info` | Retries and rate-limit state changes (`remaining` reached 0, `resetAt` moved). |
| `warn` | A retryable failure occurred and a retry is scheduled; server-directed wait longer than 1 s. |
| `error` | Final failure of a request (the thrown `TransportError` is logged with `kind`, `status`, `code`, `requestId`, `attempts`). |

Request/response **bodies are never logged** at any level in v1. A future `GRB_LOG_BODIES=1` env flag is out of scope.

### 9.2 Log fields

Every transport log line includes:

```
{ host, method, path, status?, durationMs, attempts, requestId?, operation? }
```

`path` is the path with the query string **removed** (the query may contain sensitive values, §9.3).

### 9.3 Redaction

Redaction is applied in three places: outgoing header logs, error messages, and error bodies.

**Redacted header names** (case-insensitive), replaced with `<redacted>`:

```
authorization, private-token, job-token, proxy-authorization,
x-api-key, api-key, cookie, set-cookie
```

**Redacted query parameters**, replaced with `<redacted>`: `access_token`, `private_token`, `token`, `api_key`, `apikey`, `signature`, `client_secret`, `refresh_token`.

**Redacted JSON body fields** (top level and one level of nesting), replaced with `<redacted>`: `token`, `access_token`, `refresh_token`, `private_token`, `password`, `secret`, `client_secret`, `authorization`, `private-token`.

Rules:

- Redaction is **recursive over the whole body object**, not just the top level, except that array elements are visited one level deep. A body that is not an object is truncated to 2048 chars and left as-is.
- Redaction happens **before** the value reaches a `Logger`, an error message, or `TransportError.body`.
- The `Authorization` / `PRIVATE-TOKEN` header value is never included in any log field, error message, or `TransportError` field. `TransportError.url` is the redacted URL (query string redacted, but retained so the path is still diagnosable).
- The `url` field never contains the token, because tokens are only ever sent in headers, never in the query string.

---

## 10. Timeouts, concurrency, and limits

### 10.1 Timeouts

- Default **per-request timeout: 30 000 ms** (total, covering connect, headers, and body). Overridden by `HttpRequest.timeoutMs`, then by `TransportOptions.timeoutMs`.
- The timeout is implemented with `AbortController` + `AbortSignal.timeout`-equivalent (`clock.setTimeout` in tests).
- On timeout the transport aborts the request and throws `TransportError{kind:'timeout'}`. A timeout is **not** retried (§7.3).
- A GitHub request that returns `202 Accepted` is a normal success; the transport does not poll.

### 10.2 Concurrency

- A **per-host** semaphore limits in-flight requests: default **4**, configurable via `TransportOptions.maxConcurrency`.
- One transport instance per (host, remote-credential) pair; the semaphore is per transport instance, so different remotes to the same host do not share a limit. **Assumption recorded:** v1 has one token per host per config, so this is a non-issue in practice.
- The semaphore is **not** applied to retries separately: a retry re-acquires the slot after the sleep.
- A queued request waits for a slot indefinitely (no queue timeout in v1). If a caller needs a bound, it sets `HttpRequest.timeoutMs`, which covers queue wait + send.

### 10.3 Response size

No response size cap in v1. **Assumption recorded:** adding one would break listing endpoints with large `raw` payloads.

---

## 11. The transport seam (test replay)

### 11.1 The interface

```ts
export interface HttpTransport {
  request(req: HttpRequest): Promise<HttpResponse>;
  /** Current rate-limit state for this host. */
  rateLimit(): RateLimitState;
  /** Close the transport and release resources. */
  close(): Promise<void>;
}
```

Everything above this interface (auth, retry, rate-limit bookkeeping, error translation) lives in a **decorator**, not in the concrete transport. This is what makes the seam work: tests can substitute the *innermost* piece (the wire) and still exercise the whole policy stack, or substitute the *outermost* piece and test the wire in isolation.

```ts
export class PolicyTransport implements HttpTransport {
  constructor(
    private readonly inner: HttpTransport,
    private readonly options: TransportOptions,
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> { /* §7.5 */ }
  rateLimit(): RateLimitState { return this.inner.rateLimit(); }
  async close(): Promise<void> { await this.inner.close(); }
}
```

Composition order (outermost first):

```
PolicyTransport  — retry, backoff, error translation, logging
  └─ AuthTransport — adds auth + standard headers, holds the RateLimitTracker
       └─ FetchTransport — the wire (global fetch / undici)
```

Any of the three can be replaced in tests.

### 11.2 `FetchTransport`

```ts
export class FetchTransport implements HttpTransport {
  constructor(options: {
    baseUrl: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;   // default globalThis.fetch
    headers?: Record<string, string>; // extra static headers
  });
}
```

It performs exactly one HTTP request per `request()` call: no retries, no auth, no rate-limit parsing. It throws `TransportError{kind:'network'}` (socket `code` preserved) or `{kind:'timeout'}` on failure. On success it returns the raw response with lower-cased headers, the body as `Uint8Array`, and `attempts: 1`.

### 11.3 `RecordedTransport` — replaying recorded responses

```ts
export interface RecordedExchange {
  /** Method + path (path only, no host) used to match the request. */
  method: string;
  path: string;
  /** Optional query subset that must match. */
  query?: Record<string, string>;
  status: number;
  headers?: Record<string, string>;
  body?: string;              // raw body text
  /** Simulate a transport-level failure instead of a response. */
  error?: { code: string; message?: string };
  /** Simulated latency in ms. */
  delayMs?: number;
}

export class RecordedTransport implements HttpTransport {
  constructor(exchanges: RecordedExchange[]);
  /** Every request that was made, in order, for assertions. */
  readonly calls: HttpRequest[];
  /** Times each path was matched. */
  matchCount(path: string): number;
}
```

Matching rules:

1. An exchange matches when `method` equals the request method (case-insensitive) **and** `path` equals the request path **and** every key in the exchange's `query` equals the request's query value (string-compared).
2. Matching is **first-match, in order**. A matched exchange is consumed **once** unless its `path` contains the literal suffix `*`, in which case it is reusable for every matching request (used for pagination and error-retry fixtures).
3. If an exchange has `error`, the transport throws `TransportError{kind:'network', code}` instead of returning a response. Use this to test the retry path.
4. If no exchange matches, the transport throws
   `TransportError{kind:'network', code:'ENOMATCH'}` with the message
   `no recorded exchange for <METHOD> <path>`. **A test that reaches this error is a failing test**, never a silent empty response.
5. `delayMs` is honoured with the injected `clock.sleep` so retry/backoff timing tests are deterministic.

`RecordedTransport` implements the **full** `HttpTransport` interface, so it can be used in place of `FetchTransport` under `PolicyTransport` and `AuthTransport` — meaning tests exercise the real auth-header, retry, and error-translation code against recorded bytes.

### 11.4 Fixture file format

Exchanges are stored as JSON so they can be committed as test fixtures:

```json
{
  "version": 1,
  "exchanges": [
    {
      "method": "GET",
      "path": "/repos/zhu181/git-remote-bridge",
      "status": 200,
      "headers": {
        "content-type": "application/json; charset=utf-8",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-remaining": "4999",
        "x-ratelimit-reset": "1767225600",
        "x-ratelimit-resource": "core",
        "x-github-request-id": "ABC:123"
      },
      "body": "{ \"full_name\": \"zhu181/git-remote-bridge\" }"
    }
  ]
}
```

Loader:

```ts
export function loadRecordedExchanges(json: unknown): RecordedExchange[];
```

It throws `Error` on a malformed file (missing `version`, missing `exchanges` array, or an exchange without `method` and `path`).

**Recording real traffic** (a separate helper, not required by v1) is `packages/core/src/transport/record.ts`; it captures from `FetchTransport` and writes the same JSON shape.

### 11.5 Fake clock and RNG

```ts
export function createFakeClock(startMs = 0): Clock & { advance(ms: number): void; now(): number };
export function createSeededRng(seed: number): () => number;  // mulberry32
```

`createFakeClock().sleep(ms)` resolves immediately and moves `now()` forward by `ms`; the fake clock also records the sleep durations in `clock.sleeps` so tests can assert the exact backoff sequence:

```ts
expect(clock.sleeps).toEqual([250, 1000]);  // jittered delays
```

---

## 12. Behavioural test matrix

Each row is a test an implementer writes against `PolicyTransport` + `RecordedTransport`.

| # | Scenario | Expected |
|---|---|---|
| 1 | GitHub PAT credential, `GET /repos/o/r` | request carries `authorization: token ghp_xxx`, `accept: application/vnd.github+json`, `x-github-api-version: 2022-11-28`, `user-agent: git-remote-bridge/…` |
| 2 | GitHub OAuth credential | `authorization: Bearer gho_xxx` |
| 3 | GitHub fine-grained PAT | `authorization: Bearer github_pat_xxx` |
| 4 | GitLab PAT credential | `private-token: glpat-xxx`, **no** `authorization` header |
| 5 | GitLab OAuth credential | `authorization: Bearer glpat-xxx` (OAuth2 access token), **no** `private-token` header |
| 6 | GitLab job token | `job-token: xxx` |
| 7 | Unsupported kind for host | `AuthError` thrown, no request sent |
| 8 | Response 500 on GET | 4 attempts total; sleeps are jittered from base 500ms, capped at 30 000ms |
| 9 | Response 500 on POST without idempotency key | 1 attempt only; `TransportError{kind:'server', status:500}` |
| 10 | Response 500 on POST **with** `idempotencyKey` | retried; each attempt sends `idempotency-key: <key>` |
| 11 | Response 429 with `retry-after: 2` | sleeps exactly 2000 ms (no jitter), then retries |
| 12 | Response 429 with `retry-after: 120` | `maxWaitMs` (60 000) caps it → sleep 60 000 ms |
| 13 | Response 429 with no `retry-after`, GitHub `x-ratelimit-reset` in the future | sleeps until the reset instant, capped at 60 000 ms |
| 14 | Response 429 with no wait hint | no retry; `TransportError{kind:'rate-limit', retryAfterMs: undefined}` |
| 15 | Cumulative waits exceed `maxTotalDelayMs` (120 000) | stops retrying, throws the last error |
| 16 | Socket error `ECONNRESET` on GET | retried up to `maxAttempts`; final error `kind:'network', code:'ECONNRESET'` |
| 17 | Socket error `ERR_INVALID_URL` | not retried; `kind:'network', code:'ERR_INVALID_URL'` |
| 18 | GitHub 403 body contains `secondary rate limit` | `kind:'rate-limit'`; retried when a wait hint exists |
| 19 | GitHub 403 body contains `secondary rate limit`, no wait hint | `kind:'rate-limit'`, no retry |
| 20 | GitLab 429 with `RateLimit-Limit: 600`, `RateLimit-Remaining: 0`, `RateLimit-Reset: 1767225600` | tracker state: `limit 600`, `remaining 0`, `resetAt` = epoch ms of `1767225600` |
| 21 | GitHub 200 with `x-ratelimit-remaining: 0` | tracker `exhausted: true`; the **next** request is still sent |
| 22 | 404 response | `kind:'not-found'`, `status:404`, `requestId` from `x-github-request-id` |
| 23 | 401 response | `kind:'auth'`; **no** retry |
| 24 | Non-JSON body on a JSON endpoint | `kind:'malformed'`, `raw` truncated to 2048 chars |
| 25 | Debug log of a request with `Authorization` | logged header value is `<redacted>`; the real token appears nowhere in the log output |
| 26 | Error body containing `{"token":"secret"}` | `TransportError.body.token === '<redacted>'` |
| 27 | Client timeout on a slow request | `kind:'timeout'`; exactly 1 attempt |
| 28 | Six concurrent GETs with `maxConcurrency: 2` | at most 2 in flight at any time |
| 29 | `RecordedTransport` with no matching exchange | `kind:'network', code:'ENOMATCH'` |
| 30 | Query string containing `?access_token=abc` | the logged URL shows `access_token=<redacted>` |

---

## 13. Assumptions

1. **Runtime**: Node.js ≥ 20 with global `fetch` (undici). No third-party HTTP client dependency.
2. **Token kinds** are declared explicitly in the config (`tokenKind`); the transport never infers them from the token string. Missing `tokenKind` defaults to `pat` with a warning.
3. **GitHub classic PAT → `Authorization: token <t>`**; every OAuth/App/fine-grained token → `Authorization: Bearer <t>`. GitLab PAT → `PRIVATE-TOKEN: <t>`; GitLab OAuth2 → `Authorization: Bearer <t>`.
4. **Error class names, exit codes, and HTTP statuses** in §8.3 are fixed by
   `09-errors.md` §3 (classes), §7.2 (CLI exit codes) and §8.2 (HTTP statuses); that section
   owns them. The transport's own `TransportError` is the stable contract.
5. **GitLab rate-limit headers** are read as discrete headers (`RateLimit-Limit`,
   `RateLimit-Remaining`, `RateLimit-Reset`, `RateLimit-ResetTime`, `RateLimit-Observed`,
   `RateLimit-Resource`). GitLab omits them on some throttled responses, so a `429` is treated
   as a rate-limit failure even when no header is present.
6. **Retry budget** defaults (4 attempts, 500 ms base, 30 s cap, 60 s server-wait cap, 120 s total) are the shipped defaults and are overridable per transport instance, not per request.
7. **Self-hosted GitLab** is supported only through a `apiBaseUrl` override in the remote config; per-instance API-version negotiation is out of scope for v1.
8. **Request/response bodies are never logged** in v1.

---

## 14. Open items for other tickets

- Issue #5 (remote addressing) owns config resolution of `tokenEnv` / `token` / `tokenKind` and the 0600 permission check.
- Issue #10 owns the canonical error classes and the exit-code / HTTP-status table; the transport only guarantees `TransportError`.
- Issue #8 (testing strategy) owns the fixture directory layout and the naming convention for recorded-exchange files; this section fixes only the JSON shape.
- Issue #9 (CLI surface) owns the exact command that prints rate-limit state.
