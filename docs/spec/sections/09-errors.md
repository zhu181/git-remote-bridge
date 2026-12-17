# 09 — Error taxonomy and surface mapping

Status: proposed (resolves issue #10)
Scope: `packages/core/src/errors/` (the taxonomy and the translation from host signals), plus the
rendering rules of each surface (`packages/cli`, `packages/server`, `packages/sdk`).

Related tickets: #6 (Provider interface — this section names the operations), #9 (CLI surface —
this section fixes the exit codes), #1 (parent map). Vocabulary is fixed by
`01-vocabulary-and-adrs.md` (ADR candidate F: *normalized typed error hierarchy*). Transport-level
error production is fixed by `05-transport.md`; this section **supersedes `05-transport.md` §8.3**,
which is explicitly marked as provisional ("issue #10 owns that file's contents").

---

## 1. Overview and invariants

The core raises a **closed set of typed errors**. Every failure a client can observe is one of the
classes in §3. Surfaces do not invent error kinds; they map the class to an exit code (CLI), an
HTTP status (server), or a typed exception (SDK).

Invariants:

1. **I1 — One class per failure mode.** A failure has exactly one canonical class. There is no
   "generic" bucket that a host error falls into by default; the only generic class is
   `UpstreamError`, and it exists precisely for the "the host said something we cannot classify"
   case (§4.12).
2. **I2 — Every error carries a stable `code`.** The `code` is a kebab-case string, part of the
   public contract, and is what scripts and the HTTP wire format key on. The TypeScript class name
   is also public but is not the wire contract.
3. **I3 — Every error carries `retryable`.** A boolean, never absent, never "maybe". A client
   never has to guess whether to retry.
4. **I4 — Host-native detail is preserved, redacted, and optional.** The host's own error body
   survives in `raw` (already redacted per `05-transport.md` §9.3) and the host's own error
   identifier survives in `hostCode`. Neither is required for a client to handle the failure.
5. **I5 — Surfaces never reinterpret the class.** The CLI exit code and the HTTP status are pure
   functions of the class (§7.2, §8.2). No surface may add or override a code.
6. **I6 — Nothing is invented.** If the bridge did not make the request (config, addressing,
   capability), `host` and `status` are absent. If the host answered, both are present.
7. **I7 — Errors are values, not strings.** `instanceof` works; every class extends `BridgeError`;
   `code` is a discriminated-union member so `switch (err.code)` is exhaustive.

---

## 2. Module layout and base types

```
packages/core/src/errors/
  index.ts          // public exports
  base.ts           // BridgeError, ErrorCode, ErrorContext, toErrorPayload
  classes.ts        // the 21 concrete classes
  from-transport.ts // TransportError -> canonical class (the ONLY host translation point)
  from-host.ts      // host response body/status -> canonical class (adapters call this)
  messages.ts       // message templates
```

Public exports (re-exported by `packages/sdk`):

```ts
export { BridgeError, ErrorCode, ErrorContext, ErrorPayload, toErrorPayload, isBridgeError } from './errors/base';
export {
  // operation-time classes
  NotFoundError, AuthError, PermissionError, RateLimitError, ValidationError,
  CapabilityUnsupportedError, HostUnavailableError, NetworkError, TimeoutError,
  ConflictError, UpstreamError, InternalError,
  // addressing / configuration classes
  ConfigNotFoundError, ConfigInvalidError, RemoteNotFoundError, AmbiguousRemoteError,
  CredentialNotFoundError, CredentialHostMismatchError, RepoRefInvalidError, RepoHostMismatchError,
} from './errors/classes';
```

### 2.1 `ErrorCode`

The `code` of every class. The union is closed; adding a class is a breaking change to it.

```ts
export type ErrorCode =
  // operation-time
  | 'not_found'
  | 'auth_failed'
  | 'permission_denied'
  | 'rate_limited'
  | 'invalid_input'
  | 'unsupported_capability'
  | 'host_unavailable'
  | 'network_error'
  | 'timeout'
  | 'conflict'
  | 'upstream_error'
  | 'internal_error'
  // addressing / configuration
  | 'config_not_found'
  | 'config_invalid'
  | 'remote_not_found'
  | 'remote_ambiguous'
  | 'credential_not_found'
  | 'credential_host_mismatch'
  | 'repo_ref_invalid'
  | 'repo_host_mismatch';
```

### 2.2 `BridgeError`

```ts
export interface ErrorContext {
  /** The host the failure happened on. Absent for failures raised before a request was made. */
  host?: HostId;
  /** The remote that was in effect. Absent only for config-level failures. */
  remote?: string;
  /** Provider operation id, e.g. 'pullRequests.merge'. Absent for config-level failures. */
  operation?: string;
  /** HTTP status returned by the host. Absent when no response was received. */
  status?: number;
  /** Host-native error identifier, e.g. GitHub 'Not Found', GitLab 'invalid_request'. */
  hostCode?: string;
  /** Redacted host error payload. Absent when the host sent no parseable body. */
  raw?: unknown;
  /** Client-safe structured detail (never secrets). */
  details?: Record<string, unknown>;
}

export abstract class BridgeError extends Error {
  /** Stable machine-readable code. */
  abstract readonly code: ErrorCode;
  /** True when retrying the same request could plausibly succeed. Never absent. */
  abstract readonly retryable: boolean;
  /** Milliseconds the host asked us to wait, when it said. Only set on 'rate_limited'. */
  readonly retryAfterMs?: number;
  readonly host?: HostId;
  readonly remote?: string;
  readonly operation?: string;
  readonly status?: number;
  readonly hostCode?: string;
  readonly raw?: unknown;
  readonly details?: Record<string, unknown>;

  constructor(message: string, context?: ErrorContext);

  /** The wire shape (§9). */
  toPayload(): ErrorPayload;

  /** Convenience for CLI/SDK: `err.code` plus a human hint line, or undefined. */
  hint?: string;
}
```

Field rules (binding):

| Field | Present when | Notes |
|---|---|---|
| `host` | the failure is host-scoped | `HostId` from `05-transport.md` |
| `remote` | a remote was resolved | the remote **name**, never its token |
| `operation` | the failure came from a Provider operation | the operation ids of §6 |
| `status` | the host answered with an HTTP status | absent for socket/timeout/config failures |
| `hostCode` | the host sent a machine-readable error identifier | GitHub `message`/`documentation_url`-adjacent code, GitLab `error`/`error_description` |
| `retryAfterMs` | the host gave a wait instruction | only on `rate_limited` |
| `raw` | the host sent a parseable error body | already redacted (`05-transport.md` §9.3), truncated to 2048 chars |
| `details` | the class has client-safe structured facts | see per-class rows in §3 |

`retryable` is fixed per class (never per instance) except for `NetworkError`, where it depends on
the socket error code (§4.9).

---

## 3. The error class catalogue

Twenty classes in two families: **operation-time** (§3.1–§3.12) and **addressing/configuration**
(§3.13–§3.20). The `retryable` column is the class default.

