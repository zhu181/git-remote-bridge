# 0013. Host expansion: identities, config, and auth

- **Status**: Accepted
- **Date**: 2026-12-19
- **Deciders**: project maintainers (HITL grilling, 2026-12-19)
- **Source**: GitHub issue #25; `docs/spec/host-expansion.md`

## Context

The bridge starts with two Hosts, `github` and `gitlab`, covered by a single-token
credential model, environment-variable token lookup, and repository-reference parsing.
Expanding to six more Hosts (`gitea`, `forgejo`, `bitbucket`, `gitee`, `gitcode`, `cnb`)
adds different default endpoints, API path layouts, auth placements, token kinds, and
web hostnames. The expansion must not break existing v1 configuration files,
credentials, fixtures, or repository references, and must not introduce new config
versions or credential shapes for host-specific quirks.

## Decision

### Host IDs, display names, and defaults

`HostId` gains six additive literals: `gitea`, `forgejo`, `bitbucket`, `gitee`,
`gitcode`, and `cnb`; existing `github` and `gitlab` are unchanged. Config stays
`version: 1`, and existing valid configs remain valid.

| Host ID | Display name | `apiBaseUrl` default | `apiVersion` | API path | Web host |
|---|---|---|---|---|---|
| `github` | GitHub | `https://api.github.com` | `''` | none | `github.com` |
| `gitlab` | GitLab | `https://gitlab.com` | `v4` | `/api/{v}` | `gitlab.com` |
| `gitea` | Gitea | `https://gitea.com` | `v1` | `/api/{v}` | `gitea.com` |
| `forgejo` | Forgejo | `https://codeberg.org` | `v1` | `/api/{v}` | `codeberg.org` |
| `bitbucket` | Bitbucket Cloud | `https://api.bitbucket.org` | `2.0` | `/{v}` | `bitbucket.org` |
| `gitee` | Gitee | `https://gitee.com` | `v5` | `/api/{v}` | `gitee.com` |
| `gitcode` | GitCode | `https://api.gitcode.com` | `v5` | `/api/{v}` | `gitcode.com` |
| `cnb` | CNB | `https://api.cnb.cool` | `''` | none | `cnb.cool` |

- `bitbucket` means Bitbucket Cloud only; Bitbucket Server / Data Center remains out of
  scope. Gitea and Forgejo are separate Host IDs sharing one adapter implementation
  internally, each keeping its own Adapter identity and capability descriptor.