| # | Class | `code` | `retryable` | CLI exit | HTTP status |
|---|---|---|---|---|---|
| 3.1 | `NotFoundError` | `not_found` | false | 4 | 404 |
| 3.2 | `AuthError` | `auth_failed` | false | 77 | 401 |
| 3.3 | `PermissionError` | `permission_denied` | false | 77 | 403 |
| 3.4 | `RateLimitError` | `rate_limited` | **true** | 75 | 429 |
| 3.5 | `ValidationError` | `invalid_input` | false | 2 | 400 |
| 3.6 | `CapabilityUnsupportedError` | `unsupported_capability` | false | 78 | 501 |
| 3.7 | `HostUnavailableError` | `host_unavailable` | **true** | 70 | 502 |
| 3.8 | `NetworkError` | `network_error` | see §4.9 | 70 | 502 |
| 3.9 | `TimeoutError` | `timeout` | false | 124 | 504 |
| 3.10 | `ConflictError` | `conflict` | false | 3 | 409 |
| 3.11 | `UpstreamError` | `upstream_error` | false | 70 | 502 |
| 3.12 | `InternalError` | `internal_error` | false | 1 | 500 |
| 3.13 | `ConfigNotFoundError` | `config_not_found` | false | 69 | 500 |
| 3.14 | `ConfigInvalidError` | `config_invalid` | false | 69 | 500 |
| 3.15 | `RemoteNotFoundError` | `remote_not_found` | false | 64 | 404 |
| 3.16 | `AmbiguousRemoteError` | `remote_ambiguous` | false | 64 | 400 |
| 3.17 | `CredentialNotFoundError` | `credential_not_found` | false | 69 | 401 |
| 3.18 | `CredentialHostMismatchError` | `credential_host_mismatch` | false | 69 | 500 |
| 3.19 | `RepoRefInvalidError` | `repo_ref_invalid` | false | 2 | 400 |
| 3.20 | `RepoHostMismatchError` | `repo_host_mismatch` | false | 2 | 400 |

The full CLI/HTTP tables are §7.2 and §8.2 (same content, same numbers — one table, two views).

### 3.1 `NotFoundError`

The addressed resource does not exist, or the host hides it from this credential (GitHub answers
404 for a private repository the token cannot see).

- `status`: 404. `hostCode`: GitHub `'Not Found'`; GitLab `'not_found'`.
- `details`: `{ resource: 'repository' | 'pull_request' | 'issue' | 'comment' | 'label', uid?: string }`
  — `uid` is the canonical uid that was not found, when the caller named one.
- Message: `repository "zhu181/nope" not found` / `pull request "zhu181/git-remote-bridge#12" not found`.
- **Not** used for a missing *remote* or *config* (those are §3.13–§3.16).

### 3.2 `AuthError`

The host rejected the credential: 401, or a 403 that explicitly says the credential is not
acceptable (GitLab `401`; GitHub `401 Bad credentials`).

- `status`: 401.
- `details`: `{ credentialSource?: string }` — e.g. `'env:GITHUB_TOKEN'`; the token value is never
  included. Present only when the failure is attributable to a resolved credential.
- Message: `authentication failed for host "github" (credential source: env:GITHUB_TOKEN)`.
- `retryable`: false. A bad token does not become good by retrying.

### 3.3 `PermissionError`

The credential is valid but lacks the right on this resource: 403 that is not a rate limit.

- `status`: 403.
- `details`: `{ requiredPermission?: string }` — the bridge's best guess, e.g. `'write:issues'` for
  GitHub, `'maintainer'` for GitLab. Omitted when unknown.
- Message: `permission denied by github on "zhu181/git-remote-bridge" (operation pullRequests.merge)`.

### 3.4 `RateLimitError`

The host refused the request for quota reasons.

- `status`: 429 (or 403 carrying rate-limit signals — see §5).
- `retryAfterMs`: the host's instruction, when it gave one (`Retry-After`, or
  `x-ratelimit-reset` / `ratelimit reset` computed against now).
- `details`: `{ limit?: number, remaining?: number, resetAt?: string }` — ISO 8601 for `resetAt`.
- `retryable`: **true** (a later attempt may succeed). This is the only class whose default is true
  apart from `HostUnavailableError`.
- Message: `rate limit exceeded on github (retry after 42s)`.
- Note: the transport already exhausted its own retry budget (`05-transport.md` §7) before this
  class is raised. `retryable` here means "the caller may retry later", not "the transport should
  retry now".

### 3.5 `ValidationError`

The request was rejected by the host as malformed, or the bridge rejected the arguments before
sending.

- `status`: 400 or 422 (absent when the bridge rejected the input locally).
- `details`: `{ fields?: Record<string, string> }` — field path → human message, e.g.
  `{ "title": "must not be empty", "base": "must be a branch of this repository" }`.
- `hostCode`: GitHub `'422 Validation Failed'` / GitLab `'invalid_request'`.
- Message: `invalid input for pullRequests.create: title must not be empty`.
- Local validation (bridge-side, e.g. a malformed `--account` value, an empty body) also uses this
  class with `status` absent — it is the same client mistake either way.

### 3.6 `CapabilityUnsupportedError`

The requested operation — or a required canonical field of it — is not supported by the host behind
this remote. Raised **before** any request is sent, per ADR candidate G
(`01-vocabulary-and-adrs.md`) and `04-provider-interface.md` §5.3 / §9.

The class shape is **fixed by `04-provider-interface.md` §9** and is repeated here verbatim so that
the two sections cannot drift:

```ts
export class CapabilityUnsupportedError extends BridgeError {
  readonly name = 'CapabilityUnsupportedError';
  /** The capability that is missing. */
  readonly capability: CapabilityId;
  /** The host that lacks it. */
  readonly host: HostId;
  /** Why it is missing. */
  readonly reason: 'unsupported' | 'disabled' | 'field';
  /** The canonical field at fault, when reason === 'field'. */
  readonly field?: string;
  /** Where the limitation applies: 'host' (always) or 'repository' (runtime). */
  readonly scope: 'host' | 'repository';
  /** The descriptor's note, repeated for a human reader. */
  readonly note?: string;
}
```

- `status`: absent. `host`: always present (the host that lacks the capability). `retryable`: false
  — retrying the same host will never help.
- `code`: `'unsupported_capability'`.
- `reason` values:
  - `'unsupported'` — the Host does not have the capability at all
    (e.g. `pullRequests.mergeRebase` on GitLab, `issues.lock` on GitLab).
  - `'disabled'` — the capability exists but the operation is destructive and
    `allowDestructive` is false (`04-provider-interface.md` §11 A9: `pullRequests.merge`,
    `repos.delete`, `labels.delete`, `comments.delete`).
  - `'field'` — a required canonical field cannot be represented on this Host
    (e.g. `CreateIssueInput.isInternal` on GitHub → `capability 'issues.internal'`,
    `field 'isInternal'`).
- `scope`: `'host'` for a static capability, `'repository'` for a repository-scoped feature that
  is off (`04-provider-interface.md` §5.2, e.g. issues disabled on a GitLab project).
- Message: `github does not support capability "issues.internal" (reason: field, field: isInternal)`.
- `note`: the capability descriptor's human note, e.g. `GitLab has no rebase merge.`

**Wire shape.** The class fields are surfaced on the wire as top-level keys of `error`:
`capability`, `capabilityReason` (`reason`), `capabilityScope` (`scope`), and — when present —
`details.field` and `details.note` (see §9.1).

### 3.7 `HostUnavailableError`

The host answered with a server-side failure (5xx) or was otherwise down.