- The API path template is static profile data for the transport layer (#27), not a
  config field. Gitea/Forgejo defaults use their flagship public instances (`gitea.com`,
  `codeberg.org`); other self-hosted instances use `apiBaseUrl`.

### `apiBaseUrl` validation and normalization

- Accept absolute `https://` only; `http://` only for `localhost`, `127.0.0.1`, and
  `*.local` (unchanged rule). Reject whitespace, userinfo (`user@`), query strings, and
  fragments. Strip trailing slashes; allow a path prefix for reverse-proxy/self-hosted
  installs (e.g. `https://example.com/gitea`).
- `apiBaseUrl` is the deployment base for same-host APIs, or the dedicated API host
  origin for GitHub/Bitbucket/GitCode/CNB, before the API path.
- Lenient normalization accepts either the deployment base or a pasted full API root for
  the effective version (`https://gitea.example.com/api/v1`,
  `https://api.bitbucket.org/2.0`) by stripping the expected suffix before the profile
  re-appends it; both forms are idempotent. The same normalization applies to
  `GRB_API_BASE_URL` and `--api-base-url`.
- `apiVersion` remains an optional non-empty override; hosts with no version path
  (`github`, `cnb`) accept but ignore it. `apiBaseUrl` stays overridable for every host
  (proxies, enterprise CNB); this does not make Bitbucket Server / Data Center supported.

### Credentials and token kinds

- `Credential = { host, token, kind }` stays strictly single-token. No `username`,
  password, email, or OTP fields are added to config or credentials.
- `TOKEN_KINDS` stays unchanged: `pat`, `fine-grained`, `oauth`, `job`, `installation`.
  New Hosts use `pat` for PATs/API tokens/access tokens and `oauth` for OAuth2 access
  tokens. `fine-grained` stays GitHub-only; `job` stays GitLab-only; `installation`
  stays GitHub-only. Unsupported `(host, kind)` pairs throw `AuthError` before any
  request.
- Bitbucket API tokens and repo/project/workspace access tokens are configured as `pat`
  and sent as Bearer; there is no Basic `email:token` path. Gitea/Forgejo token auth
  requires no 2FA/OTP header and no Basic username.
- OAuth authorization-code flows, refresh-token handling, token minting, and Basic auth
  are out of scope; users supply a current token as in v1.

### Per-host auth profiles

Auth is selected from the Host profile plus the resolved `credential.kind`; there is no
config field overriding the scheme.

| Host | `pat` | `oauth` | Other kinds | Required host headers |
|---|---|---|---|---|
| `github` | `Authorization: token` | `Authorization: Bearer` | `fine-grained`/`installation` Bearer; `job` error | unchanged |
| `gitlab` | `PRIVATE-TOKEN` | `Authorization: Bearer` | `job` `job-token`; others error | unchanged |
| `gitea` | `Authorization: token` | `Authorization: Bearer` | error | `Accept: application/json`, UA |
| `forgejo` | `Authorization: token` | `Authorization: Bearer` | error | same as Gitea |
| `bitbucket` | `Authorization: Bearer` | `Authorization: Bearer` | error | `Accept: application/json`, UA |
| `gitee` | `access_token` query on GET/DELETE; form field on form-encoded writes | same | error | UA required in practice, `Accept: application/json` |
| `gitcode` | `Authorization: Bearer` | `Authorization: Bearer` | error | `Accept: application/json`, UA |
| `cnb` | `Authorization: Bearer` | `Authorization: Bearer` | error | `Accept: application/vnd.cnb.api+json`, UA |

Gitee's documented auth is `access_token` only; no `Authorization` header is assumed
until live verification. Existing redaction lists already cover `Authorization`,
`PRIVATE-TOKEN`, `job-token`, and `access_token` in query/body; no redaction-list change
is required for these schemes. The exact descriptor shape on `HostProfile` is #27's
decision.

### Token environment variables and precedence

Extend `HOST_TOKEN_ENV` with `GITEA_TOKEN`, `FORGEJO_TOKEN`, `BITBUCKET_TOKEN`,
`GITEE_TOKEN`, `GITCODE_TOKEN`, and `CNB_TOKEN` (matching CNB's own CI variable).
Codeberg users may set `tokenEnv: "CODEBERG_TOKEN"` explicitly.

- Precedence is unchanged: `tokenEnv` → `GRB_TOKEN` (only when `tokenEnv` is absent) →
  host fallback → `tokenFile` → inline `token`. Fallback tokens infer `pat`;
  `GRB_TOKEN_KIND` overrides. `CredentialNotFoundError` suggestions use the new host
  variables.
- Host-native base-URL/token variables such as `CNB_API_ENDPOINT` are not honored; API
  base URL is explicit (`apiBaseUrl` / `GRB_API_BASE_URL` / `--api-base-url`).

### Repository references and hostname resolution

- Keep the existing grammar: `owner/repo`, bare `repo` (with remote account),
  http(s)/ssh/git/SCP URLs, strip trailing `/` and `.git`, reject embedded credentials,
  accept nested owner paths generically.
- Well-known web hostnames map to Hosts: `github.com`→`github`, `gitlab.com`→`gitlab`,
  `gitea.com`→`gitea`, `codeberg.org`→`forgejo`, `bitbucket.org`→`bitbucket`,
  `gitee.com`→`gitee`, `gitcode.com`→`gitcode`, `cnb.cool`→`cnb`.
- Self-hosted/custom references match the remote's deployment/web host case-insensitively.
  For dedicated-API hosts derive the web host by stripping a leading `api.`
  (`api.cnb.woa.com`→`cnb.woa.com`, `api.gitcode.com`→`gitcode.com`); same-host APIs
  (GitLab/Gitea/Forgejo/Gitee) match the `apiBaseUrl` hostname directly.
- Do not add API-URL parsing. Reject known API URL shapes (dedicated API hostnames and
  versioned repo prefixes such as `/api/v1/repos/...`, `/api/v5/repos/...`,
  `/2.0/repositories/...`) with `RepoRefInvalidError` instead of misparsing them;
  normal web paths such as `gitea.com/api/myrepo` remain valid. A mismatched known host
  still yields `RepoHostMismatchError`.

### Validation, errors, and registries

- `HostId` grows to eight IDs; update `HOST_IDS`, `HOST_DEFAULTS`, `HOST_TOKEN_ENV`,
  `ADAPTERS` placeholders, `capabilitiesFor`, `profileFor`, auth profiles, CLI/SDK/
  server host displays, and docs examples.
- Add no new error classes: `ConfigInvalidError` for unknown host or bad base URL,
  `AuthError` for unsupported `(host, kind)`, existing addressing errors unchanged;
  unknown-host messages list all eight IDs.
- Glossary amends **Host** to list all eight (Bitbucket Cloud only; self-hosted
  deployments are instances addressed via `apiBaseUrl`, not new Host IDs). **Adapter**
  stays one-per-Host even where Gitea/Forgejo share implementation internals; "adapter
  family" remains spec/code jargon, not a canonical domain term.

## Alternatives considered

- Bump config to `version: 2` — rejected: host additions are additive, so version 1
  remains valid and existing configs need no migration.
- Add per-host credential shapes with username/password/email or OTP fields, Basic
  `email:token`, OAuth flows, or refresh tokens — rejected: leaks host auth mechanics
  into the canonical credential model and exceeds v1 scope; users supply a current token.
- Make Bitbucket Server / Data Center or self-hosted deployments separate Host IDs —
  rejected: Bitbucket Server is out of scope, and self-hosted Gitea/Forgejo/GitLab/CNB
  are instances selected via `apiBaseUrl`.
- Parse pasted API URLs in repository references — rejected: ambiguous across hosts and
  versions; rejecting them with `RepoRefInvalidError` is deterministic.
- Add a config field to override the auth scheme per remote — rejected: profile plus
  token kind already selects the scheme; an override would permit invalid combinations.
- Honor host-native token/base-URL variables (`CNB_API_ENDPOINT`, etc.) — rejected:
  keeps configuration explicit and prevents ambient environment from changing targets.

## Consequences

- Existing GitHub/GitLab configs, credentials, fixtures, and repository references
  remain valid and unchanged.
- Six new Host IDs appear across config validation, defaults, token env lookup,
  capability/profile registries, and surface displays; tests must cover config
  validation/defaults/auth/fallback/URL-mapping for the six hosts, and the existing
  test casting `'bitbucket' as 'github'` must be adjusted.
- Gitea and Forgejo share adapter internals without merging Adapter identity; capability
  descriptors stay per Host.
- Gitee token placement (query/form) and host headers become profile data, with
  redaction verified in #27/#28; auth behavior remains subject to live verification gates.

## Notes

Accepted from GitHub issue #25 (HITL grilling round 1, "confirm all"). Materialized
alongside the host-expansion documentation in #29. Transport/profile descriptor shape,
Gitee query/form placement, and token redaction are elaborated in ADR 0015 (#27) and
tested per ADR 0016 (#28). See also `docs/spec/host-expansion.md`.