- `status`: 500, 502, 503, 504 (the host's own status).
- `retryable`: **true**.
- `details`: `{ attempts: number }` — how many transport attempts were made.
- Message: `github is unavailable (status 503, 4 attempts)`.

### 3.8 `NetworkError`

The request never reached the host: DNS failure, connection refused/reset, TLS failure.

- `status`: absent.
- `details`: `{ code?: string }` — the socket code, e.g. `'ECONNRESET'`, `'ENOTFOUND'`,
  `'ERR_INVALID_URL'`.
- `retryable`: **true** when the socket code is in the transport's `retryErrorCodes`
  (`05-transport.md` §7.1); **false** for codes outside it (e.g. `ENOTFOUND`, `ERR_INVALID_URL`,
  `ECONNABORTED`). The class default is `true`; the constructor narrows it.
- Message: `network failure talking to gitlab: ECONNRESET`.

### 3.9 `TimeoutError`

The request exceeded the per-request timeout (default 30 000 ms, `05-transport.md` §10.1).

- `status`: absent.
- `details`: `{ timeoutMs: number }`.
- `retryable`: **false** — the transport deliberately does not retry timeouts
  (`05-transport.md` §7.3): the host may already have processed the request.
- Message: `request to github timed out after 30000ms`.
- HTTP status 504, CLI exit code 124 (`timeout(1)`).

### 3.10 `ConflictError`

The request conflicts with the current state of the resource.

- `status`: 409.
- `details`: `{ reason?: string }` — e.g. `'label_exists'`, `'branch_exists'`, `'pr_merged'`.
- Message: `conflict on "zhu181/git-remote-bridge" (label_exists)`.
- Host sources: GitHub 409, GitLab 409 (`{"message": "…already exists"}`).

### 3.11 `UpstreamError`

The host answered with something the bridge cannot classify, or with a body that is not valid JSON
where JSON was required (`05-transport.md` `kind: 'malformed'` / `'unknown'`).

- `status`: present when a response was received.
- `retryable`: false (the bridge does not know what to retry).
- Message: `unexpected response from gitlab (status 418)`.
- This class is the deliberate escape hatch of ADR candidate F; it should be rare.

### 3.12 `InternalError`

A bug in the bridge: an unexpected exception, an invariant violation, an unhandled rejection.

- `status`: absent. `host`/`remote`/`operation`: present when known.
- `details`: `{ cause?: string }` — the message of the underlying exception, never its stack.
- `retryable`: false.
- Message: `internal error in pullRequests.list`.
- The stack is logged (at `error` level) but never rendered to the user or sent over HTTP.

### 3.13 `ConfigNotFoundError`

`--config`/`GRB_CONFIG` named a file that does not exist. Absent **default** paths are not an
error (`03-remote-addressing.md` §2.1).

- `details`: `{ path: string }`.
- Message: `config file not found: /etc/grb/config.json`.
- HTTP 500 (server-side configuration problem), CLI exit 69.

### 3.14 `ConfigInvalidError`

The config file is unreadable, not JSON, has the wrong `version`, has an unknown key, or has an
invalid remote entry (`03-remote-addressing.md` §3, rules R1–R6).

- `details`: `{ path?: string, field?: string, reason: string }`.
- Message: `invalid config at remotes.gh-main.tokenKind: expected one of pat, fine-grained, oauth, job, installation`.
- HTTP 500, CLI exit 69.

### 3.15 `RemoteNotFoundError`

No configured remote matches the requested name/host/account (`03-remote-addressing.md` §8.1).

- `details`: `{ requested?: string, configured: string[] }`.
- Message: `remote "gh-main" not found (configured: gl-main)`.
- HTTP 404, CLI exit 64.

### 3.16 `AmbiguousRemoteError`

More than one candidate remote and no selector.

- `details`: `{ candidates: Array<{ name: string, host: HostId, account?: string }> }`.
- Message: `multiple remotes match; specify one with --remote: gh-main, gl-main`.
- HTTP 400, CLI exit 64.

### 3.17 `CredentialNotFoundError`

No credential source resolved for the selected remote (`03-remote-addressing.md` §6.2).

- `details`: `{ remote: string, sources: string[] }` — the sources that were tried, e.g.
  `['env:GITHUB_TOKEN', 'env:GRB_TOKEN', 'file:…']`.
- Message: `no credential for remote "gh-main": set GITHUB_TOKEN or add tokenEnv/tokenFile/token to the config`.
- HTTP 401, CLI exit 69.

### 3.18 `CredentialHostMismatchError`

The resolved credential's host differs from the remote's host (`03-remote-addressing.md` I2).

- `details`: `{ remote: string, remoteHost: HostId, credentialHost: HostId }`.
- Message: `credential host "gitlab" does not match remote host "github" for remote "gh-main"`.
- HTTP 500, CLI exit 69.

### 3.19 `RepoRefInvalidError`

The repository reference is malformed or unsupported (`03-remote-addressing.md` §4.2, P1/P4).

- `details`: `{ ref: string, reason: string }`.
- Message: `invalid repository reference "owner//repo": expected "owner/repo"`.
- HTTP 400, CLI exit 2.

### 3.20 `RepoHostMismatchError`

A URL-form reference names a different host than the selected remote (P3).

- `details`: `{ ref: string, refHost: string, remote: string, remoteHost: HostId }`.
- Message: `reference host "gitlab" does not match remote host "github" (hint: run with --remote gl-main)`.
- HTTP 400, CLI exit 2.

---

## 4. Class construction rules

### 4.1 Where each class is created

| Class | Created by |
|---|---|
| `NotFoundError`, `AuthError`, `PermissionError`, `RateLimitError`, `ValidationError`, `ConflictError`, `HostUnavailableError`, `UpstreamError` | `from-host.ts` / `from-transport.ts`, i.e. from a host response |
| `NetworkError`, `TimeoutError` | `from-transport.ts`, from a socket failure or a client-side timeout |
| `CapabilityUnsupportedError` | the Adapter's capability check, **before** the request is sent |
| `ValidationError` (local variant) | argument parsing / the bridge's own pre-flight checks, before the request is sent |
| `ConfigNotFoundError`, `ConfigInvalidError` | the config loader (`03-remote-addressing.md` §2) |
| `RemoteNotFoundError`, `AmbiguousRemoteError` | remote selection (`03-remote-addressing.md` §8.1) |
| `CredentialNotFoundError`, `CredentialHostMismatchError` | credential resolution (`03-remote-addressing.md` §6) |
| `RepoRefInvalidError`, `RepoHostMismatchError` | repository-reference parsing (`03-remote-addressing.md` §4) |
| `InternalError` | the top-level catch of each surface and of the core's dispatcher |

### 4.2 Adapters never throw host-native errors

An Adapter catches a `TransportError` and converts it. If an Adapter lets a `TransportError` escape,
the core's dispatcher converts it anyway, so a `TransportError` never reaches a client.

### 4.3 `from-transport.ts`

The single translation point. It replaces `05-transport.md` §8.3 (which was provisional).

```ts
export function fromTransportError(
  err: TransportError,
  context: { host: HostId; remote?: string; operation?: string },
): BridgeError;
```

| `TransportError.kind` | Class | Notes |
|---|---|---|
| `auth` | `AuthError` | |
| `forbidden` | `PermissionError` | |
| `not-found` | `NotFoundError` | |
| `validation` | `ValidationError` | |
| `conflict` | `ConflictError` | |
| `rate-limit` | `RateLimitError` | `retryAfterMs` copied; `details` filled from `rateLimit` |
| `server` | `HostUnavailableError` | `retryable: true`; **differs from `05` §8.3**, which mapped `server` to `UpstreamError` |
| `network` | `NetworkError` | `retryable` from the socket code (§4.9); **differs from `05` §8.3**, which mapped `network` to `UpstreamError` |
| `timeout` | `TimeoutError` | `details.timeoutMs` from the request's timeout |
| `malformed` | `UpstreamError` | |
| `unknown` | `UpstreamError` | |

### 4.4 `from-host.ts`

Adapters use a richer translation when the host's body carries more than the status does. The
adapter passes the parsed error body and the request context; `from-host.ts` picks the class.

```ts
export interface HostErrorInput {
  host: HostId;
  status: number;
  method: string;
  path: string;
  body?: unknown;          // parsed host error payload, if any
  rawText?: string;        // raw body text (redacted, truncated)
  requestId?: string;
  retryAfterMs?: number;
  rateLimit?: RateLimitState;
  operation?: string;
  remote?: string;
}
export function fromHostError(input: HostErrorInput): BridgeError;
```

### 4.5 `operation` and `remote` stamping

`host`, `remote`, and `operation` are stamped by the core at the point the operation is entered —
not by the adapter — so that every error a client sees carries them, whatever raised it. The core
wraps every Provider method in a dispatcher:

```ts
// packages/core/src/provider/dispatch.ts
async function dispatch<T>(op: string, fn: () => Promise<T>, ctx: CallContext): Promise<T>;
```

`dispatch` catches any non-`BridgeError` throwable and converts it to `InternalError`
(`details.cause` = the underlying message). It re-throws `BridgeError`s unchanged.

### 4.6 `hostCode` extraction

| Host | Source of `hostCode` |
|---|---|
| GitHub | `body.message` when it looks like a code (e.g. `'Not Found'`, `'Bad credentials'`, `'Resource not accessible by integration'`); otherwise `body.code`; otherwise absent. |
| GitLab | `body.error` (e.g. `'not_found'`, `'invalid_request'`); otherwise absent. |

`hostCode` is a **string**; a numeric host code is stringified.

### 4.7 `raw`

`raw` is the parsed host error body, already redacted by the transport (`05-transport.md` §9.3).
When the body was not JSON, `raw` is the truncated raw text (≤ 2048 chars). When there was no body
at all, `raw` is absent.

`raw` is **never** included in the human-readable CLI output and is included in the JSON output only
when the caller asks for it (`--json` always includes it; see §9.4).

### 4.8 `details` safety rule

`details` is client-safe by construction: it never contains a token, a header value, a URL with
credentials, or a raw body. It is built field by field by the class that raises it. `raw` is the
only place host data lives, and it is redacted.

### 4.9 `NetworkError.retryable`

```ts
const RETRIABLE_SOCKET_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
]);
```

Same list as `05-transport.md` §7.1 `retryErrorCodes`. A socket code in the set → `retryable: true`;
otherwise → `false` (e.g. `ENOTFOUND` means the host name does not exist; retrying will not help).

### 4.10 `CapabilityUnsupportedError` and the capability matrix

The Adapter declares its capabilities (ADR candidate G). Before executing an operation the
dispatcher asks the Adapter:

```ts
interface CapabilityCheck { supported: boolean; reason?: string }
```

If not supported → `CapabilityUnsupportedError` with `details.capability` = the capability id and
`details.operation` = the operation id. No HTTP request is made. The capability ids are the
operation ids of §6 plus their capability flags (e.g. `pullRequests.draft`,
`labels.create`, `pullRequests.merge`); the matrix itself is owned by issue #6.

---

## 5. Host signal → class translation

The authoritative table for adapters. `status` alone is sufficient for most rows; the body is
consulted only where a row says so.

| Host | Status | Body / header signal | Class |
|---|---|---|---|
| GitHub | 401 | any | `AuthError` |
| GitHub | 403 | message matches `/secondary rate limit/i`, or `retry-after` present with remaining `0` | `RateLimitError` |
| GitHub | 403 | message matches `/rate limit/i` (primary limit) | `RateLimitError` |
| GitHub | 403 | any other | `PermissionError` |
| GitHub | 404 | any | `NotFoundError` |
| GitHub | 409 | any | `ConflictError` |
| GitHub | 400 / 422 | any | `ValidationError` |
| GitHub | 429 | any | `RateLimitError` |
| GitHub | 5xx | any | `HostUnavailableError` |
| GitHub | other 4xx / 2xx-with-error-body | — | `UpstreamError` |
| GitLab | 401 | any | `AuthError` |
| GitLab | 403 | any (GitLab does not use 403 for rate limits) | `PermissionError` |
| GitLab | 404 | any | `NotFoundError` |
| GitLab | 409 | any | `ConflictError` |
| GitLab | 400 | any | `ValidationError` |
| GitLab | 429 | any | `RateLimitError` |
| GitLab | 5xx | any | `HostUnavailableError` |
| GitLab | other 4xx / 2xx-with-error-body | — | `UpstreamError` |
| either | — | socket error | `NetworkError` (§4.9) |
| either | — | client-side timeout | `TimeoutError` |

Rules that resolve the ambiguous cases:

- **R1 — GitHub 404 for a hidden private repository is `NotFoundError`, not `PermissionError`.**
  The host deliberately does not reveal existence; the bridge must not guess.
- **R2 — A 403 that carries rate-limit signals is `RateLimitError`, even if the body also says
  "forbidden"** (GitHub's secondary-rate-limit body contains the word "rate limit").
- **R3 — GitLab's `429` is the only rate-limit signal.** GitLab returns 403 for permission
  problems; there is no secondary-rate-limit detection needed.
- **R4 — A 2xx response whose body fails to parse where JSON was required is `UpstreamError`**
  (the transport's `malformed` kind).
- **R5 — `ValidationError.details.fields` is populated from the host's validation payload**:
  GitHub `errors[].field` + `errors[].message`; GitLab `error_description` / `message[].field`.

---

## 6. Per-operation error matrix

**Every Provider operation names the classes it can throw.** An operation may throw any of the
common classes plus the classes in its row; the "common" column applies to every row.

Common to **every** operation (plus the two addressing families of §3.13–§3.20):

- `ValidationError` (local, e.g. a bad argument)
- `CapabilityUnsupportedError` (the operation is not supported by this host)
- `AuthError`, `PermissionError`, `RateLimitError`
- `NotFoundError` (the repository the operation addresses does not exist)
- `HostUnavailableError`, `NetworkError`, `TimeoutError`, `UpstreamError`
- `InternalError`

### 6.1 Operation ids

The operation ids are the stable names used in `error.operation`. They follow the dotted
`provider.group.method` form and are **the same names** the Provider interface and the capability
ids use in `04-provider-interface.md` (§4 and §5), so a capability id and an operation id are
spelled the same way when they name the same thing.

The Provider of `04-provider-interface.md` §4 is the authority for the surface; this section
re-lists it only to name its errors. `Provider` (`04` §4) exposes `repos`, `pullRequests`,
`issues`, `comments`, `labels`, plus the three provider-level calls `capabilities()`,
`repositoryCapabilities(repo)` and `rateLimit()`.

| Operation id | Provider member (`04` §4) | Signature | Extra classes beyond the common set |
|---|---|---|---|
| `repos.get` | `repos.get` | `get(repo: string): Promise<Repo>` | — |
| `repos.list` | `repos.list` | `list(options?: RepoListOptions): Promise<Page<Repo>>` | — |
| `repos.create` | `repos.create` | `create(input: CreateRepoInput): Promise<Repo>` | `ConflictError` (name already taken), `ValidationError` (invalid name / visibility) |
| `repos.update` | `repos.update` | `update(repo: string, input: UpdateRepoInput): Promise<Repo>` | — |
| `repos.archive` | `repos.archive` | `archive(repo: string): Promise<Repo>` | `ConflictError` (already archived) |
| `repos.unarchive` | `repos.unarchive` | `unarchive(repo: string): Promise<Repo>` | `ConflictError` (not archived) |
| `repos.delete` | `repos.delete` | `delete(repo: string): Promise<void>` | `CapabilityUnsupportedError` (`reason: 'disabled'` without `allowDestructive`), `PermissionError` (GitLab Maintainer) |
| `repos.readme` | `repos.readme` | `readme(repo: string): Promise<RepoReadme>` | `CapabilityUnsupportedError` (`reason: 'unsupported'` on GitLab, `04` §6), `NotFoundError` (the repository has no README at any of the host's candidate paths) |
| `pullRequests.get` | `pullRequests.get` | `get(repo: string, number: number): Promise<PullRequest>` | — |
| `pullRequests.list` | `pullRequests.list` | `list(repo: string, options?): Promise<Page<PullRequest>>` | — |
| `pullRequests.create` | `pullRequests.create` | `create(repo: string, input): Promise<PullRequest>` | `ConflictError` (source branch equals target), `ValidationError` (title empty / unknown branch) |
| `pullRequests.update` | `pullRequests.update` | `update(repo: string, number: number, input): Promise<PullRequest>` | `ValidationError` (unknown branch) |
| `pullRequests.merge` | `pullRequests.merge` | `merge(repo: string, number: number, input?): Promise<PullRequest>` | `ConflictError` (already merged, not mergeable, branch protection), `CapabilityUnsupportedError` (`reason: 'disabled'` without `allowDestructive`; `reason: 'unsupported'` for `mergeRebase` on GitLab) |
| `pullRequests.close` | `pullRequests.close` | `close(repo: string, number: number): Promise<PullRequest>` | `ConflictError` (already closed) |
| `pullRequests.reopen` | `pullRequests.reopen` | `reopen(repo: string, number: number): Promise<PullRequest>` | `ConflictError` (already open) |
| `pullRequests.requestReviewers` | `pullRequests.requestReviewers` | `(repo, number, reviewers: ActorSelector[]): Promise<PullRequest>` | `ValidationError` (unknown account) |
| `pullRequests.setLabels` | `pullRequests.setLabels` | `(repo, number, labels: LabelSelector[]): Promise<PullRequest>` | `ValidationError` (unknown label) |
| `pullRequests.setAssignees` | `pullRequests.setAssignees` | `(repo, number, assignees: ActorSelector[]): Promise<PullRequest>` | `ValidationError` (unknown account) |
| `pullRequests.setMilestone` | `pullRequests.setMilestone` | `(repo, number, milestone: MilestoneSelector \| null): Promise<PullRequest>` | `ValidationError` (unknown milestone) |
| `issues.get` | `issues.get` | `get(repo: string, number: number): Promise<Issue>` | — |
| `issues.list` | `issues.list` | `list(repo: string, options?): Promise<Page<Issue>>` | — |
| `issues.create` | `issues.create` | `create(repo: string, input): Promise<Issue>` | `ValidationError` (title empty), `ConflictError` (duplicate marker) |
| `issues.update` | `issues.update` | `update(repo: string, number: number, input): Promise<Issue>` | `ValidationError` (unknown label / milestone / account) |
| `issues.close` | `issues.close` | `close(repo: string, number: number, reason?): Promise<Issue>` | `ConflictError` (already closed) |
| `issues.reopen` | `issues.reopen` | `reopen(repo: string, number: number): Promise<Issue>` | `ConflictError` (already open) |
| `issues.lock` | `issues.lock` | `lock(repo: string, number: number, locked: boolean): Promise<Issue>` | `CapabilityUnsupportedError` (GitLab has no set-lock API, `04` §6) |
| `issues.transfer` | `issues.transfer` | `transfer(repo: string, number: number, toRepo: string): Promise<Issue>` | `ValidationError` (target repository does not exist), `ConflictError` (target not permitted), `CapabilityUnsupportedError` (cross-namespace transfer on GitLab) |
| `issues.setLabels` | `issues.setLabels` | `(repo, number, labels: LabelSelector[]): Promise<Issue>` | `ValidationError` (unknown label) |
| `issues.setAssignees` | `issues.setAssignees` | `(repo, number, assignees: ActorSelector[]): Promise<Issue>` | `ValidationError` (unknown account) |
| `issues.setMilestone` | `issues.setMilestone` | `(repo, number, milestone: MilestoneSelector \| null): Promise<Issue>` | `ValidationError` (unknown milestone) |
| `comments.list` | `comments.list` | `list(repo: string, parent: ItemRef): Promise<Page<Comment>>` | — |
| `comments.get` | `comments.get` | `get(repo: string, commentId: string): Promise<Comment>` | — |
| `comments.create` | `comments.create` | `create(repo: string, parent: ItemRef, input): Promise<Comment>` | `ValidationError` (empty body), `ConflictError` (parent locked / discussion closed), `CapabilityUnsupportedError` (`comments.internal` on GitHub) |
| `comments.update` | `comments.update` | `update(repo: string, commentId: string, input): Promise<Comment>` | `ValidationError` (empty body) |
| `comments.delete` | `comments.delete` | `delete(repo: string, commentId: string): Promise<void>` | `CapabilityUnsupportedError` (`reason: 'disabled'` without `allowDestructive`) |
| `labels.list` | `labels.list` | `list(repo: string): Promise<Page<Label>>` | — |
| `labels.get` | `labels.get` | `get(repo: string, label: LabelSelector): Promise<Label>` | — |
| `labels.create` | `labels.create` | `create(repo: string, input): Promise<Label>` | `ConflictError` (label already exists), `ValidationError` (invalid color) |
| `labels.update` | `labels.update` | `update(repo: string, label: LabelSelector, input): Promise<Label>` | `ValidationError` (invalid color) |
| `labels.delete` | `labels.delete` | `delete(repo: string, label: LabelSelector): Promise<void>` | `CapabilityUnsupportedError` (`reason: 'disabled'` without `allowDestructive`) |
| `provider.capabilities` | `capabilities()` | `capabilities(): ProviderCapabilities` | — (local, synchronous, no I/O) |
| `provider.repositoryCapabilities` | `repositoryCapabilities()` | `repositoryCapabilities(repo: string): Promise<RepositoryCapabilities>` | `NotFoundError` (the repository does not exist) |
| `provider.rateLimit` | `rateLimit()` | `rateLimit(): RateLimitState` | — (local, synchronous, no I/O) |

`ListOptions` is `{ cursor?: string, limit?: number, state?: 'open' | 'closed' | 'all' }` — the
cursor is opaque (`01-vocabulary-and-adrs.md` §1.4). The exact option shapes are `04`'s
(`RepoListOptions`, `PullRequestListOptions`, `IssueListOptions`); the error contract does not
depend on them.

**Divergence note.** `04-provider-interface.md` §4 binds one Provider to one Remote, so its
operations take **no** remote parameter (`04` §11 assumption A1). The `remote` field of the error
is therefore always the Provider's remote, and no operation id needs a remote qualifier.

### 6.2 Operation → class matrix (complete)

`C` = the common set of §6. An em dash means the class is **impossible** for that operation.

| Operation | NotFound | Auth | Permission | RateLimit | InvalidInput | Capability | HostUnavailable | Network | Timeout | Conflict | Upstream | Internal |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `repos.get` | C | C | C | C | C | C | C | C | C | — | C | C |
| `repos.list` | — | C | C | C | C | C | C | C | C | — | C | C |
| `repos.create` | — | C | C | C | C | C | C | C | C | C | C | C |
| `repos.update` | C | C | C | C | C | C | C | C | C | — | C | C |
| `repos.archive` | C | C | C | C | C | C | C | C | C | C | C | C |
| `repos.unarchive` | C | C | C | C | C | C | C | C | C | C | C | C |
| `repos.delete` | C | C | C | C | C | C | C | C | C | — | C | C |
| `repos.readme` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.get` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.list` | — | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.create` | C | C | C | C | C | C | C | C | C | C | C | C |
| `pullRequests.update` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.merge` | C | C | C | C | C | C | C | C | C | C | C | C |
| `pullRequests.close` | C | C | C | C | C | C | C | C | C | C | C | C |
| `pullRequests.reopen` | C | C | C | C | C | C | C | C | C | C | C | C |
| `pullRequests.requestReviewers` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.setLabels` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.setAssignees` | C | C | C | C | C | C | C | C | C | — | C | C |
| `pullRequests.setMilestone` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.get` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.list` | — | C | C | C | C | C | C | C | C | — | C | C |
| `issues.create` | C | C | C | C | C | C | C | C | C | C | C | C |
| `issues.update` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.close` | C | C | C | C | C | C | C | C | C | C | C | C |
| `issues.reopen` | C | C | C | C | C | C | C | C | C | C | C | C |
| `issues.lock` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.transfer` | C | C | C | C | C | C | C | C | C | C | C | C |
| `issues.setLabels` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.setAssignees` | C | C | C | C | C | C | C | C | C | — | C | C |
| `issues.setMilestone` | C | C | C | C | C | C | C | C | C | — | C | C |
| `comments.list` | C | C | C | C | C | C | C | C | C | — | C | C |
| `comments.get` | C | C | C | C | C | C | C | C | C | — | C | C |
| `comments.create` | C | C | C | C | C | C | C | C | C | C | C | C |
| `comments.update` | C | C | C | C | C | C | C | C | C | — | C | C |
| `comments.delete` | C | C | C | C | C | C | C | C | C | — | C | C |
| `labels.list` | C | C | C | C | C | C | C | C | C | — | C | C |
| `labels.get` | C | C | C | C | C | C | C | C | C | — | C | C |
| `labels.create` | C | C | C | C | C | C | C | C | C | C | C | C |
| `labels.update` | C | C | C | C | C | C | C | C | C | — | C | C |
| `labels.delete` | C | C | C | C | C | C | C | C | C | — | C | C |
| `provider.capabilities` | — | — | — | — | C | — | — | — | — | — | — | C |
| `provider.repositoryCapabilities` | C | C | C | C | C | C | C | C | C | — | C | C |
| `provider.rateLimit` | — | — | — | — | C | — | — | — | — | — | — | C |

Notes on the matrix:

- **`NotFoundError`** applies to every operation that addresses one resource. It does **not**
  apply to `repos.list` and `issues.list` (they list what the credential can see; an empty page is
  the answer) and not to `repos.create` (the repository does not exist yet).
- **`ConflictError`** is only possible where the host can report a state conflict: creating a
  repository or a label that already exists, merging an unmergeable pull request, archiving an
  already-archived repository, closing an already-closed issue, creating an issue with a duplicate
  marker, commenting on a locked discussion.
- **`CapabilityUnsupportedError`** is in the common set because *any* operation may be refused by
  the capability matrix (`04` §6) — as `reason: 'unsupported'` (the host lacks it), `reason:
  'disabled'` (a destructive operation without `allowDestructive`), or `reason: 'field'` (a
  required canonical field the host cannot represent). The specific rows above name the
  capabilities that are known to be refused.
- **`ValidationError`** is in the common set because any operation may be refused locally by the
  bridge's argument checks, and by the host with 400/422.
- **`provider.capabilities` and `provider.rateLimit`** are local, synchronous reads: they can only
  fail with `ValidationError` (bad arguments) or `InternalError`.
- **`provider.repositoryCapabilities`** makes one request, so it carries the full host-side set.

### 6.3 Which class wins when several apply

Applied in this order — the first match wins:

1. A bridge-side failure (capability, validation, addressing, config) — the request was never sent.
2. `NetworkError` / `TimeoutError` — no response was received.
3. The status/signal table of §5.

---

## 7. The CLI surface

The CLI binary is `grb` (`03-remote-addressing.md` A8).

### 7.1 Rendering

Errors are written to **stderr**. stdout carries only successful output.

Text form (default, no `--json`):

```
grb: not_found: repository "zhu181/nope" not found on github
  host: github
  remote: gh-main
  operation: repos.get
  status: 404
  retryable: no
```

Rules:

- **T1** The first line is always `grb: <code>: <message>`.
- **T2** The context lines appear in a fixed order: `host`, `remote`, `operation`, `status`,
  `hostCode`, `retryable`, then `hint` if the class has one. Absent fields are omitted entirely —
  a line is never printed with an empty value.
- **T3** `raw` is **never** printed in text mode. `details` is printed only for the classes where
  it is the actionable content: `ValidationError` prints one `  <field>: <message>` line per
  field; `CapabilityUnsupportedError` prints `  capability: <id>`; `AmbiguousRemoteError` prints one
  `  candidate: <name> (<host>, <account>)` line per candidate; `RemoteNotFoundError` prints
  `  configured: <name>` lines.
- **T4** `hint` is a single actionable line. It exists for:
  - `AuthError`: `hint: check the token for remote "gh-main" (GITHUB_TOKEN)`
  - `PermissionError`: `hint: the credential lacks write access to this resource`
  - `RateLimitError`: `hint: retry after 42s`
  - `RepoHostMismatchError`: `hint: run with --remote gl-main`
  - `RemoteNotFoundError` / `AmbiguousRemoteError`: `hint: run "grb remote list"`
  - `CapabilityUnsupportedError`: `hint: see "grb capabilities" for what this host supports`
- **T5** `InternalError` prints `grb: internal_error: internal error in <operation>` and **no**
  stack trace. The stack goes to the log at `error` level (`05-transport.md` §9.1).
- **T6** Nothing secret is printed: no token, no header value, no unredacted URL
  (`05-transport.md` §9.3).

JSON form (`--json`, on failure): the envelope of §9 written to **stderr**, one object, newline
terminated. stdout stays empty on failure.

### 7.2 CLI exit codes

Complete table. `0` is success.

| Exit | Meaning | Classes |
|---|---|---|
| 0 | success | — |
| 1 | unexpected internal error | `InternalError` |
| 2 | invalid input | `ValidationError`, `RepoRefInvalidError`, `RepoHostMismatchError` |
| 3 | conflict | `ConflictError` |
| 4 | not found | `NotFoundError` |
| 64 | usage / addressing error | `RemoteNotFoundError`, `AmbiguousRemoteError` |
| 69 | configuration or credential error | `ConfigNotFoundError`, `ConfigInvalidError`, `CredentialNotFoundError`, `CredentialHostMismatchError` |
| 70 | upstream failure | `HostUnavailableError`, `NetworkError`, `UpstreamError` |
| 75 | rate limited | `RateLimitError` |
| 77 | authentication / authorization failure | `AuthError`, `PermissionError` |
| 78 | unsupported capability | `CapabilityUnsupportedError` |
| 124 | timeout | `TimeoutError` |

Notes:

- The exit code is a pure function of the class (§7.2 table ↔ §8.2 table ↔ §3 catalogue).
- Exit codes 2, 3, 4, 75, 77, 70, 124 match the provisional values proposed in
  `05-transport.md` §8.3 exactly.
- **Divergence from `03-remote-addressing.md` §5:** that section's footnote suggested "exit code 2
  for configuration errors, 3 for authentication errors". This section fixes 2 = invalid input and
  77 = authentication/authorization, so that exit 2 stays meaningful for bad arguments
  (`05-transport.md` already reserves 2 for validation). Configuration and addressing errors get
  69 / 64. `03-remote-addressing.md` §11 explicitly defers the table to this section.
- Exit code 124 is `timeout(1)`'s convention, kept because `TimeoutError` is the one class whose
  "did the host act?" answer is unknown.
- The CLI never exits 0 on failure and never exits non-zero on success.

### 7.3 Exit code ↔ class ↔ HTTP status cross-table

| Class | `code` | CLI exit | HTTP status |
|---|---|---|---|
| `InternalError` | `internal_error` | 1 | 500 |
| `ValidationError` | `invalid_input` | 2 | 400 |
| `RepoRefInvalidError` | `repo_ref_invalid` | 2 | 400 |
| `RepoHostMismatchError` | `repo_host_mismatch` | 2 | 400 |
| `ConflictError` | `conflict` | 3 | 409 |
| `NotFoundError` | `not_found` | 4 | 404 |
| `RemoteNotFoundError` | `remote_not_found` | 64 | 404 |
| `AmbiguousRemoteError` | `remote_ambiguous` | 64 | 400 |
| `ConfigNotFoundError` | `config_not_found` | 69 | 500 |
| `ConfigInvalidError` | `config_invalid` | 69 | 500 |
| `CredentialNotFoundError` | `credential_not_found` | 69 | 401 |
| `CredentialHostMismatchError` | `credential_host_mismatch` | 69 | 500 |
| `HostUnavailableError` | `host_unavailable` | 70 | 502 |
| `NetworkError` | `network_error` | 70 | 502 |
| `UpstreamError` | `upstream_error` | 70 | 502 |
| `RateLimitError` | `rate_limited` | 75 | 429 |
| `AuthError` | `auth_failed` | 77 | 401 |
| `PermissionError` | `permission_denied` | 77 | 403 |
| `CapabilityUnsupportedError` | `unsupported_capability` | 78 | 501 |
| `TimeoutError` | `timeout` | 124 | 504 |

---

## 8. The HTTP server surface

The server (`packages/server`) wraps the core in-process and holds no domain logic
(ADR candidate J). It converts a `BridgeError` into a status + body and nothing else.

### 8.1 HTTP status mapping

Identical in value to §7.3's HTTP column. Rules:

- **S1** The status is a pure function of the class. The server never inspects `status` (the host's
  status) to choose its own — the host status survives in the body as `error.status`.
- **S2** `RateLimitError` sets a `Retry-After` response header when `retryAfterMs` is present:
  `Retry-After: <ceil(retryAfterMs/1000)>` (seconds, integer).
- **S3** The server sets `X-GitRemote-Error-Code: <error.code>` on every error response, so a
  client can branch without parsing the body.
- **S4** The server sets `X-GitRemote-Request-Id: <request id>` (its own request id) on every
  response. The **host's** request id (GitHub `x-github-request-id`, GitLab `x-request-id`) is
  exposed as `error.details.hostRequestId` when present.
- **S5** `InternalError` responses carry no detail beyond the message and `code`; the cause stays
  in the server log.
- **S6** 5xx responses from the server itself (bad JSON body, unknown route, method not allowed)
  are **not** `BridgeError`s and use a separate minimal body:
  `{ "error": { "code": "bad_request" | "not_found" | "method_not_allowed", "message": "..." } }`.
  These codes are **not** part of the `ErrorCode` union and never appear from the core.

### 8.2 HTTP status table (by class)

| Class | HTTP status | Response `error.code` |
|---|---|---|
| `ValidationError` | 400 | `invalid_input` |
| `RepoRefInvalidError` | 400 | `repo_ref_invalid` |
| `RepoHostMismatchError` | 400 | `repo_host_mismatch` |
| `AmbiguousRemoteError` | 400 | `remote_ambiguous` |
| `AuthError` | 401 | `auth_failed` |
| `CredentialNotFoundError` | 401 | `credential_not_found` |
| `PermissionError` | 403 | `permission_denied` |
| `NotFoundError` | 404 | `not_found` |
| `RemoteNotFoundError` | 404 | `remote_not_found` |
| `ConflictError` | 409 | `conflict` |
| `RateLimitError` | 429 | `rate_limited` |
| `ConfigNotFoundError` | 500 | `config_not_found` |
| `ConfigInvalidError` | 500 | `config_invalid` |
| `CredentialHostMismatchError` | 500 | `credential_host_mismatch` |
| `InternalError` | 500 | `internal_error` |
| `CapabilityUnsupportedError` | 501 | `unsupported_capability` |
| `HostUnavailableError` | 502 | `host_unavailable` |
| `NetworkError` | 502 | `network_error` |
| `UpstreamError` | 502 | `upstream_error` |
| `TimeoutError` | 504 | `timeout` |

### 8.3 HTTP routes

Error rendering is independent of the route. The routes the server exposes follow the canonical
operations of §6 (issue #9 / the Provider section may adjust the exact paths; the error contract
does not change). The route shape is owned by `08-http-api.md` §7, which serves every path under the `/v1`
prefix of `08-http-api.md` §2. The list below is a **subset** kept here to make the point that
error rendering does not depend on the route or the HTTP method:

```
GET    /v1/repos/{owner}/{repo}
GET    /v1/repos
GET    /v1/repos/{owner}/{repo}/pulls
GET    /v1/repos/{owner}/{repo}/pulls/{number}
POST   /v1/repos/{owner}/{repo}/pulls
POST   /v1/repos/{owner}/{repo}/pulls/{number}/merge
GET    /v1/repos/{owner}/{repo}/issues
GET    /v1/repos/{owner}/{repo}/issues/{number}
POST   /v1/repos/{owner}/{repo}/issues
PATCH  /v1/repos/{owner}/{repo}/issues/{number}
GET    /v1/repos/{owner}/{repo}/issues/{number}/comments
POST   /v1/repos/{owner}/{repo}/issues/{number}/comments
GET    /v1/repos/{owner}/{repo}/labels
POST   /v1/repos/{owner}/{repo}/labels
GET    /v1/capabilities
GET    /v1/rate-limit
```

Path parameters are canonical: `{number}` is the canonical `number` (GitHub shares the issue/PR
number space, GitLab does not — `02-canonical-model.md` note N1), and the canonical Pull Request
selector on GitHub is unambiguous by route.

---

## 9. The JSON wire shape

### 9.1 `ErrorPayload`

```ts
export interface ErrorPayload {
  /** Stable machine-readable code. Always present. */
  code: ErrorCode;
  /** The TypeScript class name, for humans reading logs. Always present. */
  class: string;
  /** Human message, already interpolated. Always present. */
  message: string;
  /** Host the failure happened on. Absent for pre-request failures. */
  host?: HostId;
  /** Remote name. Absent for config-level failures. */
  remote?: string;
  /** Provider operation id. Absent for config-level failures. */
  operation?: string;
  /** HTTP status the host returned. Absent when no response was received. */
  status?: number;
  /** Host-native error identifier. Absent when the host sent none. */
  hostCode?: string;
  /** True when retrying the same request could plausibly succeed. Always present. */
  retryable: boolean;
  /** Milliseconds to wait before retrying. Present only on 'rate_limited' when the host said. */
  retryAfterMs?: number;
  /** Redacted host error payload. Present only when the host sent a body. */
  raw?: unknown;
  /** Client-safe structured detail. Present only when the class has some. */
  details?: Record<string, unknown>;
}
```

The wire envelope:

```ts
export interface ErrorEnvelope {
  error: ErrorPayload;
}
```

### 9.2 The envelope

```json
{
  "error": {
    "code": "not_found",
    "class": "NotFoundError",
    "message": "repository \"zhu181/nope\" not found on github",
    "host": "github",
    "remote": "gh-main",
    "operation": "repos.get",
    "status": 404,
    "hostCode": "Not Found",
    "retryable": false,
    "details": { "resource": "repository", "uid": "zhu181/nope" }
  }
}
```

A rate-limit error:

```json
{
  "error": {
    "code": "rate_limited",
    "class": "RateLimitError",
    "message": "rate limit exceeded on github (retry after 42s)",
    "host": "github",
    "remote": "gh-main",
    "operation": "issues.list",
    "status": 429,
    "hostCode": "API rate limit exceeded",
    "retryable": true,
    "retryAfterMs": 42000,
    "details": { "limit": 5000, "remaining": 0, "resetAt": "2026-11-29T16:00:00.000Z" }
  }
}
```

A local validation error (no host request was made):

```json
{
  "error": {
    "code": "invalid_input",
    "class": "ValidationError",
    "message": "invalid input for pullRequests.create: title must not be empty",
    "operation": "pullRequests.create",
    "retryable": false,
    "details": { "fields": { "title": "must not be empty" } }
  }
}
```

### 9.3 Field rules on the wire

- **W1** `code` and `class` and `message` and `retryable` are **always** present.
- **W2** Optional fields are **omitted**, never emitted as `null`. A consumer distinguishes
  "absent" from "present" by key presence.
- **W3** `raw` is present only when the host sent a body. It is the redacted host payload
  (`05-transport.md` §9.3), truncated to 2048 characters when it was text.
- **W4** `details` is present only when the class has client-safe structured facts. Its keys are
  per-class and listed in §3.
- **W5** `retryAfterMs` is a number of milliseconds (not seconds).
- **W6** `details.resetAt` is an ISO 8601 UTC string (`IsoDateTime`, `02-canonical-model.md` §2.1).
- **W7** The envelope key is always `error` (singular). Success bodies never use it.

### 9.4 The same shape on every surface

| Surface | Where the shape appears |
|---|---|
| SDK | `err.toPayload()` returns the `ErrorPayload`; `toErrorPayload(err)` (exported from core) returns the whole `ErrorEnvelope` for any throwable |
| CLI (`--json`) | the envelope, written to **stderr**, on failure |
| HTTP server | the envelope, as the response body, with the status of §8.2 |

So a client sees one shape wherever it looks. `toErrorPayload` on a non-`BridgeError` throwable
returns `{ code: 'internal_error', class: 'Error', message: String(err?.message ?? err),
retryable: false }` — the SDK never leaks a foreign exception.

### 9.5 The SDK contract

```ts
// thrown by every SDK call
try {
  await bridge.pullRequests.get('zhu181/git-remote-bridge', 12);
} catch (err) {
  if (err instanceof NotFoundError) {
    // err.code === 'not_found', err.retryable === false, err.status === 404
  }
}
```

- The SDK **throws**; it never returns a result object with an `error` field (ADR candidate F,
  rejected alternative (d)).
- Every SDK error is a `BridgeError`; a foreign exception is converted by the SDK's dispatcher to
  `InternalError` before it reaches the caller.
- `err instanceof X` and `err.code === '…'` are equivalent checks; both are supported.

---

## 10. Retry guidance for clients

| Class | `retryable` | Client guidance |
|---|---|---|
| `RateLimitError` | true | Wait `retryAfterMs` (or the `resetAt` in `details`), then retry. |
| `HostUnavailableError` | true | Retry with backoff; the host is down. |
| `NetworkError` | true iff the socket code is retriable | Retry with backoff; `ENOTFOUND`/`ERR_INVALID_URL` will never succeed. |
| `TimeoutError` | false | Do not blindly retry a non-idempotent operation: the host may have applied it. |
| `AuthError` | false | Fix the credential. |
| `PermissionError` | false | Fix the token's scope. |
| `NotFoundError` | false | The resource is not there. |
| `ValidationError` | false | Fix the input. |
| `ConflictError` | false | Re-read the resource and decide. |
| `CapabilityUnsupportedError` | false | Use a different host or operation. |
| `UpstreamError` | false | Report it; the bridge cannot classify the response. |
| `InternalError` | false | Report it; it is a bug. |
| addressing/config classes | false | Fix the local setup. |

The bridge itself retries only inside the transport (`05-transport.md` §7). A client-level retry is
a separate decision, made on `retryable` plus the operation's idempotency.

---

## 11. Behavioural test matrix

Rows are tests an implementer writes.

| # | Scenario | Expected |
|---|---|---|
| 1 | GitHub 404 on `repos.get` | `NotFoundError`, `code 'not_found'`, `status 404`, `hostCode 'Not Found'`, `retryable false` |
| 2 | GitHub 401 | `AuthError`, exit 77, HTTP 401 |
| 3 | GitHub 403 without rate-limit signals | `PermissionError`, exit 77, HTTP 403 |
| 4 | GitHub 403 with body "secondary rate limit" | `RateLimitError`, `retryable true`, HTTP 429 |
| 5 | GitHub 429 with `retry-after: 2` | `RateLimitError`, `retryAfterMs 2000` |
| 6 | GitLab 403 | `PermissionError` (never `RateLimitError`) |
| 7 | GitLab 409 | `ConflictError`, exit 3, HTTP 409 |
| 8 | GitHub 422 | `ValidationError`, `details.fields` populated from `errors[]` |
| 9 | GitHub 503 after 4 transport attempts | `HostUnavailableError`, `retryable true`, `details.attempts 4` |
| 10 | Socket `ECONNRESET` after retries | `NetworkError`, `details.code 'ECONNRESET'`, `retryable true` |
| 11 | Socket `ENOTFOUND` | `NetworkError`, `retryable false` |
| 12 | Client timeout | `TimeoutError`, `details.timeoutMs 30000`, exit 124, HTTP 504 |
| 13 | Non-JSON body on a JSON endpoint | `UpstreamError`, `status` present, `raw` = truncated text |
| 14 | Adapter capability check fails | `CapabilityUnsupportedError`, **no HTTP request recorded** |
| 15 | Unknown remote name | `RemoteNotFoundError`, exit 64, HTTP 404, `details.configured` lists names |
| 16 | Two remotes match a host filter | `AmbiguousRemoteError`, `details.candidates` has both |
| 17 | Missing token env var | `CredentialNotFoundError`, exit 69, HTTP 401 |
| 18 | Credential host ≠ remote host | `CredentialHostMismatchError`, exit 69, HTTP 500 |
| 19 | Malformed repo reference | `RepoRefInvalidError`, exit 2, HTTP 400 |
| 20 | URL reference host ≠ remote host | `RepoHostMismatchError`, exit 2, HTTP 400, `hint` names the other remote |
| 21 | CLI failure without `--json` | stderr `grb: not_found: …` + context lines; stdout empty; exit 4 |
| 22 | CLI failure with `--json` | stderr is the JSON envelope; stdout empty; exit 4 |
| 23 | HTTP failure | body is the envelope; `X-GitRemote-Error-Code` header matches `error.code`; status per §8.2 |
| 24 | HTTP rate-limit failure | `Retry-After: 42` header present |
| 25 | `toErrorPayload(new Error('boom'))` | `{ code: 'internal_error', class: 'Error', message: 'boom', retryable: false }` |
| 26 | `raw` contains a token field | the value is `<redacted>` in the payload (`05-transport.md` §9.3) |
| 27 | A thrown plain `Error` inside an operation | reaches the client as `InternalError` with `details.cause` |
| 28 | Every class in §3 has an entry in the exit-code table and the HTTP table | asserted by a table-driven test over the exported class list |

---

## 12. Assumptions

1. **Provider operation ids.** Issue #6 (Provider interface) has not been written yet. This section
   fixes the operation ids of §6.1 as the canonical names for `error.operation` and states the
   expected Provider signatures; if #6 adopts different names, §6.1 and the §6.2 matrix must be
   updated in the same change. The **classes** do not depend on the ids.
2. **`05-transport.md` §8.3 agrees with this section.** `server` →
   `HostUnavailableError` and `network` → `NetworkError`; the transport's own table was aligned
   while assembling `docs/spec/v1.md` (issue #12). The class names `AuthError`,
   `PermissionError`, `NotFoundError`, `ValidationError`, `ConflictError`, `RateLimitError`,
   `TimeoutError`, `UpstreamError`, and all exit codes / HTTP statuses for them are unchanged,
   so the transport's assumptions still hold. `05-transport.md` §13 assumption 4 defers this
   table to this section.
3. **`03-remote-addressing.md` §5 footnote** now points at this section: 2 is reserved for
   invalid input, 69 for configuration and credential errors, 64 for addressing errors, and 77
   for authentication, so that the codes stay distinguishable by script. That section's §11
   defers the table to this section.
4. **CLI name.** `grb` (`03-remote-addressing.md` A8). The rate-limit state is printed by
   `grb remote rate-limit <name>` (`07-cli.md` §3.1); `05-transport.md` §6.1 names the same
   command, so no long-form spelling of the CLI exists.
5. **`RateLimitError.retryable` is true** even though the transport has already exhausted its
   retry budget. The flag means "a later attempt may succeed".
6. **Configuration errors map to HTTP 500** in the server, because they are the server's own
   misconfiguration, not the client's request. `RemoteNotFoundError` maps to 404 because the
   client named a remote that does not exist.
7. **`raw` is present only when the host sent a body.** A host that answers 403 with an empty body
   yields an error with no `raw` key.
8. **`details` keys are per-class** and listed in §3; they are part of the contract for the
   classes that have them and may be extended (never renamed) for the classes that do not.
9. **JSON envelopes omit absent fields** rather than emitting `null` (rule W2), so consumers test
   key presence.
10. **`ErrorCode` is closed.** Adding a class is a breaking change; the HTTP server's own
    non-core errors (§8.1 S6) deliberately use codes outside the union.

---

## 13. Open points for other tickets

- Issue #6 owns the Provider interface and the capability matrix; §6.1 and §4.10 are the
  contract it must satisfy (or amend).
- Issue #9 owns the CLI command surface; §7 owns only the exit codes and the rendering rules for
  a failure.
- Issue #12 (assemble `docs/spec/v1.md`) must carry §3, §6, §7.2, §8.2, and §9 verbatim.
