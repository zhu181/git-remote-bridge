# git-remote-bridge — v2 host-expansion specification

**Status:** assembled for implementation on 2026-12-19 (issue #29, child of the Wayfinder map #19).
**Scope:** expand v1 from two Hosts (GitHub and GitLab) to eight by adding **Gitea**, **Forgejo**, **Bitbucket Cloud**, **Gitee**, **GitCode**, and **CNB**.
**Versioning:** this is the v2 specification because Gitee's alphanumeric issue numbers widen canonical `Issue.number` and `Comment.parent.number` to `number | string`. The configuration schema stays `version: 1`: all configuration changes are additive, every valid v1 config remains valid, and v1 remains the GitHub/GitLab-only specification. `docs/spec/v1.md` gets an editorial cross-reference, not a rewrite of its guarantees.
**Sources:** decisions resolved by HITL grilling in tickets #25–#28 of map #19, plus five research parity briefs (see chapter 10).
**Rule of precedence:** for the expanded surface, this document wins over the research briefs; the briefs remain the source for detailed host wire observations and unverified items. ADRs 0013–0016 record the architectural decisions.

---

## 0 How to read this document

| Chapter | Title | Owns |
|---|---|---|
| 1 | Vocabulary and domain amendments | Host/Adapter/Issue-number/transcribed-fixture definitions |
| 2 | Host catalog, config, addressing, and auth | `HostId`, `HOST_DEFAULTS`, `apiBaseUrl`, credentials, repo refs |
| 3 | Canonical model, mapping, and `raw` | identity/UID rules, per-host entity mappings, unrepresentable fields, widening |
| 4 | Capability and repository-feature matrices | full 6 × 55 capability matrix, feature flags, row notes |
| 5 | Transport, pagination, and error profiles | auth placement, encodings, rate limits, retries, cursors, errors, async merge |
| 6 | Per-host implementation chapters | exact endpoint maps, quirks, and default interpretations |
| 7 | Testing, fixtures, live smoke, and CI | fixture provenance, integrity/redaction, contract suite, DoD, recorder/verifier |
| 8 | Implementation slices and delivery gates | waves, slice definitions of done, final acceptance |
| 9 | Verification gates and drift reconciliation | fixture-gated items, stale brief claims, no-invention policy |
| 10 | Research references and provenance | brief permalinks and decision records |

The canonical Provider surface keeps the v1 shape: five resource sub-providers (`repos`, `pullRequests`, `issues`, `comments`, `labels`), provider-level `capabilities()`, `repositoryCapabilities()`, and `rateLimit()`, and the existing 55 `CapabilityId`s. There are no new `CapabilityId`s and no host-native compatibility facades. Host-only data goes in `raw` (`RawEnvelope.source` gains per-host values listed in chapter 3).

---

## 1 Vocabulary and domain amendments

These entries amend `GLOSSARY.md`; `GLOSSARY.md` remains the single source of truth for domain vocabulary.

### 1.1 Host

**Host** — A git hosting service the bridge can talk to: `github`, `gitlab`, `gitea`, `forgejo`, `bitbucket` (Bitbucket Cloud only; Bitbucket Server / Data Center is out of scope), `gitee`, `gitcode`, `cnb`. A self-hosted deployment of a Host is an instance addressed by a Remote's `apiBaseUrl`, not a separate Host.
*Not:* Provider, Adapter, Remote, Account, Deployment.

### 1.2 Adapter and adapter family

**Adapter** (definition unchanged) — One Host's implementation of the Provider interface. Each Host has its own Adapter and capability descriptor; two Hosts may share implementation internals (Gitea and Forgejo share `adapters/gitea-forgejo/` and `mapping/gitea-forgejo/`) without becoming one Adapter. "Adapter family" is specification/code jargon, not a canonical domain term.

### 1.3 Issue number widening (breaking canonical change)

In v2, `Issue.number` and `Comment.parent.number` have type `number | string`. Issue selectors on the Provider walker accept `number | string` for both methods and inputs. Pull request numbers and all PR selectors remain numeric (`number`). Numeric hosts (GitHub, GitLab, Gitea, Forgejo, Bitbucket) reject non-numeric string issue selectors client-side with `ValidationError` before any HTTP call. Gitee and CNB may return numeric-looking strings (e.g. `"42"`); their adapters preserve the host-native number string in the canonical result (or the documented canonical normal form) and always render IDs/UIDs consistently. UIDs are strings and keep the host-native number inside the UID.

### 1.4 Canonical model fields `dueOn` and `isInternal`

The current code model (`packages/core/src/model/issue.ts`) already defines `Issue.dueOn: string | null` and `Issue.isInternal: boolean`; v2 records these as canonical fields. The stale statement in v1 §02 §2.9 that lists them as absent is superseded for the expanded surface (and should be reconciled in code-facing docs when v2 is adopted).

### 1.5 Transcribed fixture

**Transcribed fixture** — A fixture hand-authored from official API documentation and/or recorded live observations rather than captured by the recorder. It is labelled `provenance.kind: "transcribed"`, cites its references, and is held to the same manifest/checksum/secret/integrity gates as a recorded fixture. Not a synonym for "mock" or "recorded".
*Not:* Recorded fixture, Mock, Stub.

### 1.6 Canonical identity

Resource identity is `(host, uid)`; `id` is a string and may be decimal, opaque, or UUID. Host-native IDs are never assumed to be numeric. Detailed identity, UID, and milestone rules are in chapter 3 §1.

---

## 2 Host catalog, configuration, addressing, and auth

This chapter is the implementation contract for `packages/core/src/config/` and auth placement in `packages/core/src/transport/`. All configuration additions are additive under `version: 1`; no new fields are required for existing v1 remotes.

### 2.1 Host IDs, display names, and defaults

`HostId` gains six additive literals: `gitea`, `forgejo`, `bitbucket`, `gitee`, `gitcode`, `cnb` (with existing `github`, `gitlab` unchanged).

| Host ID | Canonical display name | `apiBaseUrl` default | `apiVersion` | API path template | Web host |
|---|---|---|---|---|---|
| `github` | GitHub | `https://api.github.com` | `''` | none | `github.com` |
| `gitlab` | GitLab | `https://gitlab.com` | `v4` | `/api/{v}` | `gitlab.com` |
| `gitea` | Gitea | `https://gitea.com` | `v1` | `/api/{v}` | `gitea.com` |
| `forgejo` | Forgejo | `https://codeberg.org` | `v1` | `/api/{v}` | `codeberg.org` |
| `bitbucket` | Bitbucket Cloud | `https://api.bitbucket.org` | `2.0` | `/{v}` | `bitbucket.org` |
| `gitee` | Gitee | `https://gitee.com` | `v5` | `/api/{v}` | `gitee.com` |
| `gitcode` | GitCode | `https://api.gitcode.com` | `v5` | `/api/{v}` | `gitcode.com` |
| `cnb` | CNB | `https://api.cnb.cool` | `''` | none | `cnb.cool` |

- `bitbucket` means **Bitbucket Cloud only**; Bitbucket Server / Data Center remains out of scope.
- Gitea and Forgejo are separate Host IDs that share an adapter implementation internally; each keeps its own Adapter identity and capability descriptor.
- The API path template is static profile data (implemented with the transport generalization in #27), not a config field.
- Gitea/Forgejo defaults use their flagship public instances (`gitea.com`, `codeberg.org`); other self-hosted instances use `apiBaseUrl`.

### 2.2 `apiBaseUrl` validation and normalization

- Absolute `https://` only; `http://` only for `localhost`, `127.0.0.1`, and `*.local` (unchanged rule).
- Reject whitespace, userinfo (`user@`), query strings, and fragments.
- Strip trailing slashes; allow a path prefix for reverse-proxy / self-hosted installs (e.g. `https://example.com/gitea`).
- `apiBaseUrl` is the deployment base for same-host APIs, or the dedicated API host origin for GitHub/Bitbucket/GitCode/CNB, before the API path.
- Lenient normalization accepts either the deployment base or a pasted full API root for the effective version (`https://gitea.example.com/api/v1`, `https://api.bitbucket.org/2.0`) by stripping the expected suffix before the profile re-appends it; both forms are idempotent.
- The same normalization applies to `GRB_API_BASE_URL` and `--api-base-url`.
- `apiVersion` remains an optional non-empty override; hosts with no version path (`github`, `cnb`) accept but ignore it, preserving existing config validity.
- `apiBaseUrl` stays overridable for every host (proxies / enterprise CNB); this does not make Bitbucket Server/Data Center supported.

### 2.3 Credentials and token kinds

- `Credential = { host, token, kind }` stays strictly single-token. No `username`, password, email, or OTP fields are added to config or credentials.
- `TOKEN_KINDS` stays unchanged: `pat`, `fine-grained`, `oauth`, `job`, `installation`.
- New hosts use `pat` for PATs/API tokens/access tokens and `oauth` for OAuth2 access tokens.
- `fine-grained` stays GitHub-only; `job` stays GitLab-only; `installation` stays GitHub-only. Unsupported `(host, kind)` pairs throw `AuthError`.
- Bitbucket API tokens and repo/project/workspace access tokens are configured as `pat` and sent as Bearer; no Basic `email:token` path.
- Gitea/Forgejo token auth requires no 2FA/OTP header and no Basic username.
- OAuth authorization-code flows, refresh-token handling, token minting, and Basic auth are out of scope; users supply a current token as in v1.

### 2.4 Per-host auth profiles

Auth is selected from the host profile plus resolved `credential.kind`; there is no config field overriding the scheme.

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

Gitee's documented auth is `access_token` only; no `Authorization` header is assumed until live verification. Existing redaction lists already cover `Authorization`, `PRIVATE-TOKEN`, `job-token`, and `access_token` in query/body; no redaction-list change is required for these schemes. The exact descriptor shape on `HostProfile` is #27's decision.

### 2.5 Default token environment variables and precedence

Extend `HOST_TOKEN_ENV`:

- `gitea`: `GITEA_TOKEN`
- `forgejo`: `FORGEJO_TOKEN` (Codeberg users may set `tokenEnv: "CODEBERG_TOKEN"` explicitly)
- `bitbucket`: `BITBUCKET_TOKEN`
- `gitee`: `GITEE_TOKEN`
- `gitcode`: `GITCODE_TOKEN`
- `cnb`: `CNB_TOKEN` (matches CNB's own CI variable)

Precedence unchanged: `tokenEnv` → `GRB_TOKEN` (only when `tokenEnv` is absent) → host fallback → `tokenFile` → inline `token`; fallback tokens infer `pat`; `GRB_TOKEN_KIND` overrides. `CredentialNotFoundError` suggestions use the new host variables. Host-native base-URL/token variables such as `CNB_API_ENDPOINT` are **not** honored; API base URL is explicit (`apiBaseUrl` / `GRB_API_BASE_URL` / `--api-base-url`).

### 2.6 Repository reference parsing and hostname resolution

- Keep the existing grammar: `owner/repo`, bare `repo` (with remote account), http(s)/ssh/git/SCP URLs, strip trailing `/` and `.git`, reject embedded credentials, nested owner paths accepted generically.
- Well-known web hostnames: `github.com`→`github`, `gitlab.com`→`gitlab`, `gitea.com`→`gitea`, `codeberg.org`→`forgejo`, `bitbucket.org`→`bitbucket`, `gitee.com`→`gitee`, `gitcode.com`→`gitcode`, `cnb.cool`→`cnb`.
- Self-hosted/custom references match the remote's deployment/web host case-insensitively. For dedicated-API hosts derive the web host by stripping a leading `api.` (`api.cnb.woa.com`→`cnb.woa.com`, `api.gitcode.com`→`gitcode.com`); same-host APIs (GitLab/Gitea/Forgejo/Gitee) match the `apiBaseUrl` hostname directly.
- Do not add API-URL parsing. Reject known API URL shapes (dedicated API hostnames and versioned repo prefixes such as `/api/v1/repos/...`, `/api/v5/repos/...`, `/2.0/repositories/...`) with `RepoRefInvalidError` instead of misparsing them; normal web paths such as `gitea.com/api/myrepo` remain valid.
- Mismatched known host still yields `RepoHostMismatchError`.

### 2.7 Validation, errors, tests, and documentation footprint

- `HostId` grows to eight IDs; update `HOST_IDS`, `HOST_DEFAULTS`, `HOST_TOKEN_ENV`, `ADAPTERS` placeholders, `capabilitiesFor`, `profileFor`, auth profiles, CLI/SDK/server host displays, and docs examples. Config stays `version: 1`; existing valid configs/fixtures remain valid.
- No new error classes: `ConfigInvalidError` for unknown host/bad base URL, `AuthError` for unsupported `(host, kind)`, existing addressing errors unchanged; unknown-host messages list all eight IDs.
- Tests: add config validation/defaults/auth/fallback/URL-mapping cases for the six hosts; existing GitHub/GitLab fixtures unchanged; adjust the existing test that casts `'bitbucket' as 'github'`.
- Glossary: **Host** lists all eight (Bitbucket Cloud only; self-hosted deployments are instances addressed via `apiBaseUrl`, not new Host IDs); **Adapter** stays one-per-Host even where Gitea/Forgejo share implementation internals — “adapter family” is spec/code jargon, not a new glossary domain term.
- ADR 0013 (`docs/adr/0013-host-expansion-identities-and-auth.md`) records additive Host IDs under config v1, base-URL defaults/normalization, the single-token credential model, token-kind reuse, and the auth-profile table.


### 2.8 Concrete valid config entries

```json
{
  "version": 1,
  "remotes": {
    "gitea-main": {
      "host": "gitea",
      "account": "acme",
      "tokenEnv": "GITEA_TOKEN",
      "tokenKind": "pat"
    },
    "forgejo-codeberg": {
      "host": "forgejo",
      "account": "acme",
      "tokenEnv": "FORGEJO_TOKEN",
      "tokenKind": "oauth",
      "apiBaseUrl": "https://codeberg.org"
    },
    "gitea-selfhosted": {
      "host": "gitea",
      "account": "acme",
      "tokenEnv": "GITEA_PAT",
      "tokenKind": "pat",
      "apiBaseUrl": "https://git.example.com"
    },
    "bitbucket-cloud": {
      "host": "bitbucket",
      "account": "acme-workspace",
      "tokenEnv": "BITBUCKET_TOKEN",
      "tokenKind": "pat"
    },
    "gitee-main": {
      "host": "gitee",
      "account": "acme",
      "tokenEnv": "GITEE_TOKEN",
      "tokenKind": "pat"
    },
    "gitcode-main": {
      "host": "gitcode",
      "account": "acme",
      "tokenEnv": "GITCODE_TOKEN",
      "tokenKind": "pat"
    },
    "cnb-main": {
      "host": "cnb",
      "account": "acme",
      "tokenEnv": "CNB_TOKEN",
      "tokenKind": "pat"
    },
    "cnb-enterprise": {
      "host": "cnb",
      "account": "acme",
      "tokenEnv": "CNB_ENTERPRISE_TOKEN",
      "tokenKind": "pat",
      "apiBaseUrl": "https://api.cnb.woa.com"
    }
  }
}
```

Accepted repository reference forms include:

- Gitea: `acme/tools`, `https://gitea.com/acme/tools`, `git@gitea.com:acme/tools.git`, `https://git.example.com/acme/tools`
- Forgejo: `acme/tools`, `https://codeberg.org/acme/tools`, `ssh://git@codeberg.org/acme/tools.git`
- Bitbucket Cloud: `acme-workspace/tools`, `https://bitbucket.org/acme-workspace/tools`, `git@bitbucket.org:acme-workspace/tools.git`
- Gitee: `acme/tools`, `https://gitee.com/acme/tools`, `git@gitee.com:acme/tools.git`
- GitCode: `acme/tools`, `https://gitcode.com/acme/tools`, `git@gitcode.com:acme/tools.git`
- CNB: `acme/tools`, `https://cnb.cool/acme/tools`, `https://cnb.woa.com/acme/tools` (with the enterprise remote)

API URL forms (e.g. `https://gitee.com/api/v5/repos/acme/tools`, `https://api.bitbucket.org/2.0/repositories/acme-workspace/tools`) are rejected with `RepoRefInvalidError`.


## 3 Canonical model, mapping, and raw

The canonical model shapes are frozen for v1 resources except the Gitee-driven `Issue.number` widening (chapter 1 §1.3) and the recorded canonical `Issue.dueOn`/`Issue.isInternal` fields. Host-only data is preserved through `raw`. Mapping never fabricates a semantic value to fill an absent field.

### 3.1 Policy decisions confirmed

1. **Classification semantics follow spec 04 §5.3/§6**, not the current GitLab descriptor drift:
   - `S` = `supported`: canonical operation works with principal semantics. Isolated missing read-only fields are listed as `unrepresentableFields`/notes without downgrading the row (GitLab `repos.get` precedent).
   - `P·d` = `partial` + `whenUnsupported: 'degrade'`: operation exists in a weaker/emulated form, or a capability-level concept is absent. Call succeeds with the documented loss and a warning.
   - `P·e` = `partial` + `whenUnsupported: 'error'`: operation exists for part of the canonical surface but cannot safely honor the missing part; unsupported cases throw before HTTP.
   - `U` = `unsupported` + `whenUnsupported: 'error'`: no meaningful canonical path; always throws before HTTP.
   - `feature-detect` is used only for repository-scoped feature flags (`RepositoryFeatureId`), never as a capability descriptor behavior.
   - Missing **optional write inputs** follow W4 (drop + warn) and do not by themselves downgrade a row when the capability-level operations are all present (GitHub `pullRequests.merge` ignoring `deleteSourceBranch` precedent). Capability rows with their own concepts (`labels.default`, `comments.replies`, `issues.closeReason`, `issues.dueDate`, `pullRequests.draft`, etc.) are classified explicitly below.
   - Resolution order at runtime remains: repository feature check (if repo-scoped) → static capability descriptor → input validation → host call. No silent skipping.

2. **Identity, IDs, UIDs, actors and milestones** (no numeric assumptions; canonical field names/types stay as widened in item 3):
   - `id: string` may hold decimal IDs, opaque IDs or UUIDs. Bitbucket repo/actor IDs are UUIDs; Gitee/GitCode/CNB IDs stay host-native strings. Where a host exposes no independent resource ID (CNB issue/PR; GitCode/Gitee missing PR ID cases), use the host-native number rendered as a string; identity remains `(host, uid)`.
   - Actor IDs omitted from payloads (CNB `UserInfo`) are resolved through the host user lookup endpoint and cached per Provider. If truly unresolvable, that host's mapping documents `id = login` as a last-resort fallback. No per-item actor enrichment in list responses; lookups happen only where the payload omits the ID and the object is returned.
   - Milestones use host `number` where present. Gitea/Forgejo have no milestone `number`: use the host milestone `id` as the UID component (`<repo>#milestones/<id>`) and `MilestoneRef.id = id`. No invented number; `MilestoneSelector.number` is unsupported on those hosts (select by `id`/`title`).
   - UIDs: existing GitHub (`#`) and GitLab (`!`) forms remain. New PR UIDs use host-native PR notation: Gitee and GitCode `!`; Gitea, Forgejo, Bitbucket and CNB `#` (GitCode verified in fixtures). Issues always `#`. Comments/labels keep existing templates; label UIDs are name-based for hosts whose labels are addressed by name.
   - `PullRequest.number` stays numeric on every new host. CNB/Gitee numeric-string PR numbers are parsed to integers (fixture gate); non-numeric PR numbers would error.

3. **Gitee alphanumeric issue numbers — Option A adopted**:
   - `Issue.number` and `Comment.parent.number` widen to `number | string`; issues/comment selectors accept `number | string`. PR numbers remain numeric. Numeric hosts reject non-numeric string inputs client-side before HTTP.
   - This is a **breaking canonical-model change**. Because a Host forces a breaking canonical change, the expansion is published as the v2 host-expansion specification (`docs/spec/host-expansion.md`); the config schema remains `version: 1` because config changes are additive, and v1 stays the GitHub/GitLab-only spec. ADR 0014 records the versioning consequence; v1 documents are not silently reinterpreted.

4. **Writes, normalization and companion calls**:
   - Extend W14's explicit multi-call exception list to cover host adapters composing a canonical write from follow-up calls where the host splits fields across endpoints (Forgejo PR create → reviewer request; Gitea/Forgejo/Gitee/GitCode label/assignee/reviewer follow-ups; Gitee issue create owner path; CNB issue/PR create/update split). These are best-effort **non-atomic** sequences: each exception is documented, the canonical result is re-fetched per W12, and a failure in a later call propagates as a host error with earlier writes remaining committed. Never report partial success as success.
   - Normalization: canonical names/slugs come from host path/owner/name (not display names); URLs come from web URLs (not API/clone URLs); timestamps normalize to UTC (original preserved in `raw`); known state aliases normalize (`opened`/`progressing` → `open`, `rejected` → `closed`, `active` → `open`, Bitbucket `DECLINED`/`SUPERSEDED` → `closed`, Gitee/GitCode `merged` stays `merged`). Unknown states are preserved in `raw` and never coerced.
   - No semantic substitution: never map `updated_at` → `pushedAt`, host PR “assignees” that mean reviewers → canonical assignees, reviewers → assignees, or legacy Bitbucket `has_issues`/`has_wiki` → availability.
   - Companion GETs are allowed to complete a **single-object** read/write result (e.g. CNB `/git/head` for default branch, Gitee branch-protection GET), but **no per-item N+1 enrichment** in list responses. Missing nullable fields become `null`; missing required scalars use the documented neutral value and appear as unrepresentable where the host truly cannot supply them.
   - Visibility: `internal` degrades to `private` only where the host allows private repos and has no internal write path (Gitea/Forgejo, GitCode; Gitee create supports internal while update only private; CNB has no internal concept → `repos.internalVisibility` unsupported/error). CNB `Secret` repos map to canonical `private` with a loss note and `raw` preservation.

5. **No new `CapabilityId`s are added.** Every host feature is either an existing one of the 55 capabilities or host-only `raw` data. Review/diff threads, merge queues (raw/async status only), repository transfer/fork, approvals, release/actions data, etc. do not become canonical capabilities.


### 3.2 Per-host entity mapping, unrepresentable fields and raw-only data

#### 3.2.1 Gitea and Forgejo (`gitea`, `forgejo`)

Separate Host IDs; one shared adapter parameterized by product (`GiteaVariant`, version detected via `/api/v1/version`; `+gitea-A.B.C` suffix or `/api/forgejo/v1/version` identifies Forgejo). `RawEnvelope.source`: `'gitea.rest' | 'forgejo.rest'`. UID base `<owner>/<repo>`; PR/Issue uid `<owner>/<repo>#<number>` (repo-local index/number).

| Entity | Mapping | Unrepresentable / always-default | Host-only `raw` |
|---|---|---|---|
| Repo / RepoRef | id = decimal host id; uid/fullName = `owner/name`; visibility from `internal`/`private`; default branch from payload; isArchived from `archived`; urls `html_url`; clone/ssh from payload; counts where present; topics via separate topics endpoint | `pushedAt = null` (do not substitute `updated_at`); `isDisabled = false` (unverified); `License.spdxId = null` (Gitea name list only; Forgejo has no license → null); `defaultBranchProtected` via extra branch GET else null; internal visibility read-only for writes | `has_code`, projects/packages/releases/actions flags, mirror credentials, Gitea-only repository fields; org bulk delete |
| PullRequest | id = host id else `number` string; number = repo-local index; state `open`/`closed`, merged derived from merged flags/merged_at/merged_by/merge_commit_sha; isDraft from response `draft` or WIP title; reviewers = requested users; sourceRepo from head/base repo (nullable deleted fork); labels/milestone resolved by id/name | `PullRequest.commentsCount = null` (comments vs review_comments ambiguity); team reviewers; custom WIP prefixes (unverified) | team reviewers, host merge strategies (rebase-merge, fast-forward-only, manually-merged), force_merge, merge_commit_id/head_commit_id, content_version/updated_at specifics |
| Issue | id/number = host id/index; state open/closed; labels/milestone; dueOn conversion from RFC3339 to date-only (original in raw); locked supported | `Issue.stateReason` (omit); `Issue.isInternal = false` (no field); `Issue.closedBy = null` (timeline/events only); `Issue.commentsCount = null` until verified | dependencies/blocks/pins/timeline/reactions/time tracking/issue config/projects/attachments/subscriptions |
| Comment | id; parent parsed from `issue_url`/`pull_request_url` or call context; body; author; url `html_url` | `isSystem = false` (ordinary `CommentTypeComment` only); `isInternal = false`; `inReplyToId = null` | system events, review comment payloads |
| Label | id; uid name-based; name/color/description; color normalized (strip `#`, uppercase); create requires host color | `Label.default = false` | exclusive/is_archived |
| Milestone | id/uid from host id (no `number`); title/description/due/state; selectors by id/title only | `MilestoneSelector.number` unsupported | — |
| Actor | User id/login/name/avatar/url/type → kind user/organization | bot/service kinds unverified | — |
| RepoReadme | unsupported | all `RepoReadme` fields | — |

Product divergences to parameterize: PR list base/head filters; issue sort; `/user/repos` ordering; label sort; Gitea create-time reviewers vs Forgejo follow-up; merge key handling; lock body key; label removal/clear path/body; issue PATCH `content_version` vs `updated_at`; repo fields (`has_code`, projects, licenses, mirror creds vs Forgejo wiki/forks/more merge strategies); error/quota (Forgejo typed errors/413); token/OTP endpoints and headers.

#### 3.2.2 Bitbucket Cloud (`bitbucket`)

`RawEnvelope.source`: `'bitbucket.rest'`. UID base = `full_name`; PR uid `<full_name>#<id>`; repo/actor IDs are UUIDs (not decimal).

| Entity | Mapping | Unrepresentable / always-default | Host-only `raw` |
|---|---|---|---|
| Repo / RepoRef | id = UUID; uid/fullName = full_name; visibility from `is_private`; defaultBranch = `mainbranch.name`; url `links.html.href`; clone URLs from `links.clone` (labels fixture-gated); language; updatedAt; isFork from parent | `isArchived = false`, `isDisabled = false`, `isTemplate = false`, `homepage = null`, `topics = []`, `stars = 0`, `forks = 0` (no count without extra call), `watchers = null`, `openIssues = 0`, `license = null`, `pushedAt = null`, `defaultBranchProtected = null`; `Visibility.internal` unrepresentable | workspaces/projects, extra fork/star/watch/transfer/branch restrictions, default reviewers |
| PullRequest | id = `String(id)` (repo-local); number = id; state OPEN→open, MERGED→merged, DECLINED/SUPERSEDED→closed; body from `rendered.description.raw`/`description` (fixture gate); refs/shas/sourceRepo; closedAt/mergedAt from `closed_on`; mergedBy from `closed_by` when merged; mergeCommitSha from `merge_commit.hash`; commentsCount; url `links.html`; reviewers create-time only | `PullRequest.assignees = []`, `labels = []`, `milestone = null`, `locked = false`; reviewer approvals/request-changes participants; reopen/requestReviewers unsupported | six merge strategies (fast-forward variants), approvals/participants, mergeability, activity/commits/diff/statuses, task polling, queue admin |
| Issue / IssueCollection | all 14 `issues.*` capabilities unsupported; no canonical Issue | all `Issue` fields unrepresentable | removed Issue Tracker — do not call legacy endpoints |
| Comment | PR only; id = `String(int64)`; uid `<repo>#<pr>/comments/<id>`; parent PR; body `content.raw`; author Actor fallback; url links.html; inReplyToId from parent id | issue-parent comments impossible; `isSystem = false`; `isInternal = false`; inline review comments excluded; reply shape/update/delete field behavior fixture-gated | inline diff anchors, deleted/pending/resolution metadata, soft-delete retention, markup/html |
| Label / Milestone | unsupported (no APIs) | all fields | — |
| Actor | account `uuid`/`display_name`/`nickname`; id/uid = uuid; login = nickname (legacy username if present; documented fallback and non-unique/non-URL-safe caveat); name = display_name; url links.html | actor kind unverified | — |
| RepoReadme | unsupported | all fields | — |

#### 3.2.3 Gitee (`gitee`)

`RawEnvelope.source`: `'gitee.rest'`. UID base = `full_name`; PR uid `<full_name>!<number>` (host-native `!`); Issue uid `<full_name>#<number>` where `number` may be alphanumeric.

| Entity | Mapping | Unrepresentable / always-default | Host-only `raw` |
|---|---|---|---|
| Repo / RepoRef | id = host id string; uid/fullName; name = path slug (`human_name` raw); visibility public/private/internal; default branch; timestamps +08:00 → UTC; url derived web URL; cloneUrl from `html_url`; license string → name with empty key and null spdx | `isArchived = false`, `isDisabled = false`, `isTemplate = false`, `topics = []`; `License.key = ''` and `License.spdxId = null` when only a name is available; `defaultBranchProtected` via extra branch GET else null; `homepage` when absent → null (fixture gate) | enterprise label scope, repo flags, v8 control-plane data (separate API, out of scope) |
| PullRequest | id/uid/`!` number; head/base live objects → refs/shas; state progressing/rejected/merged mapping; draft; labels/milestone; reviewers ← host assignees; url | `PullRequest.assignees = []` (host assignees are reviewers); `mergedBy = null`, `mergeCommitSha = null`, `commentsCount = null`; `closedAt = null` (finished_at unverified); testers host-only | testers, merge provenance, repo merge flags, admin reset_all |
| Issue | number = alphanumeric **string** (Q3 widening); id host-native string; uid; state progressing/rejected → open/closed; labels/milestone; assignees 0/1; dueOn read from `deadline`; isInternal via `security_hole` create-time | `Issue.stateReason`; `Issue.closedBy = null`; `Issue.closedAt = null` (unverified); multi-assignee; `Issue.weight`; dueOn writes; internal update toggle (error) | priority 0–4, issue_type/issue_type_detail, deadline history, enterprise/custom fields |
| Comment | issue Note vs PR comment schemas; parent number may be string for issue / integer for PR; author UserBasic; url; parent from route | `isSystem = false`; `isInternal = false`; `inReplyToId = null` (reply create degrades top-level); PR diff comments excluded | diff comments/resolve, markup |
| Label | id; uid name-based; name/color (required create; normalize); update by `original_name`; enterprise-scope id anomaly documented | `Label.description = null`; `Label.default = false` | enterprise scope metadata |
| Milestone | id = number; uid `<repo>#milestones/<number>`; title/description/due/state; selectors | PR milestone clear unverified | — |
| Actor | UserBasic id/login/name/avatar/url; owner namespace vs `owner.login` mismatch documented | — | — |
| RepoReadme | supported: `GET /readme?ref=`, base64 live; encoding `base64` | — | — |

#### 3.2.4 GitCode (`gitcode`)

`RawEnvelope.source`: `'gitcode.rest'`. UID base = repo path. Docs/examples/OpenAPI conflict on scalar types and state spellings — live fixture capture is a hard gate before freezing decoders.

| Entity | Mapping | Unrepresentable / always-default | Host-only `raw` |
|---|---|---|---|
| Repo / RepoRef | id = host id string; uid/fullName; owner namespace; visibility normalize bool/0/1 + internal (fallback private); default branch main; urls; archive via org endpoint | `topics = []` (tags/project_labels raw); `homepage = null` where absent; `License.key = ''` and `License.spdxId = null` (name only); `pushedAt = null` where absent; `isArchived`/`isDisabled`/`isTemplate = false` until archive verified; `defaultBranchProtected = null` | project_labels/tags, repository_type, enterprise metadata, repo archive status |
| PullRequest | normalize legacy/list/detail schema; id string/number; number numeric; uid `<repo>!<n>`; refs/shas; state opened/open/closed/merged; merged/draft/body/labels/milestone; single assignee → array; reviewers; url constructed | `PullRequest.mergeCommitSha` only transient in merge response (null on re-fetch/raw); `mergedAt`/`closedAt`/`mergedBy`/`commentsCount = null`, `locked = false` where absent (fixture gates) | testers, approval_reviewers, review_mode/mergeable_state/can_merge_check, linked issues, files/commits, diff threads |
| Issue | number preserves numeric/string host value (canonical `number|string`); id; uid `<repo>#<n>`; state opened/open/closed; create/update require `repo` in body and omit `{repo}` path; labels/milestone; single assignee → array; url constructed | `Issue.stateReason` (drop reason); `Issue.dueOn` (unsupported); `Issue.isInternal` (unsupported; `security_hole` ambiguous); `Issue.locked = false`; `Issue.closedBy = null`; `Issue.closedAt = null` (finished_at unverified) | priority/severity, enterprise custom fields, issue workflow metadata |
| Comment | issue comments only (canonical); id normalized string; parent issue; body; url `null`; create/update/delete map issue-comment endpoints; PR-parent calls error | `url = null`; `isSystem = false`; `isInternal = false`; `inReplyToId = null` | PR discussion/diff threads, discussion_id, diff positions, resolution, replies |
| Label | id string; uid name-based; name/color normalized (`#` strip/uppercase); update by `original_name`; get via list+exact match; setOnItem via project_labels | `Label.description = null`; `Label.default = false` | label metadata quirks |
| Milestone | number is stable key; id/uid derived from number; due/state `active`→`open`; selectors | — | — |
| Actor | id/login/name/avatar/url from user payloads; kind mapping fixture-gated | — | — |
| RepoReadme | unsupported (only `readme_url` pointer) | all fields | — |

#### 3.2.5 CNB (`cnb`)

`RawEnvelope.source`: `'cnb.rest'`. UID base = repo path; CNB has no independent numeric issue/PR id.

| Entity | Mapping | Unrepresentable / always-default | Host-only `raw` |
|---|---|---|---|
| Repo / RepoRef | id = host id; uid/fullName = path; owner via lookup; visibility Public→public, Private→private, **Secret→private degrade + raw**; defaultBranch/defaultBranchProtected via companion `GET /{repo}/-/git/head`; isArchived from status===1; urls web_url; cloneUrl = web_url; language; topics string/array | `Visibility.secret` (degrade to private + raw); `sshUrl = null`; `isFork` unreliable → false/note; `isDisabled = false`; `isTemplate = false`; `watchers = null`; `openIssues = null`/verify; `pushedAt = null`; `License.spdxId = null`; `RepoReadme` unsupported | secret repos, custom properties/activities/revisions/assets, reserved language fields, repo flags/Wiki flag, identity-ticket |
| PullRequest | id = `String(number)` synthetic; number = decimal parse (fixture gate); uid `<repo>#<n>`; refs strip `refs/heads/`; state; isDraft from `is_wip`; title/body; author/assignees from detail/batch (not list); labels `[]`, milestone `null`; url constructed `<web_url>/-/pulls/<n>` | `PullRequest.mergeCommitSha` only transient in merge response (null on re-fetch/raw); `mergedAt = null` (unverified); `mergedBy = null`; `createdAt`/`updatedAt = null` when detail omits; `closedAt` conflated; `commentsCount` list/batch only; `locked = false` | force, merge_style, work_mode, reviews/diff comments/replies, statuses, commits/files, mergeability, async merge false-status |
| Issue | id = `String(number)` synthetic; number = decimal parse; uid `<repo>#<n>`; body detail-only; state/stateReason direct; single/multiple assignee actor gap; labels; milestone null; closedAt direct; dueOn ↔ end_date/ended_at; isInternal ↔ invisible; url constructed `<web_url>/-/issues/<n>` | `Issue.closedBy = null`; `Issue.milestone = null`; `Issue.locked = false`; `Issue.weight`; `Issue.dueOn` date/time rounding loss; `Issue.isInternal` partial mapping; no types | priority, work_mode, custom properties, activities/revisions, invisible details |
| Comment | issue + flattened PR comments; id direct; parent from route; author gap; body; url null; create/update/list/get supported; delete unsupported; replies create top-level (degrade) | `url = null`; `isSystem = false`; `isInternal = false`; `inReplyToId = null`; delete (unsupported) | reviews/diff comments/replies, activities |
| Label | id/name/description/color bare hex; uid name-based; rename via `new_name` changes UID; get via list+exact match; setOnItem (issues max 10; singular-response anomaly → re-fetch) | `Label.default = false` | response anomalies, scope families |
| Milestone | unsupported (`milestones.set` U; issue milestone null) | all fields | — |
| Actor | UserInfo lacks id/url/kind; resolve `GET /users/{username}` with cache; fallback `id = login`; url null unless endpoint supplies; kind user fixture-gated | actor `id`/`url`/`kind` when lookup unavailable | — |
| RepoReadme | unsupported | all fields | — |



## 4 Capability and repository-feature matrices

Capabilities are declared per Host as the full 6 × 55 matrix below. Status notation: `S` = supported; `P·d` = partial/degrade; `P·e` = partial/error; `U` = unsupported/error. `P·d` operations succeed while dropping or approximating only the documented unrepresentable fields and emit a warning; `P·e` and `U` fail before any HTTP request unless the row note says the supported portion is usable. Raw-only rows have no canonical Provider method and are satisfied by `raw` retention tests.

### 4.1 Repository feature flags (`RepositoryFeatureId`)

`true` means the provider exposes that endpoint family; `false` means the repo-scoped capability calls error before HTTP and `unavailable` carries the reason. Hosts without a disable flag use `true` as “endpoint family exposed”; a host-side failure is a normal host error.

| Host | issues | pullRequests | labels | milestones | discussions | wiki |
|---|---|---|---|---|---|---|
| gitea / forgejo | `has_issues` | `has_pull_requests` | true | true | false — host has no discussions API | `has_wiki` |
| gitee | `has_issues` | `pull_requests_enabled` | true | true | false — no v5 discussions concept | `has_wiki` |
| gitcode | true | true | true | true | false — PR threads are review data, no repository discussions feature | false — no documented wiki feature |
| bitbucket | false — Issue Tracker API removed (CHANGE-3401); ignore legacy `has_issues` | true | false — no label API | false — no milestone API | false — no discussions API | false — Wiki API removed (CHANGE-3401); ignore legacy `has_wiki` |
| cnb | true | true | true | false — milestones unsupported on CNB | false — no discussions API | false — Wiki flag/native endpoints unverified; revisit only if live-verified |

### 4.2 Canonical capability matrix (6 × 55)

Legend: `S` supported; `P·d` partial/degrade; `P·e` partial/error; `U` unsupported/error. Descriptors are generated with existing helpers: `S` = supported; `P·d` = `partial(note, fields?, 'degrade')`; `P·e` = `partial(note, fields?, 'error')`; `U` = `unsupported(note, fields?)`.

| # | CapabilityId | gitea | forgejo | bitbucket | gitee | gitcode | cnb |
|---:|---|---|---|---|---|---|---|
| 1 | `repos.list` | S | S | P·d | S | S | S |
| 2 | `repos.get` | S | S | S | S | S | S |
| 3 | `repos.create` | S | S | S | S | S | P·d |
| 4 | `repos.update` | S | S | S | P·d | S | P·d |
| 5 | `repos.archive` | S | S | U | U | P·e | S |
| 6 | `repos.unarchive` | S | S | U | U | P·e | S |
| 7 | `repos.delete` | S | S | S | S | S | S |
| 8 | `repos.readme` | U | U | U | S | U | U |
| 9 | `repos.internalVisibility` | P·d | P·d | U | P·d | P·d | U |
| 10 | `pullRequests.list` | S | S | S | S | S | S |
| 11 | `pullRequests.get` | S | S | S | S | S | S |
| 12 | `pullRequests.create` | S | S | S | S | S | P·d |
| 13 | `pullRequests.update` | S | S | S | P·d | S | P·d |
| 14 | `pullRequests.merge` | S | S | S | S | S | S |
| 15 | `pullRequests.mergeSquash` | S | S | S | S | S | S |
| 16 | `pullRequests.mergeRebase` | S | S | S | S | S | S |
| 17 | `pullRequests.close` | S | S | S | S | P·e | S |
| 18 | `pullRequests.reopen` | S | S | U | S | P·e | S |
| 19 | `pullRequests.requestReviewers` | S | S | U | P·d | S | P·d |
| 20 | `pullRequests.draft` | P·d | P·d | P·e | S | S | P·e |
| 21 | `pullRequests.setTargetBranch` | S | S | S | U | P·e | U |
| 22 | `pullRequests.mergeQueue` | U | U | P·e | U | U | U |
| 23 | `issues.list` | S | S | U | S | S | S |
| 24 | `issues.get` | S | S | U | S | S | S |
| 25 | `issues.create` | S | S | U | S | S | P·d |
| 26 | `issues.update` | S | S | U | P·d | S | P·d |
| 27 | `issues.close` | S | S | U | S | S | S |
| 28 | `issues.reopen` | S | S | U | S | S | S |
| 29 | `issues.lock` | S | S | U | U | U | U |
| 30 | `issues.transfer` | U | U | U | U | U | U |
| 31 | `issues.closeReason` | P·d | P·d | U | P·d | P·d | S |
| 32 | `issues.dueDate` | P·d | P·d | U | P·d | U | P·d |
| 33 | `issues.internal` | U | U | U | P·d | U | P·d |
| 34 | `issues.types` | U | U | U | P·d | P·d | U |
| 35 | `issues.priority` | U | U | U | P·e | P·e | P·e |
| 36 | `issues.weight` | U | U | U | U | U | U |
| 37 | `comments.list` | S | S | P·e | S | P·e | S |
| 38 | `comments.get` | S | S | P·e | S | P·e | S |
| 39 | `comments.create` | S | S | P·e | S | P·e | S |
| 40 | `comments.update` | S | S | P·e | S | P·e | S |
| 41 | `comments.delete` | S | S | P·e | S | P·e | U |
| 42 | `comments.replies` | P·d | P·d | P·d | P·d | P·d | P·d |
| 43 | `comments.internal` | U | U | U | U | U | U |
| 44 | `comments.review` | U | U | U | U | U | U |
| 45 | `labels.list` | S | S | U | S | S | S |
| 46 | `labels.get` | S | S | U | S | P·d | P·d |
| 47 | `labels.create` | S | S | U | S | S | S |
| 48 | `labels.update` | S | S | U | S | S | S |
| 49 | `labels.delete` | S | S | U | S | S | S |
| 50 | `labels.description` | S | S | U | P·d | P·d | S |
| 51 | `labels.default` | P·d | P·d | U | P·d | P·d | P·d |
| 52 | `labels.setOnItem` | S | S | U | S | S | S |
| 53 | `assignees.set` | S | S | U | P·e | P·e | P·d |
| 54 | `milestones.set` | S | S | U | S | S | U |
| 55 | `hostSideSearch` | P·d | P·d | U | P·d | S | P·d |

#### 4.2.1 Row notes for contested cells

- **`repos.list`** — Gitea/Forgejo enumerate `/user/repos` (owned-only), `/users/{u}/repos`, `/orgs/{o}/repos`, `/repos/search`; no single all-scope call. Bitbucket is workspace-scoped (`/repositories/{workspace}`; enumerate `/user/workspaces`; roles map admin/contributor/member/owner), no global list. CNB is offset-paged bare arrays (separate user/org/repo routes; no Link/total/cursor); cursor is omitted; pagination transport details belong to #27.
- **`repos.update`** — Gitea/Forgejo allow public/private only (`private` bool; topics via separate endpoint; force-private/public can 422); topics writes use the multi-call exception. Gitee PATCH requires `name`, only `private` visibility is writable, public/internal transitions are unverified/unsupported; homepage/topics/default-branch writes limited. CNB writes only description/license/site/topics; visibility/defaultBranch/name not writable (drop+warn for optional fields).
- **`repos.archive` / `repos.unarchive`** — GitCode has only the org-level `/org/{org}/repo/{repo}/status` endpoint; personal repos error.
- **`repos.readme`** — only Gitee has a real README endpoint (`GET /readme?ref=`, base64 live). Gitea/Forgejo, GitCode and CNB have no README endpoint; Bitbucket has no README content endpoint. Contents-file emulation is deliberately not used (GitLab precedent).
- **`repos.internalVisibility`** — Gitea/Forgejo read `internal` but cannot write it in create/update (private fallback; force-private 422). Gitee create supports `public=2` internal, update only private. GitCode internal semantics are inconsistent; fallback to private when unclear. CNB has only `Public|Private|Secret`; `Secret` is a separate concept, not internal.
- **`repos.delete`** — CNB requires the `x-cnb-identity-ticket` handshake; still destructive-gated. Gitee returns 204; Gitea/Forgejo 204; GitCode/Gitee/Bitbucket as documented.
- **`pullRequests.list`** — Gitea lacks a head filter (Forgejo has base+head); no draft/merged filters; labels are numeric IDs; ordering is client-side; Gitea has no sort for some lists. Bitbucket uses BBQL `q`/`sort`; labels filter unavailable because labels do not exist. CNB defaults state to open, has no keyword search, and list omits reviewers. Gitee has no draft filter. These are note-level limitations; list still returns canonical PRs.
- **`pullRequests.create`** — Forgejo lacks create-time reviewer fields → follow-up `POST /pulls/{index}/requested_reviewers` (documented multi-call exception). Gitea accepts reviewers on create. Gitee `assignees` in the host payload mean reviewers/testers; canonical `PullRequest.assignees` is unrepresentable (`[]`), reviewers map from host assignees, testers stay raw. CNB create has no draft/labels/assignees/reviewers in the form; follow-up calls are non-atomic and re-fetch.
- **`pullRequests.update`** — Gitee PATCH lacks target branch, reviewers/assignees/testers; milestone clear undocumented. CNB PATCH only body/title/state; labels/assignees/etc. use follow-ups. Bitbucket open PRs only; exact mutable fields and PUT body are fixture gates. GitCode target branch is not documented in update (see `setTargetBranch`).
- **`pullRequests.merge` / `mergeSquash` / `mergeRebase`** — Gitea/Forgejo send capitalized merge keys (`Do`, `MergeTitleField`, `MergeMessageField`, `MergeCommitID`); Forgejo ignores snake_case multiword keys; 200 immediate / 201 auto-merge / 409 conflict / 423 archived / Forgejo 413 quota. Bitbucket supports sync 200 and async/queue 202 + `Location` polling, 555 timeout, 409/503, and auto-queues when destination has a queue; map canonical merge→`merge_commit`, squash→`squash`, rebase→`rebase_merge`; fast-forward variants raw. Gitee has no expected-SHA guard and lacks merge provenance. GitCode merge returns transient `sha`; persistent `PullRequest.mergeCommitSha` is unrepresentable on re-fetch/raw only. CNB uses `merge_style`; a 200 response can contain `merged: false` and must be treated as failure; `force` is owner-only raw.
- **`pullRequests.close` / `reopen`** — Gitee `rejected`/merged edge behavior is fixture-gated; Bitbucket decline maps DECLINED/SUPERSEDED to closed and has no reopen; GitCode update-state spellings and read-back are unverified; CNB PATCH state close/open works, but close/reopen values are fixture-gated.
- **`pullRequests.requestReviewers`** — Gitee uses the host `/pulls/{n}/assignees` endpoint (reviewers semantics; reset_all admin-only); create-time may be ignored; PATCH lacks the field. Forgejo follows up after create. CNB is add/remove only with no replace/GET (max 16). Bitbucket has no post-create reviewer mutation. Gitea supports users (teams raw).
- **`pullRequests.draft`** — Gitea/Forgejo derive reliable `draft` from the response; writes emulate via `WIP:`/`[WIP]` title prefix (case-insensitive custom prefixes unverified). Gitee and GitCode support draft on create/update. CNB `is_wip` is read-only, so `isDraft` writes error. Bitbucket accepts/returns draft on create; toggling is unverified → error.
- **`pullRequests.setTargetBranch`** — Gitee has no base field on PATCH. GitCode update schema has no documented base change. CNB lacks a documented target-branch change. Bitbucket updates branches on open PRs via PUT (body is a fixture gate).
- **`pullRequests.mergeQueue`** — Bitbucket native queue endpoints exist but there is no canonical queue operation (raw/async merge status only, same policy as GitHub); others have no queue (Gitea/Forgejo `merge_when_checks_succeed` is auto-merge, not a queue).
- **`issues.*` on Bitbucket** — all 14 rows are U because Issue Tracker was removed (CHANGE-3401); no canonical Issue payload exists and legacy `has_issues` is ignored.
- **`issues.lock` / `transfer` / `weight`** — Gitea/Forgejo lock is supported with host-specific keys (`lock_reason` vs `reason`) and free-string reasons (raw); transfer is U for all new hosts. No new host supports weight.
- **`issues.closeReason`** — Gitee/Gitea/Forgejo/GitCode drop the reason with warning (no `state_reason`; `Issue.stateReason` undefined); CNB maps `completed|not_planned|reopened` directly.
- **`issues.dueDate`** — Gitea/Forgejo convert between RFC3339 `due_date` and canonical date-only; timezone policy is explicit and original is in `raw`; clearing uses unset endpoint. Gitee reads `deadline` but has no create/update write parameter (writes dropped+warn). CNB maps start/end dates to one `dueOn` (rounded/truncated per host field; loss noted). GitCode has no due date.
- **`issues.internal`** — Gitee maps `security_hole` at create time; toggling via update errors (partial). CNB maps `invisible`; Gitea/Forgejo/GitCode have no mappable internal flag (GitCode `security_hole` semantics are too ambiguous to map) and Bitbucket has no issues.
- **`issues.types` / `priority`** — Gitee types are create-only (`issue_type`; read `issue_type_detail`; no update/repo type list) and priority is read-only raw 0–4; GitCode types/priority are enterprise-only/raw; CNB has no types, priority enum is host-only raw. `types` uses P·d (like GitHub/GitLab: type concept not expressible canonically), `priority` uses P·e (host-specific with no canonical field, like GitLab).
- **`comments.*`** — Gitea/Forgejo list all ordinary comments (per-issue endpoint is not paginated, client-slice; repo-wide is); `comments.get` derives parent from HTML `issue_url`/`pull_request_url` or call context. Gitee separates issue Note and PR comment schemas and filters `comment_type=pr_comment` on PRs; diff comments stay raw. GitCode canonical comments are issue comments; PR discussion/diff threads are host-only review data and PR-parent comment calls error. CNB supports issue and flattened PR comments but has no delete. Bitbucket supports PR comments only; issue-parent calls error and inline review comments are excluded/raw.
- **`comments.replies`** — all six hosts have no canonical reply linkage; create top-level with `inReplyToId = null` and warning where the host lacks a reply endpoint/field (Gitea/Forgejo, Gitee, GitCode, CNB). Bitbucket supports PR replies only where wire shape is fixture-verified; otherwise the same top-level degrade; issue-parent still errors.
- **`comments.internal` / `comments.review`** — no host has a canonical internal comment flag; review/diff comments and resolutions are host-only `raw`.
- **`labels.get`** — GitCode and CNB have no dedicated get-by-name endpoint: list + exact match (cached per repository) is the degrade path. Gitee gets by name.
- **`labels.description`** — Gitea/Forgejo/CNB support descriptions; Gitee/GitCode have none (`Label.description = null`, input dropped+warn). Bitbucket has no labels.
- **`labels.default`** — every host with labels has no default-label concept (`Label.default = false`, input dropped+warn); Bitbucket has no labels API (U). Existing GitHub labels create requires `color`; on Gitea/Forgejo/Gitee/GitCode the host also requires a color on create although canonical input is optional — keep `labels.create` S with note “color required on create” (no synthetic default).
- **`assignees.set`** — Gitea/Forgejo support multiple assignees on issues and PRs. Gitee issues accept one assignee and PR host “assignees” are reviewers (not canonical assignees): >1 or PR assignee writes error. GitCode issues accept one assignee object: 0/1 works, >1 errors. CNB supports issue replace and PR add/remove with max 8 (degrade). Bitbucket has no assignees API.
- **`milestones.set`** — Gitea/Forgejo/Gitee/GitCode resolve milestone selectors to host IDs/numbers; PR milestone clear is a documented gap on Gitea/Forgejo (PR PATCH ignores milestone:0; workaround unverified) and Gitee (clear unverified). CNB/Bitbucket unsupported.
- **`hostSideSearch`** — Gitea/Forgejo: repo search + issue `q` (limited scope/sort differences). Gitee: `/search/issues`, `/search/repositories`, `/search/users` and issue list `q`; no PR search. CNB: public repo search plus repo-scoped issue keyword only. GitCode: documented search endpoints (fixture-gated). Bitbucket: no issue search after Issue Tracker removal; workspace code search is host-only/out of canonical scope.



## 5 Transport, pagination, and error profiles

Transport behavior is driven by pure-data `HostProfile` entries for all eight Hosts. Adding a Host must not require new branches in the transport core; host-specific behavior is table-driven or isolated in shared utilities/adapters. This chapter binds `packages/core/src/transport/`, the provider-layer pagination helper, and the shared adapter utilities.

### 5.1 Profile-driven transport and auth
- `HostProfile` remains pure data and describes all eight hosts: deployment/API base, API path template, optional version header, Accept/User-Agent, auth placement, rate-limit header interpretation, request-id headers, and optional idempotency header.
- Replace hardcoded host branches in auth/error dispatch with data-driven host profiles. Unsupported token-kind/host pairs throw `AuthError` before any request.
- `Credential` stays a single token; `TOKEN_KINDS` is unchanged. OAuth flows, Basic auth, and OTP headers remain out of scope.
- Gitee auth placement: query parameter `access_token` on GET/DELETE; form field on form-encoded writes; query fallback on JSON-bodied writes (e.g. label-assignment arrays). Do not send an `Authorization` header for Gitee.
- CNB uses its profile Accept header (`application/vnd.cnb.api+json`). All auth/query/form tokens are redacted in logs and error messages, including timeout and network errors.
- No OAuth refresh, OAuth flows, Basic email:token (Bitbucket), or OTP headers are enabled by this map.

### 5.2 Form and JSON request bodies
- Extend `HttpRequest` additively with an explicit request encoding (`json` or `form`) and a form-field representation.
- Form encoding serializes with `URLSearchParams`, sets `Content-Type: application/x-www-form-urlencoded`, and sends `Content-Length`. AuthTransport injects the Gitee `access_token` form field only for form-encoded requests; JSON writes use the query fallback from item 1.
- Explicit caller content types are preserved. JSON remains the default for existing adapters. Adapters select encoding per documented endpoint (e.g. Gitee write endpoints and documented GitCode form endpoints).

### 5.3 Base URL, product identity, and version policy
- Implement #25 `apiBaseUrl` normalization and API path templates as profile/registry data.
- The selected `HostId` is the product discriminator: `gitea` and `forgejo` never auto-detect or switch into each other.
- Documented Gitea/Forgejo divergences live in a quirks table keyed by `HostId` (merge request keys, lock-reason key, label removal, sort/filter differences, reviewer follow-up, quota errors).
- Normal requests do not call `/version`. Do not add speculative version checks or speculative gates; version-specific behavior requires a concrete verified incompatibility and a future change. Document tested baselines and retain `/version` as a diagnostic/future hook only.

### 5.4 Rate-limit model
- Extend `rateLimitStrategy` with `none`. Gitea, Forgejo, GitCode, and CNB use `none` (headers parsed only where documented/verified; no hardcoded quotas).
- Gitee maps `X-RateLimit-Limit` to `limit` and `X-RateLimit-Remaining` to `remaining` when present, leaves `resetAt` undefined (unverified), and never hardcodes the anonymous 60 request quota.
- Bitbucket maps `X-RateLimit-Limit` to `limit` and `X-RateLimit-Resource` to `resource`; it never treats `Limit` as `remaining`, never infers exhaustion from `X-RateLimit-NearLimit`, and leaves absent reset/remaining undefined.
- Unknown/unimplemented header fields remain undefined. `RateLimitState` keeps its canonical shape. `rateLimit()` is observability state only: no pre-request blocking from cached header state. Rate-limit errors/retries are driven by 429, profile-recognized 403 signals, or explicit exhaustion.

### 5.5 Retries, idempotency, success codes, and redirects
- Automatic retry is limited to safe/idempotent methods `GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`. POST and PATCH (merge, create, comment, label, reviewer, state changes) are never automatically retried.
- New hosts have no documented idempotency-key header: send none, and do not treat a locally supplied key as permission to retry POST/PATCH unless a host profile declares an idempotency header.
- For retry-eligible requests, a 429 without a server-provided wait uses bounded exponential backoff; `Retry-After` or a computable reset wait takes precedence. Keep existing retry status/error policies otherwise.
- Do not automatically retry 409, 412, 423, 413, 410, 418, or 555. Map 555 to `HostUnavailable` with `retryable: true`.
- Accept any 2xx as success, including 201, 202, and body-less 204; handle empty bodies without JSON parsing.
- Redirects: follow at most three same-origin 301/302/307/308 responses, preserving method and auth headers. Cross-origin redirects are rejected as upstream failures; never forward credentials across origins. (HTTP 303 is not followed for API requests.)

### 5.6 Pagination architecture and cursor format
- Add a shared pagination/cursor helper in the provider layer (not `HostProfile`; spec 05 keeps pagination adapter-owned). Each adapter owns a `PaginationSpec` for its host/endpoints and uses the helper.
- Cursor contract: host-bound `grb_<base64url-json>` with versioned envelope `{v:1, host, ...}`. Decoders keep accepting legacy GitHub/GitLab `{host, page, perPage}` cursors. Foreign/malformed cursors raise `ValidationError`.
- Support three continuation forms: numeric page+limit, Bitbucket opaque `next` URI, and local offset slices. `Page.cursor` never contains a raw URL; a Bitbucket `next` URI is wrapped in the opaque cursor and validated for same-origin/API-path before use.
- Canonical list default limit remains 30; new adapters clamp to host maximum (100 for these hosts) and send an explicit page-size parameter.

### 5.7 Pagination detection and unpaginated endpoints
- Gitea/Forgejo: `page` + `limit`, detect next via `Link` first, total-count/header fallback where reliable, then full-page heuristic.
- Bitbucket: advance only through the response `next`; absence means last page.
- Gitee, GitCode, CNB: page parameters with Link when available, otherwise full-page heuristic; an extra empty follow-up page is the normal end signal and returns no cursor.
- Unpaginated endpoints (Gitea/Forgejo per-issue/PR comments and Gitee labels) fetch the complete list once and slice locally with an offset cursor so canonical limits still apply. Document these exceptions; never loop page numbers indefinitely against an endpoint that ignores paging.

### 5.8 Error profiles and status overrides
- Host-specific error parsing and status mapping live in per-host error profiles, not shared `host === 'gitlab'` branches.
- Message/code extractors: Gitea/Forgejo `message` (plus Forgejo typed fields where present); Bitbucket `error.message`/detail; Gitee and GitCode `message`; CNB `errmsg`/`errcode`/`errparam`. Non-JSON responses fall back to a status-derived message.
- Status overrides: 410 → `NotFoundError` (Bitbucket legacy); 412 → `ConflictError` (Gitea/Forgejo and GitCode); 423 → `ConflictError` (Gitea/Forgejo); 413 Forgejo quota → `RateLimitError` (not auto-retried); 555 → `HostUnavailable`; 411, 418, and other unclassified 4xx → `UpstreamError`.
- 403 is rate-limit only with a profile-recognized signal or explicit exhaustion; otherwise `PermissionError`.
- CNB HTTP 200 `{merged:false}` maps to `ConflictError` with host message and preserved raw payload.
- No new error classes: preserve HTTP status, host code, raw body, and validation fields; Gitee `X-Request-Id` populates `hostRequestId` when present.

### 5.9 Bitbucket asynchronous merge and merge queue
- On merge 202 + `Location`, poll the same-origin task-status link with bounded exponential backoff (default 1s → 2s → 4s → 5s cap, respecting `Retry-After` when present), treating 202 as pending and 200 as terminal. After completion, GET the pull request and require its canonical state to be merged.
- Missing/cross-origin/invalid `Location` or invalid task responses → `UpstreamError`. 409/503/555 surface canonical errors without automatic POST retry.
- Add additive optional `ProviderOptions.mergeWaitMs` (default 60,000 ms) for the total poll budget; `timeoutMs` remains the per-HTTP-attempt timeout. Exhaustion raises `TimeoutError`; repeating a queued merge is safe per the brief because Bitbucket returns the same queued task link.

### 5.10 Adapter-family layout and refactoring scope
- Shared Gitea/Forgejo implementation under `packages/core/src/adapters/gitea-forgejo/` and `packages/core/src/mapping/gitea-forgejo/`, registered for both `gitea` and `forgejo` HostIds, parameterized by a host-keyed quirks table.
- Separate `adapters/{bitbucket,gitee,gitcode,cnb}/` and `mapping/{bitbucket,gitee,gitcode,cnb}/` directories. Share only generic cursor, error, and request utilities.
- Register all eight HostIds in the profile/capability/adapter registries. Add no new `CapabilityId`s.
- Do not rewrite GitHub/GitLab request logic; touch them only for profile/auth/error dispatch generalization. Adopt the shared cursor helper in new adapters first; migrating existing adapters is optional follow-up and must keep existing fixtures green.

### 5.11 ADR and spec footprint
- Record these decisions in **ADR 0015 — Profile-driven transport, pagination, and adapter families** (draft outline below).
- This specification folds these transport/pagination/error additions into the expanded Provider contract and cross-references the affected v1 spec sections; the canonical Provider interface remains intact except the additive optional `ProviderOptions.mergeWaitMs` and the #26 Gitee issue-number widening.

#### ADR 0015 outline
- **Context:** v1 transport/error code hardcodes GitHub/GitLab; six new hosts introduce heterogeneous auth placements, form bodies, pagination styles (page/limit, Link, opaque next URI, bare arrays), partial rate-limit headers, status-specific errors, Gitea/Forgejo divergence, Bitbucket async merge, and CNB logical merge failures.
- **Decision:** pure-data host profiles (auth/rate/error/request-id/encoding), closed canonical error taxonomy with per-host overrides, safe-method retry policy with 429 backoff fallback and same-origin redirects, provider-layer shared cursor helper with three modes and legacy compatibility, shared Gitea/Forgejo adapter family with host-keyed quirks, optional `ProviderOptions.mergeWaitMs`, adapter-side logical failure mapping.
- **Rejected alternatives:** host switches in core transport/error code; host-native pagination tokens in `Page.cursor`; inventing idempotency headers or auto-retrying mutations; adding error classes; putting pagination in `HostProfile`; rewriting GitHub/GitLab adapters in this map.
- **Consequences:** all eight hosts use one canonical Provider surface; new hosts remain fixture-testable; schema/config remain v1-compatible except #26's Gitee widening; verification gates remain explicit and must not be replaced by invented assumptions.



## 6 Per-host implementation chapters

### 6.1 Gitea and Forgejo (`gitea`, `forgejo`)

**Overview.** `gitea` and `forgejo` are separate HostIds sharing one adapter under `packages/core/src/adapters/gitea-forgejo/`, parameterized by a host-keyed quirks table; the selected HostId is the product discriminator (no auto-detect, `/api/v1/version` is diagnostic only). `apiBaseUrl` defaults are `https://gitea.com` and `https://codeberg.org`; API path template `/api/{v}` with `v=1` yields `<base>/api/v1`. Auth: `pat` → `Authorization: token <token>`, `oauth` → `Authorization: Bearer <token>`; send `Accept: application/json` and a User-Agent. JSON request bodies; all success 2xx accepted (PATCH on repos/issues/PRs returns **201**). `RawEnvelope.source` is `gitea.rest` or `forgejo.rest`.

**Endpoint map** (paths relative to `/api/v1`; JSON bodies unless noted)

| Operation | Method + path | Key query/body fields and notes |
|---|---|---|
| `repos.list` | `GET /user/repos`; `GET /users/{username}/repos`; `GET /orgs/{org}/repos`; `GET /repos/search` | `page`, `limit`; `/user/repos` is owned-only. Forgejo adds `order_by` on `/user/repos`; Gitea does not. Search: `q`, `sort`, `order` → `{ok, data: Repository[]}`. |
| `repos.get` | `GET /repos/{owner}/{repo}` | Source of feature flags and repo fields. |
| `repos.create` | `POST /user/repos` or `POST /orgs/{org}/repos` | JSON `{name, description, private, template, auto_init, readme, default_branch}`; 201. No `internal`, `topics`, `website` fields. |
| `repos.update` | `PATCH /repos/{owner}/{repo}` + `PUT /repos/{owner}/{repo}/topics` | PATCH JSON `{name, description, private, website, default_branch, template, has_issues, has_pull_requests, has_wiki}`. `topics` is NOT in PATCH: sequence PATCH repo → `PUT /topics` `{topics: []}` (204) → re-fetch GET repo. Force-private→public can 422. |
| `repos.archive` / `repos.unarchive` | `PATCH /repos/{owner}/{repo}` | Body `{archived: true}` / `{archived: false}`; no dedicated endpoint. |
| `repos.delete` | `DELETE /repos/{owner}/{repo}` | 204; destructive gate. |
| `repos.readme` | unsupported | No `/readme` endpoint; contents/raw emulation deliberately not used (GitLab precedent). |
| `repos.internalVisibility` | P·d | Read `internal` boolean on repo; writes degrade to `private` (no `internal` write field; force-private 422). |
| `pullRequests.list` | `GET /repos/{owner}/{repo}/pulls` | `state=open\|closed\|all`, `labels` (int IDs), `milestone` (int), `poster`, `sort`, `page`, `limit`; Gitea `base_branch`, Forgejo `base` + `head`. No draft/merged filter. |
| `pullRequests.get` | `GET /repos/{owner}/{repo}/pulls/{index}` | `{index}` is repo-local issue counter; used by all write paths. |
| `pullRequests.create` | `POST /repos/{owner}/{repo}/pulls` | `{head, base, title, body, assignees[], labels[int], milestone, due_date}`; Gitea also accepts `reviewers[]`. Forgejo sequence: `POST /pulls` (201) → `POST /pulls/{index}/requested_reviewers` `{reviewers:[usernames]}` → `GET /pulls/{index}`. Non-atomic. |
| `pullRequests.update` / `.close` / `.reopen` / `.setTargetBranch` / `.setLabels` / `.setAssignees` / `.setMilestone` | `PATCH /repos/{owner}/{repo}/pulls/{index}` | Returns 201. Body `{title, body, state:"open"\|"closed", base, assignees[], labels[int], milestone}`; Gitea `content_version`, Forgejo `updated_at`. `base` = setTargetBranch; `labels`/`assignees`/`milestone` numeric IDs/usernames. Clearing milestone on PR is ignored by host PATCH → throw validation error before HTTP. |
| `pullRequests.merge` / `.mergeSquash` / `.mergeRebase` | `POST /repos/{owner}/{repo}/pulls/{index}/merge` | JSON **capitalized** keys: `Do` (`merge`\|`squash`\|`rebase`), `MergeTitleField`, `MergeMessageField`, `MergeCommitID`, `HeadCommitID`, `force_merge`, `merge_when_checks_succeed`, `delete_branch_after_merge`. Forgejo ignores snake_case multiword keys. 200 immediate, 201 auto-merge, 409 conflict, 423 archived, Forgejo 413 quota. |
| `pullRequests.requestReviewers` | `POST`/`DELETE`/`GET /repos/{owner}/{repo}/pulls/{index}/requested_reviewers` | Body `{reviewers:[usernames], team_reviewers[]}`; teams stay raw. |
| `pullRequests.draft` | P·d | Read reliable host `draft` (fallback case-insensitive `WIP:` / `[WIP]` title prefix). Write emulates: prepend `WIP:` to title on create/update, strip prefix for non-draft; then verify returned `draft`. |
| `issues.list` | `GET /repos/{owner}/{repo}/issues` | `state`, `labels` (comma names), `q`, `type=issues\|pulls`, `milestones`, `since`, `page`, `limit`; Gitea fixed created-desc, Forgejo adds `sort` enum. |
| `issues.get` / `.update` / `.close` / `.reopen` / `.setAssignees` / `.setMilestone` | `GET`/`PATCH /repos/{owner}/{repo}/issues/{index}` | PATCH returns 201; body `{title, body, state, assignees[], labels[int], milestone, due_date, unset_due_date}`. `milestone: 0` clears. `due_date` RFC3339; clear with `unset_due_date: true`. |
| `issues.create` | `POST /repos/{owner}/{repo}/issues` | `{title, body, assignees[], labels[int], milestone, due_date}`; 201. |
| `issues.lock` | `PUT`/`DELETE /repos/{owner}/{repo}/issues/{index}/lock` | 204; JSON key differs: Gitea `{lock_reason}` vs Forgejo `{reason}` (free string, kept raw). |
| `issues.transfer` | unsupported | No issue transfer endpoint (repo transfer is host-only, different concept). |
| `issues.setLabels` | `GET`/`POST`/`PUT`/`DELETE /repos/{owner}/{repo}/issues/{index}/labels`; `DELETE .../labels/{id\|identifier}` | Body `{labels:[ids or names]}`; mixing IDs and names → 400. POST adds, PUT replaces, DELETE collection clears. Remove one: Gitea `DELETE .../labels/{numeric-id}` no body; Forgejo `DELETE .../labels/{identifier}` with JSON `{updated_at}` body. |
| `comments.list` | `GET /repos/{owner}/{repo}/issues/{index}/comments`; `GET /repos/{owner}/{repo}/issues/comments` | Per-issue endpoint accepts only `since`/`before` and is **not paginated**: fetch once, slice locally with offset cursor. Repo-wide list supports `page`/`limit`. |
| `comments.get` / `.create` / `.update` / `.delete` | `GET /repos/{owner}/{repo}/issues/comments/{id}`; `POST /repos/{owner}/{repo}/issues/{index}/comments` (201); `PATCH /repos/{owner}/{repo}/issues/{index}/comments/{id}` (200); `DELETE /repos/{owner}/{repo}/issues/comments/{id}` (204) | Create/update body `{body}`. Parent derived from HTML `issue_url` / `pull_request_url` or route context. |
| `comments.replies` | P·d | No reply linkage/endpoint; reply create posts top-level with `inReplyToId: null` + warning. |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | `GET`/`POST /repos/{owner}/{repo}/labels`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/labels/{id}` | List `page`, `limit` (Forgejo adds `sort`); create `{name, color (required), description, exclusive}` (201); update `{name, color, description, exclusive, is_archived}`. |
| `labels.setOnItem` | Issue label endpoints above; PR via PATCH `labels[int]` | Resolve canonical label names → numeric IDs using cached repo label map (invalidated on label mutations). |
| milestones | `GET`/`POST /repos/{owner}/{repo}/milestones`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/milestones/{id}` | List `state`, `name`, `page`, `limit`; body `{title, description, due_on, state}`. Host has `id` but no `number`. |
| `hostSideSearch` | P·d | `GET /repos/search` + issue list `q`; no PR search/global search. |

**Host-specific rules and quirks**

- IDs/UIDs: repo `id` stringified decimal; PR/issue `id` host global id, `number` repo-local index, UID `<owner>/<repo>#<number>`; comment `id`; milestone has no `number` — use host `id` for `MilestoneRef.id` and UID `<owner>/<repo>#milestones/<id>`; `MilestoneSelector.number` unsupported (select by id/title).
- State/merge: host PR `state` is `open|closed`; when `merged` true (or `merged_at`/`merged_by`/`merge_commit_sha`), canonical state is `merged`. Issue states `open|closed`. Unknown states preserved raw, never coerced.
- Normalizations: `name` slug from host `name`; `owner` from path; URLs from `html_url` (never API `url`); `description` empty→null; label color strip `#` and uppercase (bare 6-hex); timestamps to UTC. Defaults: `pushedAt=null` (do not substitute `updated_at`), `isDisabled=false`, `License.key/spdxId=null` (Gitea name list only; Forgejo no license → null), `PR.commentsCount=null`, `Issue.commentsCount=null` until verified, `Issue.stateReason` omitted, `Issue.isInternal=false`, `Issue.closedBy=null`, `Comment.isSystem=false`, `Comment.isInternal=false`, `Comment.inReplyToId=null`, `Label.default=false`.
- Due dates: read RFC3339 `due_date` as its UTC calendar date (`YYYY-MM-DD`), preserve original in `raw`; write `YYYY-MM-DD` as `<date>T23:59:59Z`; clear via `unset_due_date: true`. Fixture gate pins timezone behavior.
- Pagination: `page` + `limit`, canonical default 30 clamped to host max 100, always send explicit `limit`. Detect next via `Link` first, `x-total-count` fallback, then full-page heuristic. Per-issue comments and any non-paginated endpoint: fetch-all + local slice.
- Rate limits: `rateLimitStrategy: none`; no documented rate-limit headers/quotas; parse headers only if observed; 429 handled by safe-method backoff.
- Errors: extractor `message` (Forgejo typed `APIError*`/`quotaExceeded` fields where present); non-JSON → status-derived. Overrides: 412 → `ConflictError`, 423 → `ConflictError`, Forgejo 413 → `RateLimitError` (not auto-retried), 409 conflict body preserved in `raw`, other 4xx → `UpstreamError`; no new error classes.
- Feature flags: `has_issues` → `issues`, `has_pull_requests` → `pullRequests`, `has_wiki` → `wiki`; `labels` and `milestones` always true; `discussions` false (no API). Snapshot from GET repo and cache.
- Gitea vs Forgejo explicit divergences: PR list params (`base_branch` vs `base`+`head`); issue/PR/label sort; `/user/repos` `order_by`; create-time reviewers (Gitea yes, Forgejo follow-up); merge JSON key handling; lock body key; label single-removal path/body; optimistic-lock field (`content_version` vs `updated_at`); repo fields (`has_code`/licenses/mirror creds vs wiki fields/more merge styles); Forgejo 413 quota/typed errors. Gate these by HostId in the quirks table only.

**Default interpretations for unverified facts**

- `defaultBranchProtected`: fixture-gated — perform companion `GET /repos/{owner}/{repo}/branches/{default_branch}` on single-repo get and read `protected`; return `null` on 404/403 or if endpoint shape differs; list responses return `null`.
- Deleted-fork PRs: if `head.repo` is null, set `sourceRepo=null` (do not synthesize from `repo_id`); transcription fixture pins payload; live capture may confirm later.
- Draft prefixes: implement only `WIP:` and `[WIP]` (case-insensitive) for read fallback and `WIP:` for write; custom prefixes are not probed/discovered.
- PR milestone clear: throw validation error before HTTP rather than sending ignored `milestone: 0`; fixture-gated until a verified workaround exists.
- `openIssues`: map `open_issues_count` as-is (possible PR inclusion noted); fixture pins semantics. Repo list order/scope: enumerate owned via `/user/repos`, user/org via namespace endpoints, search via `/repos/search`; no single all-scope call.
- Fixture-gated items: subpath URL rewriting, exact List/x-total headers, Forgejo quota shape, branch-protection shape, label-removal versions, `archive` guards.

### 6.2 Bitbucket Cloud (`bitbucket`)

**Overview.** Bitbucket Cloud only (`apiBaseUrl` `https://api.bitbucket.org`, API path `/{v}` with `v=2.0` → `/2.0`). Auth: `pat` and `oauth` both `Authorization: Bearer <token>` (no Basic email:token, no app passwords); `Accept: application/json`, User-Agent. JSON bodies; workspace-scoped addressing `{workspace}/{repo_slug}` (slugs or UUIDs). Issue Tracker and Wiki APIs were removed (CHANGE-3401) — all issue capabilities error before HTTP. Pagination follows opaque `next`; filtering/sorting use BBQL `q` and `sort`. `RawEnvelope.source: 'bitbucket.rest'`.

**Endpoint map** (paths relative to `/2.0`)

| Operation | Method + path | Key query/body fields and notes |
|---|---|---|
| `repos.list` | P·d: `GET /user/workspaces` → `GET /repositories/{workspace}` | Per-workspace `role=admin\|contributor\|member\|owner`, `q`, `sort`, `pagelen`, `page`. No global repository list. |
| `repos.get` | `GET /repositories/{workspace}/{repo_slug}` | UUIDs accepted in either segment. |
| `repos.create` | `POST /repositories/{workspace}/{repo_slug}` | JSON repository representation `{scm:"git", name, description, is_private, mainbranch, ...}`; accept 200 or 201. |
| `repos.update` | `PUT /repositories/{workspace}/{repo_slug}` | Upsert-style JSON representation; `name` change may move slug (`Location` header); no PATCH. |
| `repos.archive` / `repos.unarchive` | unsupported | No archive field or path. |
| `repos.delete` | `DELETE /repositories/{workspace}/{repo_slug}` | 204; destructive gate. |
| `repos.readme` | unsupported | No README endpoint; `/src` lacks blob sha/htmlUrl and server README resolution. |
| `repos.internalVisibility` | unsupported | Only `is_private` → public/private. |
| `pullRequests.list` | `GET /repositories/{workspace}/{repo_slug}/pullrequests` | Repeatable `state=OPEN\|MERGED\|DECLINED\|SUPERSEDED` (default `OPEN`), `q` BBQL, `sort`, `pagelen`, `page`; default request adds `fields=+values.closed_on` (+ `values.reviewers` if verified). |
| `pullRequests.get` | `GET /repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}` | Add `fields=+closed_on` and `fields=+reviewers` to force canonical fields. |
| `pullRequests.create` | `POST /repositories/{workspace}/{repo_slug}/pullrequests` | JSON `{title, source:{branch:{name}, repository?}, destination:{branch:{name}}, description, draft, reviewers:[{uuid}], close_source_branch}`; 201. |
| `pullRequests.update` | `PUT /repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}` | Open PRs only; JSON mutable fields (`description`, branches, title/draft fixture-gated); 200. |
| `pullRequests.merge` / `.mergeSquash` / `.mergeRebase` | `POST /repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}/merge` | JSON `{type:"pullrequest_merge_parameters", message, close_source_branch, merge_strategy}`; `merge_commit` (merge), `squash`, `rebase_merge` (rebase); fast-forward variants raw-only. Query `async=false`. Sync 200; async/queued 202 + `Location`; poll task link (1s→2s→4s→5s cap, respect Retry-After, `mergeWaitMs` default 60000), 202 pending/200 terminal, then GET PR and require merged state. 409/503/555 surface as errors; 555 → `HostUnavailable` retryable. |
| `pullRequests.close` | `POST /repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}/decline` | 200; host state `DECLINED` → canonical `closed`; 555 possible. |
| `pullRequests.reopen` | unsupported | No reopen path; only open PRs mutable. |
| `pullRequests.requestReviewers` | unsupported | Reviewers set at create only; no post-create reviewer mutation endpoint. |
| `pullRequests.setLabels` / `.setAssignees` / `.setMilestone` | unsupported | No label, assignee, or milestone fields/APIs; canonical arrays `[]`, milestone `null`. |
| `pullRequests.draft` | P·e | Create accepts/reads `draft`; toggling draft on update throws before HTTP (PUT mutability unverified). |
| `pullRequests.setTargetBranch` | `PUT /repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}` | Update `destination.branch.name` (and `source.branch.name`) on open PRs; exact body fixture-gated. |
| `pullRequests.mergeQueue` | P·e | Native `/merge-queues` endpoints exist only as raw/async merge status; canonical queue operations error before HTTP (no canonical queue capability). |
| issues (`issues.*`, all 14) | unsupported | Issue Tracker API removed (CHANGE-3401); ignore legacy `has_issues`; no canonical Issue payload; calls throw before HTTP. |
| `comments.list` / `.get` / `.create` / `.update` / `.delete` | `GET`/`POST /repositories/{workspace}/{repo_slug}/pullrequests/{id}/comments`; `GET`/`PUT`/`DELETE .../comments/{comment_id}` | PR-parent only; issue-parent calls error before HTTP. List `q`, `sort`, `pagelen`; filter out entries with `inline` anchor from canonical results. Create/update JSON `{content:{raw:"..."}}`; delete 204. |
| `comments.replies` | P·d | Reply linkage read from `parent`; until reply-create wire shape is fixture-verified, reply create posts top-level with `inReplyToId: null` + warning. |
| `labels.*` / `milestones` / `assignees.set` | unsupported | No label/milestone/assignee APIs or fields anywhere. |
| `hostSideSearch` | unsupported | No issue search after Issue Tracker removal; workspace code search is host-only/out of canonical scope. |

**Host-specific rules and quirks**

- IDs/UIDs: repo and actor `id` are UUID strings; repo UID/fullName = `full_name`; PR `id=String(id)` is repo-local, `number=id`, UID `<full_name>#<id>`; comment `id=String(int64)`, UID `<repo>#<pr-id>/comments/<id>`. Actor: `id`/uid=`uuid`, `login=nickname` (legacy `username` fallback), `name=display_name`, `url=links.html.href`; nickname is non-unique/non-URL-safe (documented caveat).
- State aliases: `OPEN`→`open`, `MERGED`→`merged`, `DECLINED` and `SUPERSEDED`→`closed` (host state preserved in `raw`). `closed_on` supplies `closedAt` (all closed variants) and `mergedAt` (merged only); `closed_by` supplies `mergedBy` only when merged; `mergeCommitSha` from `merge_commit.hash`.
- Repo normalization: visibility `is_private`; `defaultBranch=mainbranch.name` (null if empty); `url=links.html.href`; `isFork` = `parent` present; clone URLs from `links.clone` (HTTPS/SSH labels fixture-gated); `isArchived=false`, `isDisabled=false`, `isTemplate=false`, `homepage=null`, `topics=[]`, `stars=0`, `forks=0`, `watchers=null`, `openIssues=0`, `license=null`, `pushedAt=null`, `defaultBranchProtected=null`.
- PR normals: `body` from `rendered.description.raw` (fallback top-level `description` fixture-gated); `assignees=[]`, `labels=[]`, `milestone=null`, `locked=false`; `commentsCount=comment_count`; `url=links.html.href`; `sourceRepo` from `source.repository` (condensed embedded repo may omit fields).
- Pagination: collection envelope `{values, next, previous, page, pagelen, size}`; canonical default 30 clamped to max 100 and sent as `pagelen`; advance only via `next` (absence = end); wrap opaque `next` in host-bound `grb_<base64url-json>` cursor after same-origin/API-path validation; never construct pagination URLs.
- Rate limits: map `X-RateLimit-Limit` → `limit` (total, NOT remaining), `X-RateLimit-Resource` → `resource`; ignore `X-RateLimit-NearLimit` for exhaustion; `remaining`/`resetAt` stay undefined unless present; 429 uses bounded backoff (no assumed Retry-After).
- Errors: extractor `error.message` (detail `error.detail`, id `error.id`); non-JSON (e.g. HTML 401) → status-derived message; overrides 410 → `NotFoundError`, 555 → `HostUnavailable` (retryable); 409/503 canonical errors; 403 rate-limit only with recognized signal/exhaustion else `PermissionError`.
- Feature flags: `issues=false`, `pullRequests=true`, `labels=false`, `milestones=false`, `discussions=false`, `wiki=false`; ignore legacy `has_issues`/`has_wiki`. Repo-scoped calls on false flags error before HTTP.
- Merge behavior: no automatic retry on POST merge; a queued re-POST is safe and returns the same task link; 200/202 handled via the polling protocol; task-status link must be same-origin, else `UpstreamError`.

**Default interpretations for unverified facts**

- `body`: use `rendered.description.raw` when present, else top-level `description`; write `description` on create/update; transcription fixture pins observed shape.
- `comments.replies`: implement top-level degrade (inReplyToId null + warning) as default; fixture pins whether `parent.id` reply create is accepted, then enable reply linkage.
- Draft toggling: throw before HTTP on update; create passes `draft` and reads it back.
- Actor kind: default `user`; fixture-gated mapping of account types (`user`/`team`/workspace).
- Update mutability: send only fields being changed on PUT; prove acceptance against fixture; 201 create and body-less/missing fields accepted; fixture pins PUT response.
- `mergeability/checks`: not implemented as a canonical capability; host-only raw; 429 handled generically.

### 6.3 Gitee (`gitee`)

**Overview.** Gitee.com OpenAPI v5 only (`apiBaseUrl` `https://gitee.com`, path `/api/{v}` with `v=5` → `/api/v5`); Enterprise v8/self-hosted/Gitee Team are out of scope. Auth: **no `Authorization` header** — `access_token` query param on GET/DELETE, `access_token` form field on form-encoded writes, `access_token` query fallback on JSON-bodied writes (label-array endpoints); User-Agent required in practice. Encodings: `application/x-www-form-urlencoded` for documented formData writes; `application/json` array-of-names body for issue/PR label set endpoints. Swagger and live responses drift (PR `head`/`base` are live objects, issue numbers are alphanumeric strings). `RawEnvelope.source: 'gitee.rest'`.

**Endpoint map** (paths relative to `/api/v5`)

| Operation | Method + path | Key query/body fields and notes |
|---|---|---|
| `repos.list` | `GET /user/repos`; `GET /orgs/{org}/repos`; `GET /users/{username}/repos`; `GET /enterprises/{enterprise}/repos` | `visibility`, `affiliation`, `type`, `sort`, `direction`, `q`, `page`, `per_page`. |
| `repos.get` | `GET /repos/{owner}/{repo}` | Source of feature flags. |
| `repos.create` | `POST /user/repos` or `POST /orgs/{org}/repos` | formData: `name` required, `description`, `homepage`, `has_issues`, `has_wiki`, `auto_init`, `private`, or `public=0\|1\|2` (2 = internal); 201. |
| `repos.update` | `PATCH /repos/{owner}/{repo}` | formData; **`name` required** (non-partial), `description`, `homepage`, `has_issues`, `has_wiki`, `private`, `default_branch`, `pull_requests_enabled`; only `private` visibility writable; 200. |
| `repos.archive` / `repos.unarchive` | unsupported | No archive endpoint or field in v5. |
| `repos.delete` | `DELETE /repos/{owner}/{repo}` | 204; destructive gate. |
| `repos.readme` | `GET /repos/{owner}/{repo}/readme?ref=` | `Content` object with `encoding: base64`, `content`, `name`, `path`, `sha`, `html_url`. |
| `repos.internalVisibility` | P·d | Create via `public=2`; read booleans; update only `private`; public/internal transitions unsupported. |
| `pullRequests.list` | `GET /repos/{owner}/{repo}/pulls` | `state=open\|closed\|merged\|all` (default open), `head`, `base`, `sort`, `direction`, `since`, `milestone_number`, `labels` (comma names), `author`, `assignee`, `tester`, `page`, `per_page`; no draft filter. |
| `pullRequests.get` | `GET /repos/{owner}/{repo}/pulls/{number}` | `{number}` integer. |
| `pullRequests.create` | `POST /repos/{owner}/{repo}/pulls` | formData: `title`, `head`, `base` required; `body`, `milestone_number`, `labels` (comma names), `assignees` (reviewer usernames comma), `testers`, `draft`, `squash`, `security_hole`; 201. If reviewers requested, sequence create → `POST /pulls/{number}/assignees` → re-fetch (create `assignees` may be ignored). |
| `pullRequests.update` / `.close` / `.reopen` | `PATCH /repos/{owner}/{repo}/pulls/{number}` | formData `{title, body, state:"closed"\|"open", milestone_number, labels, draft, squash, security_hole}`; 200. No target branch, reviewers/assignees/testers, or milestone clear. |
| `pullRequests.merge` / `.mergeSquash` / `.mergeRebase` | `PUT /repos/{owner}/{repo}/pulls/{number}/merge` | formData `merge_method=merge\|squash\|rebase`, `prune_source_branch`, `close_related_issue`, `title`, `description`; 200 (untyped). Map `commitMessage` → `title`+`description` split; `deleteSourceBranch` → `prune_source_branch`; no expected-SHA guard. Probe: `GET /pulls/{number}/merge` (204/404). |
| `pullRequests.requestReviewers` | `POST`/`PATCH`/`DELETE /repos/{owner}/{repo}/pulls/{number}/assignees` | Host "assignees" are reviewers (审查人员). POST formData `assignees` (comma usernames, required) → 201; PATCH `reset_all` (admin only) → 200; DELETE query `assignees` (required) → 200. |
| `pullRequests.setLabels` | `GET`/`POST`/`PUT /repos/{owner}/{repo}/pulls/{number}/labels`; `DELETE /pulls/{number}/labels`; `DELETE /pulls/{number}/labels/{name}` | POST add (201) / PUT replace (200) take **JSON array of label-name strings**; collection DELETE clears; named DELETE removes one. |
| `pullRequests.setAssignees` | P·e | Host assignees mean reviewers; canonical PR assignee write throws before HTTP (`PullRequest.assignees=[]`). |
| `pullRequests.setMilestone` | `PATCH /repos/{owner}/{repo}/pulls/{number}` | formData `milestone_number` (int). Clearing (null) unverified → throw validation error before HTTP. |
| `pullRequests.setTargetBranch` | unsupported | PATCH has no `base` field; base is create-only. |
| `pullRequests.draft` | S | `draft` boolean on create and PATCH; response `draft`. |
| `issues.list` | `GET /repos/{owner}/{repo}/issues` | `state=open\|progressing\|closed\|rejected\|all`, `labels` comma, `sort`, `direction`, `since`, `page`, `per_page`, `milestone`, `assignee`, `creator`, `q`, `security_hole`. |
| `issues.get` | `GET /repos/{owner}/{repo}/issues/{number}` | `{number}` is case-sensitive alphanumeric string (e.g. `IL430Z`), no `#`. |
| `issues.create` | `POST /repos/{owner}/issues` | **Owner-only path**; formData `repo` + `title` required, `body`, `assignee` (single username), `collaborators`, `milestone` (int), `labels` (comma), `issue_type`, `security_hole`; 201. |
| `issues.update` / `.close` / `.reopen` | `PATCH /repos/{owner}/issues/{number}` | **Owner-only path**; formData `repo` + `title`, `state:"open"\|"closed"`, `body`, `assignee`, `collaborators`, `milestone`, `labels`, `security_hole`; 200. No `rejected` write, no issue_type/priority/deadline. |
| `issues.lock` / `issues.transfer` | unsupported | No lock or issue-transfer endpoint/field. |
| `issues.setLabels` | `GET`/`POST`/`PUT`/`DELETE /repos/{owner}/{repo}/issues/{number}/labels`; `DELETE .../labels/{name}` | POST add (201) / PUT replace (200) take **JSON array of names**; collection DELETE clears (204); named DELETE accepts comma-separated names (204). |
| `issues.setAssignees` | `PATCH /repos/{owner}/issues/{number}` | Single `assignee` username; >1 canonical assignees → throw validation error before HTTP; clear sends empty `assignee` form field (fixture-gated). |
| `issues.setMilestone` | `PATCH /repos/{owner}/issues/{number}` | formData `milestone` (int); clear (null) unverified → throw validation error before HTTP. |
| `comments.list` | Issue: `GET /repos/{owner}/{repo}/issues/{number}/comments`; PR: `GET /repos/{owner}/{repo}/pulls/{number}/comments?comment_type=pr_comment` | Issue query `since`, `page`, `per_page`, `order`; PR query `page`, `per_page`, `direction`, `comment_type=pr_comment` (always filter out diff comments). |
| `comments.get` / `.create` / `.update` / `.delete` | Issue: `POST .../issues/{number}/comments` (201), `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/issues/comments/{id}`; PR: `POST .../pulls/{number}/comments` (201), `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/pulls/comments/{id}` | Create/update formData `{body}`; DELETE 204. Issue uses `Note`, PR uses `PullRequestComments`. |
| `comments.replies` | P·d | `in_reply_to_id` may be read; no documented reply-create parameter → create top-level with `inReplyToId: null` + warning. |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | `GET`/`POST /repos/{owner}/{repo}/labels`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/labels/{name}` | List is **unpaginated** (returns all; local slice); create formData `name` + `color` (required 6-hex) (201); update `PATCH /labels/{original_name}` formData `name`, `color` (200); delete 204. |
| `labels.setOnItem` | Issue/PR label endpoints above | Names only, JSON array body. |
| milestones | `GET`/`POST /repos/{owner}/{repo}/milestones`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/milestones/{number}` | List `state`, `sort=due_on`, `direction`, `page`, `per_page`; create formData `title` + `due_on` required, `description`, `state`; PATCH requires `title` + `due_on` again. `id` equals/echoes `number`. |
| `hostSideSearch` | P·d | `GET /search/issues` (`q`, `repo`, `label`, `state`, `author`, `assignee`, `language`, `sort`, `order`), `GET /search/repositories`, `GET /search/users`; issue list `q`; no PR search. |

**Host-specific rules and quirks**

- Issue/PR identity: issue `number` is an **alphanumeric string** (e.g. `IL430Z`, case-sensitive, no `#`); PR `number` is an integer; separate namespaces. UID issue `<repo>#<number-string>`, PR `<repo>!<number>` (host-native `!`). `Issue.number`/`Comment.parent.number` use widened `number | string`.
- State aliases: issue `progressing`→`open`, `rejected`→`closed`; PR `progressing`→`open`, `rejected`→`closed`, `merged` stays `merged`; unknown preserved raw. For canonical issue `state: 'open'`, query `state=all` and client-filter `open|progressing` (fixture-gated); closed matches `closed|rejected`.
- PR field normalizations: `head`/`base` live objects `{label, ref, sha, user, repo}` (schema says string — parse objects); `reviewers` ← host `assignees[]`; `assignees=[]` (unrepresentable); `testers` raw; `mergedBy=null`, `mergeCommitSha=null`, `commentsCount=null`, `closedAt=null` (`finished_at` unverified); `url=html_url`; labels/milestone embedded objects.
- Issue normalizations: `stateReason` omitted; `closedBy=null`; `closedAt=null` (`finished_at` unverified); `locked=false`; `assignees` 0/1 from `assignee` (multi unrepresentable; `collaborators` raw); `dueOn` read from `deadline` (calendar date, original raw), writes dropped+warn; `isInternal` from `security_hole` at create only, update toggle errors; types create-only, priority read-only raw; `url=html_url`; `commentsCount=comments`.
- Repo normalizations: `name` = host `path` slug (`human_name` raw); visibility from `public`/`private`/`internal` booleans; `url` derived `https://gitee.com/{full_name}` (strip `.git` from `html_url`); `cloneUrl=html_url`, `sshUrl=ssh_url`; license string → `{key:'', name:<string>, spdxId:null}`; `isArchived=false`, `isDisabled=false`, `isTemplate=false`, `topics=[]`; `defaultBranchProtected` via companion `GET /repos/{owner}/{repo}/branches/{default_branch}` → `protected` (null on failure, list responses null); timestamps `+08:00` → UTC `Z`.
- Milestone: `id` = host `number` (same value live); UID `<repo>#milestones/<number>`; due date truncated to date-only, raw preserved; `state` open/closed.
- Labels: UID name-based; `description=null`, `default=false`; color required on create, strip `#` and uppercase; update addressed by `original_name` (rename changes UID); `GET /labels` unpaginated → fetch-all + local offset cursor; enterprise-scope `url`/`repository_id` anomaly preserved raw.
- Pagination: `page` (default 1), `per_page` (host default 20, max 100) — canonical default 30 clamped to 100, always explicit. Detect next via `Link` first, else full-page heuristic; extra empty follow-up page is normal end with no cursor. Labels endpoint local-slice.
- Rate limits: `X-RateLimit-Limit` → `limit`, `X-RateLimit-Remaining` → `remaining`, `resetAt` undefined; never hardcode anonymous 60. `X-Request-Id` populates `hostRequestId` when present.
- Errors: extractor `message` (e.g. `{"message":"Not Found Project"}`), non-JSON → status-derived; 403 rate-limit only with recognized signal/exhaustion else `PermissionError`; token always redacted from query/form in logs and errors.
- Feature flags: `has_issues` → issues, `pull_requests_enabled` → pullRequests, `has_wiki` → wiki; labels/milestones true; discussions false. Snapshot from repo get, cache.

**Default interpretations for unverified facts**

- Issue open-state list filtering: send `state=all` and filter locally to include `progressing`; fixture-gated; if fixture proves `state=open` includes progressing, switch to host filter.
- `finished_at` → `closedAt` mapping: default `null`; fixture may pin it to closed time later.
- PR milestone clear / issue milestone clear: throw validation error before HTTP until fixture shows a clear encoding; fixture pins.
- `defaultBranchProtected`: companion branch GET is the default; failure/absent shape yields `null`; fixture-gated.
- `comments.replies`: top-level degrade with warning; fixture pins whether `in_reply_to_id` write is accepted.
- Gitee auth/URLs: `access_token` query on GET/DELETE, form on form writes, query fallback on JSON writes; no `Authorization` header; self-hosted/v8 excluded.
- Fixture gates: live PR payload shapes, issue-number case/format, pagination/error/token redaction, `security_hole` type, label scope.

### 6.4 GitCode (`gitcode`)

**Overview.** GitCode/AtomGit shared v5 contract (`apiBaseUrl` `https://api.gitcode.com`, path `/api/{v}` with `v=5` → `/api/v5`). Auth: `Authorization: Bearer <token>` for `pat` and `oauth` (docs also allow `PRIVATE-TOKEN`/query, but the profile uses Bearer); `Accept: application/json`, User-Agent. Most writes JSON; label create/update are documented form-urlencoded. Issue create/update use **owner-only paths** (`/repos/{owner}/issues...`) with required `repo` body field. Docs/OpenAPI conflict on scalar types and state spellings — fixture capture is a hard gate before freezing decoders. `RawEnvelope.source: 'gitcode.rest'`.

**Endpoint map** (paths relative to `/api/v5`)

| Operation | Method + path | Key query/body fields and notes |
|---|---|---|
| `repos.list` | `GET /user/repos`; `GET /users/{username}/repos`; `GET /orgs/{org}/repos`; `GET /search/repositories` | `page`, `per_page`; search requires auth per docs. |
| `repos.get` | `GET /repos/{owner}/{repo}` | Normalize visibility bool/0-1 + `internal`. |
| `repos.create` | `POST /user/repos` or `POST /orgs/{org}/repos` | JSON `{name, description, private/public, default_branch:"main", repository_type,...}`. |
| `repos.update` | `PATCH /repos/{owner}/{repo}` | JSON `{name, description, homepage, default_branch, tags, visibility...}`; `name` required on some doc pages; re-fetch if response partial. |
| `repos.archive` / `repos.unarchive` | P·e: `PUT /org/{org}/repo/{repo}/status` | Org-only singular path; body `{status:2}` archive / `{status:0}` unarchive. Personal/unknown-owner repos throw before HTTP when owner type known to be personal; otherwise map endpoint 404 to error. |
| `repos.delete` | `DELETE /repos/{owner}/{repo}` | Destructive gate. |
| `repos.readme` | unsupported | No README-content endpoint; `readme_url` is only a pointer. |
| `repos.internalVisibility` | P·d | Normalize `internal`; write unclear → degrade to private with warning/raw; inconsistent semantics fall back to private. |
| `pullRequests.list` | `GET /repos/{owner}/{repo}/pulls` | `page`, `per_page`, `state`; normalize legacy list schema (`iid`, `project_id`, `source_branch`, `target_branch`, `diff_refs`) into canonical PR, rest raw. |
| `pullRequests.get` | `GET /repos/{owner}/{repo}/pulls/{number}` | Detail schema; normalize legacy/detail. |
| `pullRequests.create` | `POST /repos/{owner}/{repo}/pulls` | JSON `{title, head, base, body, draft, labels, assignees, milestone, fork_path}`; response partial → re-fetch GET PR. |
| `pullRequests.update` / `.close` / `.reopen` / `.setLabels` / `.setAssignees` / `.setMilestone` | `PATCH /repos/{owner}/{repo}/pulls/{number}` | JSON `{title, body, state, milestone, labels, draft}`; update response small → re-fetch GET PR. Close/reopen send `state:"close"\|"reopen"` and verify read-back (fixture-gated). Labels also via `GET`/`POST`/`PUT /pulls/{number}/labels`, `DELETE .../labels/{name}`. Assignees via `POST`/`PATCH`/`DELETE /pulls/{number}/assignees`. |
| `pullRequests.merge` / `.mergeSquash` / `.mergeRebase` | `PUT /repos/{owner}/{repo}/pulls/{number}/merge` | JSON `{merge_method:"merge"\|"rebase", squash:true, squash_commit_message}`; 200 `{sha, merged, message}` (`sha` transient only). Probe `GET /pulls/{number}/merge` → `{message}`. |
| `pullRequests.requestReviewers` | `POST`/`DELETE /repos/{owner}/{repo}/pulls/{number}/reviewers` | Body reviewers; option endpoint `.../option_approval_reviewers`; approval state raw. |
| `pullRequests.setTargetBranch` | P·e | No documented base change on update; always throws before HTTP (create-time `base` only). |
| `pullRequests.draft` | S | `draft` bool on create/update and response. |
| `issues.list` | `GET /repos/{owner}/{repo}/issues` | `state=open\|closed\|all`, `labels` comma, `sort`, `direction`, `since`, `page`, `per_page`, `milestone`, `assignee` (ID), `creator`, `search`. |
| `issues.get` | `GET /repos/{owner}/{repo}/issues/{number}` | Normalize `opened`/`open` → `open`. |
| `issues.create` | `POST /repos/{owner}/issues` | **No `{repo}` path segment**; JSON body includes required `repo` plus `{title, body, assignee, labels, milestone, security_hole}`. |
| `issues.update` / `.close` / `.reopen` / `.setAssignees` / `.setMilestone` | `PATCH /repos/{owner}/issues/{number}` | **No `{repo}` path**; JSON body includes `repo` plus `{title, body, state:"close"\|"reopen", assignee, labels, milestone, security_hole}`. Single `assignee`; >1 errors before HTTP; clear sends null/empty (fixture-gated). |
| `issues.lock` / `issues.transfer` | unsupported | UI lock only, no documented API endpoint/field; no issue transfer endpoint. |
| `issues.setLabels` | `GET`/`POST`/`PUT /repos/{owner}/{repo}/issues/{number}/labels`; `DELETE .../labels/{name}` | Body labels names (array/comma per endpoint; fixture pins); collection clear via DELETE. |
| `comments.list` / `.get` / `.create` / `.update` / `.delete` | `GET`/`POST /repos/{owner}/{repo}/issues/{number}/comments`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/issues/comments/{id}` | Canonical comments are issue comments only; body `{body}`; PR-parent comment calls (and PR thread endpoints) error before HTTP. |
| `comments.replies` | P·d | No issue-comment reply endpoint/field; create top-level with `inReplyToId: null` + warning. |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | `GET`/`POST /repos/{owner}/{repo}/labels`; `PATCH`/`DELETE /repos/{owner}/{repo}/labels/{original_name\|name}` | No GET-by-name: `labels.get` P·d = list + exact match (cached per repo). Create form-urlencoded `name`, `color` (required), 201; update `PATCH /labels/{original_name}` form-urlencoded `name`, `color`; delete 204. |
| `labels.setOnItem` | Issue/PR label endpoints; `PUT /repos/{owner}/{repo}/project_labels` | Replace/bulk-set names (empty clears); project_labels raw. |
| milestones | `GET`/`POST /repos/{owner}/{repo}/milestones`; `GET`/`PATCH`/`DELETE /repos/{owner}/{repo}/milestones/{number}` | List `state`, `sort=due_on`, `direction`, `page`, `per_page`; create `{title, description, due_on}`; PATCH not PUT. `number` is stable key. |
| `hostSideSearch` | S (fixture-gated) | `GET /search/repositories`; issue search via documented search-group endpoint pinned by transcription fixture plus repo issue list `search`. |

**Host-specific rules and quirks**

- IDs/UIDs: repo `id` stringified; PR `id` string/number else `String(number)`, `number` numeric, UID `<repo>!<n>`; issue `number` preserves numeric/string host value, UID `<repo>#<n>`; comment id normalized string.
- States: normalize `opened`/`open` → `open`, `closed` → `closed`; PR `merged` stays merged; milestone `active` → `open`; unknown spellings preserved raw and treated as fixture-gated (never coerced silently).
- Repo normalizations: visibility normalize bool/0-1 + `internal` (fallback private); default branch `main`; `topics=[]` (`tags`/`project_labels` raw); `homepage=null` when absent (fixture); license string `{key:'', name, spdxId:null}`; `pushedAt=null` where absent; `isArchived` from org archive status (`status=2`), else `false` until verified; `isDisabled=false`; `isTemplate=false`; `defaultBranchProtected=null`; URLs from `web_url`/`http_url_to_repo`/`ssh_url_to_repo`, constructed web URL.
- PR normalizations: refs/shas from head/base; single assignee wrapped to array; reviewers from `approval_reviewers`/`reviewers`; `mergeCommitSha=null` on re-fetch (transient from merge response only, raw); `mergedAt=null`, `closedAt=null`, `mergedBy=null`, `commentsCount=null` when absent (fixture-gated); `locked=false`; `url` constructed/`html_url`; testers/review_mode/mergeable_state/diff threads raw.
- Issue normalizations: `stateReason` dropped+warn (no field); `dueOn` unsupported; `isInternal` unsupported (`security_hole` ambiguous, not mapped); `locked=false`; `closedBy=null`; `closedAt=null` (`finished_at` unverified); priority/severity/enterprise custom fields raw; `url` constructed/`html_url`; single assignee read from `assignee` object, wrapped array.
- Labels: UID name-based; `description=null`, `default=false`; color strip `#` and uppercase; no get-by-name (list+exact match, cached per repo); rename via `original_name` changes UID; color required on create.
- Milestones: `number` is stable key → `MilestoneRef.id = String(number)`, UID `<repo>#milestones/<number>`; `due_on` date-only or offset timestamp normalized to canonical date/UTC with raw preserved; selectors by number/title; clear unverified → error before HTTP.
- Pagination: `page`/`per_page` (default 20, max 100; some search endpoints cap 50/100) — canonical 30 clamped, explicit `per_page`. Detect next by `Link` if present, else full-page heuristic; empty extra follow-up page is normal end. Encode `+` in `since`/date filters as `%2B`, normalize offsets to UTC.
- Rate limits: `rateLimitStrategy: none`; no documented headers; 429 retry safe methods only with bounded backoff.
- Errors: extractor `message`; non-JSON → status-derived; 412 → `ConflictError`; 409 conflict; 404 may mean private/no permission (do not infer existence); accept 200/201/202/204; no auto-retry on POST/PATCH.
- Feature flags: issues true, pullRequests true, labels true, milestones true, discussions false, wiki false (no documented wiki feature).
- Fixture gates: scalar types (`id`/`number` int vs string, `merged` bool vs int), state spellings, close/reopen read-back, org archive status, merge sha persistence, target branch, single-assignee clearing, comment schema, enterprise types/priority, auth query-token leakage.

**Default interpretations for unverified facts**

- Close/reopen: send `state:"close"` / `"reopen"` and re-fetch PR/issue to verify canonical state; if read-back does not match target, throw `UpstreamError` (never report false success); fixture pins actual spellings.
- Issue search: implement repository-scoped issue `search` parameter and `GET /search/repositories`; any additional documented search-group path is enabled only when the transcription fixture captures it (fixture-gated).
- Single-assignee clear: send `assignee: null` on issues (empty string fallback if fixture shows form-encoded); fixture-gated.
- `defaultBranchProtected`: default `null` (no documented branch-protection read); fixture may pin.
- Pagination next-signal: implement Link-if-present then full-page heuristic; no reliance on undocumented total headers.
- README/archive personal/mergeCommitSha: unsupported or transient as described above; fixture-gated until live capture confirms.

### 6.5 CNB (`cnb`)

**Overview.** `apiBaseUrl` default `https://api.cnb.cool`; no version path (`/{repo}/-/...`), `apiVersion` ignored. Auth: `Authorization: Bearer <token>`; required profile header `Accept: application/vnd.cnb.api+json`, User-Agent. `{repo}` is the full `owner/name` slug; web host `cnb.cool`, enterprise deployments via `apiBaseUrl` (`api.<host>`); `CNB_API_ENDPOINT` is not honored. Lists return **bare JSON arrays** with offset `page`/`page_size` (no Link/total/cursor). CNB exposes no independent issue/PR `id` (use `String(number)`). Issues and PRs split create/update fields across sub-resources; repo delete needs `x-cnb-identity-ticket`; merge can return HTTP 200 with `merged:false`. `RawEnvelope.source: 'cnb.rest'`.

**Endpoint map** (paths relative to API base)

| Operation | Method + path | Key query/body fields and notes |
|---|---|---|
| `repos.list` | `GET /user/repos`; `GET /users/{username}/repos`; `GET /{slug}/-/repos` | `page`, `page_size` (default 10), `search`, `filter_type`, `role`, `flags`, `status`, `order_by`, `desc`; account scope chosen by endpoint. |
| `repos.get` | `GET /{repo}` + companion `GET /{repo}/-/git/head` | Head returns `{name, protected}` → `defaultBranch`, `defaultBranchProtected`. |
| `repos.create` | P·d: `POST /{slug}/-/repos` | JSON `{name, description, visibility:"public"\|"private"\|"secret"}`; 201 body-less → `GET /{repo}`. No template/README/default-branch inputs; owner/group slug only. |
| `repos.update` | P·d: `PATCH /{repo}` | JSON `{description, license, site, topics:[]}`; 200 body-less → `GET /{repo}`. `visibility`/`defaultBranch`/`name` dropped+warn (optional-field W4). |
| `repos.archive` / `repos.unarchive` | `POST /{slug}/-/settings/archive`; `POST /{slug}/-/settings/unarchive` | Scopes `repo-manage:rw` + `repo-code:rw`; 200; archived repo `status===1`, read-only. |
| `repos.delete` | `DELETE /{repo}` with `x-cnb-identity-ticket` | Destructive gate. Sequence: first DELETE without ticket returns a ticket (no deletion) → resend DELETE with `x-cnb-identity-ticket` header; fixture pins handshake shape. 200. |
| `repos.readme` | unsupported | No README endpoint; contents API lacks `htmlUrl`/README resolution. |
| `repos.internalVisibility` | unsupported | Only `Public\|Private\|Secret`; Secret is a distinct repo kind → maps to `private` with loss note + raw. |
| `pullRequests.list` | `GET /{repo}/-/pulls` | `page`, `page_size`, `state=open\|closed\|all` (default open), `authors`, `reviewers`, `assignees`, `labels`, `base_ref`, date ranges, `order_by`; no keyword; list omits reviewers. |
| `pullRequests.get` | `GET /{repo}/-/pulls/{number}` (+ `GET /{repo}/-/pull-in-batch?n=` if needed) | Detail `api.Pull`; companion batch/list fills list-only fields (created/updated/comment_count/assignees) on single-object reads; no N+1 in list. |
| `pullRequests.create` | P·d: `POST /{repo}/-/pulls` | JSON `{base, head, title, body, head_repo}`; 201. Follow-up sequence: `PUT /pulls/{n}/labels`, `POST /pulls/{n}/assignees`, `POST /pulls/{n}/reviewers` → `GET /pulls/{n}`. Non-atomic. |
| `pullRequests.update` | P·d: `PATCH /{repo}/-/pulls/{number}` | JSON `{title, body, state:"open"\|"closed"}`; 200. Labels/assignees via sub-resources; re-fetch after writes. |
| `pullRequests.merge` / `.mergeSquash` / `.mergeRebase` | `PUT /{repo}/-/pulls/{number}/merge` | JSON `{commit_message, commit_title, merge_style:"merge"\|"squash"\|"rebase"\|"fast_forward", force}`; 200 `{merged, message, sha}`. `merged:false` → `ConflictError` (preserve raw); `force` owner-only raw; no delete-source-branch/expected-sha. |
| `pullRequests.close` / `.reopen` | `PATCH /{repo}/-/pulls/{number}` | Body `state:"closed"` / `"open"` (fixture-gated values); 200 `api.Pull`. |
| `pullRequests.requestReviewers` | P·d: `POST`/`DELETE /{repo}/-/pulls/{number}/reviewers` | Body `{reviewers:[usernames]}` max 16; add/remove only (no replace/GET); 201/200 `api.Pull`. |
| `pullRequests.setLabels` | `GET`/`PUT`/`POST`/`DELETE /{repo}/-/pulls/{number}/labels`; `DELETE .../labels/{name}` | PUT replace, POST add, DELETE collection remove-all, DELETE by name remove-one; re-fetch `GET .../labels` after writes (singular-response anomaly). |
| `pullRequests.setAssignees` | `GET`/`POST`/`DELETE /{repo}/-/pulls/{number}/assignees` | Max 8; add/remove only; assignability `GET .../assignees/{assignee}` → 204. |
| `pullRequests.setMilestone` | unsupported | No milestones on CNB; PR milestone is `null`. |
| `pullRequests.setTargetBranch` | unsupported | No base/target mutation operation. |
| `pullRequests.draft` | P·e | `is_wip` is read-only; draft writes throw before HTTP. |
| `pullRequests.mergeQueue` | unsupported | No merge-queue API. |
| `issues.list` | `GET /{repo}/-/issues` | `page`, `page_size` (default 10, clamped `<0→10`, `>100→100`), `state=open\|closed`, `keyword`, `priority`, `labels`, `labels_operator`, `authors`, `assignees`, `closers`, date ranges, `order_by`; list omits `body`. |
| `issues.get` | `GET /{repo}/-/issues/{number}` | Returns `IssueDetail` (body, properties, statuses). |
| `issues.create` | P·d: `POST /{repo}/-/issues` | JSON `{title, body, assignees[] max 8, labels[] max 10, invisible, priority, start_date, end_date, work_mode}`; 201 `IssueDetail`. |
| `issues.update` | P·d: `PATCH /{repo}/-/issues/{number}` | JSON `{title, body, start_date, end_date, invisible, priority, state, state_reason}`; 200. Follow-ups: `PATCH /issues/{n}/assignees` (replace, max 8), `PUT /issues/{n}/labels` (replace, max 10) → `GET /issues/{n}`. Non-atomic. |
| `issues.close` / `.reopen` | `PATCH /{repo}/-/issues/{number}` | `state:"closed"` / `"open"`; `state_reason` accepted (`completed\|not_planned\|reopened`). |
| `issues.lock` / `issues.transfer` | unsupported | No lock or issue-transfer endpoint. |
| `issues.setLabels` | `GET`/`PUT`/`POST`/`DELETE /{repo}/-/issues/{number}/labels`; `DELETE .../labels/{name}` | PUT replace (max 10), POST add (max 10), DELETE collection → 204, DELETE by name → 200; re-fetch GET after writes. |
| `issues.setAssignees` | `GET`/`PATCH`/`POST`/`DELETE /{repo}/-/issues/{number}/assignees` | PATCH replaces (max 8 usernames); GET assignability `.../assignees/{assignee}` → 204. |
| `issues.setMilestone` | unsupported | No milestone fields/endpoints. |
| `comments.list` / `.get` / `.create` / `.update` | Issue: `GET`/`POST /{repo}/-/issues/{number}/comments`, `GET`/`PATCH .../comments/{comment_id}`; PR flattened: `GET`/`POST /{repo}/-/pulls/{number}/comments`, `GET`/`PATCH .../comments/{comment_id}` | List `sort=created\|-created\|updated\|-updated`, `page`, `page_size`. Create `{body, work_mode}` → 201; update `{body}`. |
| `comments.delete` | unsupported | No DELETE for issue, PR, or review comments. |
| `comments.replies` | P·d | Flattened issue/PR comments have no reply endpoint/field; create top-level with `inReplyToId: null` + warning (review-surface replies are raw-only). |
| `labels.list` | `GET /{repo}/-/labels` | `page`, `page_size`, `keyword` (fuzzy); bare `[]api.Label`. |
| `labels.get` | P·d | No GET-by-name: list + exact match (cache per repository; keyword is fuzzy). |
| `labels.create` / `.update` / `.delete` | `POST /{repo}/-/labels`; `PATCH /{repo}/-/labels/{name}`; `DELETE /{repo}/-/labels/{name}` | Create JSON `{name, color, description}` 201 (bare hex); PATCH `{new_name, color, description}` 200; DELETE 204 (removes associations). |
| `labels.setOnItem` | Issue/PR label sub-resource endpoints above | Re-fetch labels after writes. |
| `milestones` | unsupported | No milestone API/fields anywhere; issue milestone `null`. |
| `hostSideSearch` | P·d | `GET /search/public-repos` (`key`, `topN` max 100) + repo issue list `keyword`; no host-wide issue/PR search. |

**Host-specific rules and quirks**

- IDs/UIDs: repo `id` string, UID/fullName = path; PR/issue have no independent id → `id = String(number)`, `number` decimal parse (fixture gate; non-numeric errors); UID `<repo>#<number>`; comment `id` string, UID `<repo>#<parent>/comments/<id>`; parent kind from route (`issues`/`pulls`).
- States: PR `open|closed|merged`; issue `open|closed`; `state_reason` read `completed|not_planned|reopened` (`open` → undefined), write on PATCH; `issues.closeReason` supported.
- Visibility: `Public`→`public`, `Private`→`private`, `Secret`→`private` degrade + raw + loss note; `repos.internalVisibility` unsupported/error. Repo fields: defaultBranch/defaultBranchProtected via `/git/head`; `sshUrl=null`; `isFork=false` with note (unreliable `forked_from_repo`); `isDisabled=false`; `isTemplate=false`; `watchers=null`; `openIssues=null` (verify); `pushedAt=null`; `License.spdxId=null` (string name only); `topics` response is a string vs write `string[]` (parse comma string, fixture-gated); audience/flags/languages raw.
- PR normalizations: refs strip `refs/heads/`; `assignees`/`labels`/`reviewers` from detail or batch (not list); `labels` mapped name/color/description; `milestone=null`; `isDraft` from `is_wip` (read-only); `mergeCommitSha` transient from merge response (null on re-fetch/raw); `mergedAt=null` (unverified; `closed_at` conflated), `mergedBy=null`; `createdAt`/`updatedAt=null` when detail omits; `closedAt` direct/`closed_at`; `commentsCount` list/batch only; `locked=false`; `url` constructed `<web_url>/-/pulls/<number>`.
- Issue normalizations: `body` detail-only (list sets `null` + unrepresentable note); `closedAt` direct; `dueOn` ↔ `end_date`/`ended_at` (start/end date mapping; date truncation loss noted, raw preserved); `isInternal` ↔ `invisible`; `closedBy=null`; `milestone=null`; `locked=false`; priority/work_mode/custom properties/activities raw; `url` constructed `<web_url>/-/issues/<number>`.
- Actors: embedded `UserInfo` lacks id/url/kind → resolve `GET /users/{username}` with per-Provider cache; fallback `id=login`; `url=null`; kind default `user` (fixture-gated); no per-item enrichment in list responses (use cache/fallback), lookups only for single objects.
- Labels: UID name-based; `description` supported; `default=false`; color bare hex passthrough; rename via `new_name` changes UID; no GET-by-name; issue max 10 labels; re-fetch after item writes due to singular `Label` response anomaly. Scopes differ: label definitions `repo-notes:*`; applying labels `repo-issue:*`/`repo-pr:*`; comments `repo-notes:*`; archive needs `repo-manage:rw`+`repo-code:rw`; delete `repo-delete:rw`; enterprise license expiry blocks writes.
- Pagination: `page` default 1, `page_size` default 10, clamp max 100; bare arrays, no Link/total; canonical 30 clamped to 100 explicit; full-page heuristic; extra empty follow-up page ends and emits no cursor; cursor omitted from host (local offset in opaque `grb_` cursor).
- Rate limits: `rateLimitStrategy: none`; no documented headers/quotas; 429 on safe methods uses bounded backoff.
- Errors: extractor `errmsg`/`errcode`/`errparam` (e.g. `{"errcode":16,"errmsg":"..."}`); non-JSON → status-derived; HTTP 200 `{merged:false}` → `ConflictError` with message and preserved raw; 403 `PermissionError` unless recognized exhaustion; status overrides from #27 applied.
- Feature flags: issues true, pullRequests true, labels true, milestones false, discussions false, wiki false.

**Default interpretations for unverified facts**

- PR single-object read: compose detail `GET /{repo}/-/pulls/{n}` with batch/list lookup to fill list-only fields (`created_at`, `updated_at`, `comment_count`, `assignees`); lists never enrich per item; fixture-gated until live payload confirms.
- `mergedAt`: default `null`; if fixture confirms `closed_at` is merge time when merged, populate `mergedAt` and keep `closedAt`; `mergeCommitSha` stays transient-only.
- Repo delete handshake: first ticketless DELETE obtains ticket, second call with `x-cnb-identity-ticket` performs deletion; fixture pins exact response; if ticket missing, throw `UpstreamError` without retrying DELETE blindly.
- Draft writes: throw before HTTP; read `is_wip` directly.
- `topics`: parse response string by comma into array on read, send `[]string` on write; preserve raw string; fixture-gated.
- Actor lookup: cache per Provider, fallback `id=login`; `url=null` unless `/users/{username}` supplies; fixture-gated kind.
- Fixture-gated items: `CNB_API_ENDPOINT` ignored in favor of `apiBaseUrl`; `/git/head` fields, `openIssues`/`watchers`, state filter defaults, number parse, `{merged:false}` matrix, label anomalies, empty-page behavior, enterprise vs community scope.


## 7 Testing, fixtures, live smoke, and CI

Testing is hermetic by default. The six new Hosts start with transcribed fixtures labelled as such; recorded fixtures replace them only after credentials are provisioned. The contract suite is capability-aware and runs once per Host ID against the shared Provider contract. This chapter binds `packages/core/test/`, `scripts/*fixtures*`, and `.github/workflows/`.

### 7.1 Fixture corpus layout and schema

- Each of the eight Host IDs gets fixtures under `packages/core/test/fixtures/<host>/` — existing `github` and `gitlab`, plus `gitea`, `forgejo`, `bitbucket`, `gitee`, `gitcode`, `cnb`. Each corpus keeps the existing `manifest.json` and exchange-file format.
- `scenarios.ts` is extended to declare per-host applicability. A scenario is required for a host only when the host's capability descriptors make it applicable; universal IDs keep the same semantic names across hosts where the operation exists.
- Fixture schema remains `version: 1`. The following are additive optional fields:
  - `provenance: { kind: "recorded" | "transcribed", references: string[] }` — existing files without `provenance` are interpreted as `recorded`; new-host fixtures must declare it; `transcribed` requires at least one reference; `recorded` may carry references too.
  - `source.product` and `source.productVersion` — optional baseline labels, omitted rather than guessed when unverified.
- The loader accepts all eight Host IDs. `fixtures:lint`, the fixture-integrity tests, and manifest checks enumerate all eight and enforce scenario applicability per host rather than requiring every scenario on every host.
- Existing GitHub and GitLab fixture files remain byte-for-byte unchanged.
- The old 2 MB corpus ceiling is replaced by a documented soft target of 8 MB for the eight-host corpus; it is not a hard CI failure.

### 7.2 Transcribed fixtures vs recorded fixtures

- The initial corpus for the six new hosts is **transcribed** from official API documentation plus the live observations recorded in the five parity briefs. Transcriptions preserve the wire shape exactly: HTTP status, headers, query, JSON string bodies, and observed quirks. They are explicitly labelled `provenance.kind = "transcribed"` and cite the documentation/observation references.
- No fixture is falsely labelled `recorded`, and no fixture contains fake real tokens or real accounts. Canonical pseudo-identities and `.example.invalid` hosts are used throughout.
- When credentials and fixture accounts are later provisioned, the recorder may re-record a scenario and replace a transcribed fixture; the resulting file is labelled `recorded` and Git history preserves the earlier transcription and references.
- Existing GitHub/GitLab fixtures remain recorded and untouched.

### 7.3 Sanitization, redaction, and integrity gates

Every host corpus must pass the same six integrity mechanisms as v1:

1. manifest pinning;
2. per-body `bodySha256` checksums;
3. secret scan (no tokens, private keys, or real e-mail addresses);
4. sanitizer idempotency;
5. scenario coverage and orphan detection (now capability-aware per host);
6. no-network enforcement and `ENOMATCH` for unrecorded requests.

Additional requirements for the new hosts:

- Extend host-name replacement to all new hosts, replacing API/web host occurrences in fixture text with `*.example.invalid` while preserving paths.
- Sanitization and recording must remove credentials not only from auth headers and JSON keys, but also from query strings (`access_token`, `token`, `private_token`) and form-urlencoded bodies. Gitee's query/form token placement must never leave a secret in a fixture.
- `RecordedTransport` matching must normalize away credential-bearing auth material (headers/query/form) so replays work with the synthetic test token while fixtures remain credential-free. Adapter tests still assert the real request shape (including token placement) against the transport's recorded calls.
- Add secret-scan patterns for any new host token prefixes that are established from primary documentation; retain generic authorization/query/form token checks for all hosts even when no prefix is known.
- All new fixtures use the canonical pseudo-identities (`octo-org`, `demo-project`, `octo-user`, `octo-user@example.invalid`) and keep sanitizer idempotency byte-for-byte.

### 7.4 Host and product/version variants

- Gitea and Forgejo have separate fixture directories and separate contract runs even though they share one adapter implementation.
- Every documented Gitea/Forgejo divergence in the parity brief gets its own fixture/test coverage (merge request key spelling, label removal, lock body key, issue PATCH field, reviewer follow-up, feature flags, error/quota shape, etc.). Shared behavior can use one implementation and shared helpers, but both Host IDs are exercised.
- Baseline product/version information goes in `source.product` / `source.productVersion` when known. The adapter does not probe versions or auto-switch at runtime; unsupported or unverified versions do not get speculative branches.
- Self-hosted Gitea/Forgejo and GitLab deployments are covered by `apiBaseUrl` normalization/subpath unit tests, not new fixture hosts or extra Host IDs.
- Bitbucket Server/Data Center, Gitee Enterprise v8, GitCode/AtomGit enterprise APIs, and CNB enterprise/community identity variants remain out of scope.

### 7.5 Contract suite and test layers

- Generalize the provider test harness (`packages/core/test/support/harness.ts`) to construct any `HostId` through the registry/profile/capability plumbing rather than binary GitHub/GitLab branches. `CONTRACT_HOSTS` covers all eight hosts.
- Keep the existing provider-surface signature test: every adapter exposes the same Provider sub-providers and methods, with `host` and `remote` correctly identified.
- Split contract assertions into:
  - **Universal invariants** — repository get, PR list/get, cursor opacity, error normalization, raw escape hatch, no-network/ENOMATCH, and the shared Provider shape.
  - **Capability-aware conformance** — driven by `capabilitiesFor(host)` and the #26/#27 matrix:
    - `supported` → positive fixture-driven test;
    - `partial` + `degrade` → success plus documented degradation/drop-warning assertion;
    - `partial` + `error` or `unsupported` → preflight capability error with **zero transport requests**;
    - raw-only rows (e.g. `mergeQueue`) → tested as raw escape-hatch behavior;
    - repo-level feature flags → feature-detect tests using repository GET fixtures.
- Bitbucket is not required to run issue/label/milestone scenarios; its unsupported rows get zero-request preflight tests. Its PR/comment scenarios still participate.
- Gitee's alphanumeric issue numbers are tested explicitly under the `number | string` widening from #26.
- Existing GitHub/GitLab contract expectations remain unchanged and keep passing.
- Mapping unit tests live under `packages/core/test/unit/mapping/<host>/` and use inline host DTOs, never fixtures. Adapter tests live under `packages/core/test/adapters/<host>/` and replay fixtures. Surface tests extend to new Host IDs where config/host selection is exposed.

### 7.6 Per-host coverage and definition of done

For each new host adapter, definition of done includes:

1. Host ID registered across config, defaults, token env, registry, adapter/profile, capability descriptors, docs, and surface layers.
2. Every capability row matches #26/#27 behavior and has a test:
   - every `supported`/`partial/degrade` row has at least one adapter test driven by a fixture;
   - every `partial/error`/`unsupported` row has a preflight test asserting the normalized error and zero transport calls;
   - optional-field drop-warn/unrepresentable-field rules (W3/W4) and documented multi-call write sequences are asserted;
   - raw-only behavior is asserted where specified;
   - capability descriptors themselves are asserted against the #26 matrix.
3. Unit mapping tests cover canonical fields, nulls/missing fields, enum fallbacks, `raw`, and host quirks for all five canonical resources.
4. Adapter tests cover request method/path/query/body encoding, headers, canonical output, and error translation for each supported operation.
5. Fixtures cover:
   - every supported/partial capability scenario applicable to the host;
   - authentication/header wiring and Gitee query/form token placement (asserted on requests, never stored as secrets);
   - pagination mode(s) and last-page/opaque-cursor behavior, including unpaginated endpoints and local slicing where required;
   - host error envelopes, status overrides, non-JSON fallbacks, rate-limit/retry signals, and 200-hidden-failure cases (`merged: false` where applicable);
   - repository feature flags and disabled-feature behavior;
   - multi-call write flows and follow-up GETs;
   - host-specific quirks and version-divergent behavior in the Gitea/Forgejo pair.
6. Destructive operations are exercised only with recorded exchanges and `allowDestructive` enabled; they never run in default live smoke.
7. All fixtures pass manifest/checksum/secret-scan/idempotency/coverage/no-network checks; existing GitHub/GitLab fixtures and tests are unchanged.
8. `npm run check` (including `fixtures:lint`, coverage thresholds, typecheck, and surface tests) is green. New mapping/adapter code is included in the existing `c8` coverage thresholds.
9. Live smoke exists for the host and skips cleanly when token/target are absent; provisioning a live account is a follow-up, not a merge blocker.

### 7.7 Live smoke semantics and environment

- `npm run test:live` requires `GRB_LIVE=1`; otherwise all live tests skip without network access.
- Each host runs only when its token **and** target are configured. Missing either produces an explicit skip message and no failed assertion/network call.
- Primary token environment variables:
  - `GRB_GITHUB_TOKEN`, `GRB_GITLAB_TOKEN`
  - `GRB_GITEA_TOKEN`, `GRB_FORGEJO_TOKEN`, `GRB_BITBUCKET_TOKEN`, `GRB_GITEE_TOKEN`, `GRB_GITCODE_TOKEN`, `GRB_CNB_TOKEN`
- Fallbacks stay consistent with #25: `GITHUB_TOKEN`/`GH_TOKEN`, `GITLAB_TOKEN`/`GL_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`, `BITBUCKET_TOKEN`, `GITEE_TOKEN`, `GITCODE_TOKEN`, `CNB_TOKEN`.
- New hosts take a canonical repository target from `GRB_<HOST>_TARGET` (for example owner/repo, workspace/repo, or host path) and an optional `GRB_<HOST>_API_BASE_URL` override for self-hosted/enterprise base URLs. Existing GitHub/GitLab behavior remains compatible; `GRB_<HOST>_TARGET` may be supplied for them too. `GRB_LIVE_HOSTS` optionally filters a run to a comma-separated host list.
- Scheduled live smoke is **read-only**: repository/PR/issue/comment/label gets and lists for capabilities the host supports; no create, update, delete, comment posting, merge, or other mutation. It asserts structural/canonical invariants, not volatile values, and prints no response bodies or secrets.
- Write smoke is manual and explicitly separated behind a write flag (e.g. `GRB_LIVE_WRITES=1`), never scheduled and never required for PR CI.
- Add tests proving skip semantics with the env absent: no network attempts, no failures, explicit skip reporting.
- Token/account provisioning for the six new hosts is documented as a follow-up checklist, not a blocker.

### 7.8 Recorder and live drift verification

- Extend `scripts/record-fixtures.ts`, `scripts/verify-fixtures-live.ts`, and the relevant workflows to understand all eight hosts, using the #25/#27 profiles/auth logic rather than GitHub/GitLab conditionals.
- The recorder supports all new hosts, captures only expected statuses, sanitizes headers/query/form credentials, writes provenance (`recorded`) and updates the manifest. Re-recording a transcribed fixture replaces its provenance with `recorded`; references can be retained.
- Recording workflows remain manual `workflow_dispatch`, never commit, and upload changed fixtures as artifacts for human review.
- `fixtures:verify-live` supports the new hosts, skips hosts without token/target, replays only read-only GET exchanges, compares key paths only, and never edits fixtures. Drift in a transcribed fixture prompts manual review/re-recording.
- The scheduled workflow opens one tracker issue per drifted scenario only for hosts that actually ran with credentials; absent credentials skip cleanly.

### 7.9 CI and self-hosted Docker

- Default CI stays fully hermetic, tokenless, and networkless. Existing Node 22/24 matrix and jobs remain; test globs automatically pick up the new unit/adapter/contract test directories once added.
- `fixtures:lint` and fixture-integrity tests cover all eight hosts and capability-applicable scenario coverage.
- No Docker/service-container jobs are added to PR CI or the scheduled workflow for this expansion. Self-hosted Gitea/Forgejo/GitLab Docker-based live smoke is **explicitly deferred** to a separate follow-up; until then, self-hosted base-URL/subpath behavior is verified by unit tests and fixtures pin the documented product baselines.
- Live smoke workflow gains the new host choices/secrets/targets, but hosts without secrets skip cleanly. Recording remains manual/artifact-only.



---

## 8 Implementation slices and definition of done

Implementation is orchestrated in waves. Slices S1–S4 are the foundation and touch shared files; they run in dependency order. Slices S5–S9 are per-host adapters and may run in parallel after their S1–S4 dependencies are complete if interfaces are frozen. Slice S10 completes surfaces and integration. Every slice carries its tests and fixtures — no slice is "code now, tests later". No slice rewrites GitHub/GitLab behavior, edits their existing fixtures, or introduces host-native facades.

### Slice S1 — Host catalog, config, addressing, and auth profiles
- Extend `HostId` to the eight IDs; `HOST_DEFAULTS` and API-path templates for all eight (chapter 2); `apiBaseUrl` normalization/validation; display names; token env var fallback and precedence; repo-ref hostname map and targeted API-URL rejection.
- Keep `version: 1` and `RemoteEntry` shape unchanged (existing fields only). Keep `Credential` single-token and `TOKEN_KINDS` unchanged.
- Auth placement is profile-driven for all eight Hosts, including Gitee `access_token` query/form and CNB `Accept` header; unsupported token/host combinations fail before any request with `AuthError`.
- Tests: config validation/round-trip, default base URLs (including self-hosted override), hostname mapping, API-URL rejection, token precedence, and context/CLI/SDK display checks. **DoD:** v1 config fixtures still validate; new-host config valid entry tests pass; no hardcoded host switch left in `auth.ts`/`profileFor`.

### Slice S2 — Transport generalization, rate limits, redirects, errors, and merge polling
- Replace host conditionals with pure-data `HostProfile`s (base URL, API path, version header, Accept/UA, auth placement, rate-limit strategy/headers, request-id headers, optional idempotency header); add `HttpRequest` `encoding: 'json' | 'form'` with form serialization; add `'none'` rate-limit strategy and partial headers; remove informational GitHub rate-limit special-casing from `isRateLimitResponse` in favor of profile/error signals.
- Implement safe-method-only retries, 429 bounded exponential backoff without Retry-After, no auto-retry on the excluded statuses, same-origin GET redirect handling, per-host error profiles/status overrides, `HostUnavailableError` for 555, retention of raw error/status/host code/validation fields, secret redaction for headers/query/form, and optional `ProviderOptions.mergeWaitMs` for Bitbucket async merge polling.
- Tests: profile/auth header assertions, form encoding, rate-limit parsing per host, retry eligibility matrix, redirect policy, error mapping for every status override/non-JSON envelope/CNB `200 {merged:false}`, timeout and polling exhaustion, redaction of query/form tokens. **DoD:** transport tests green; GitHub/GitLab suite unchanged and green; no host-specific `if` in transport core except through profile tables/quirk helpers.

### Slice S3 — Capability descriptors, repository features, shared cursor/error utilities, and Gitee widening
- Register 6 × 55 capability descriptors matching chapter 4 exactly, plus feature-flag resolvers and per-host repository-capability caches for all eight Hosts.
- Add the provider-layer shared cursor/pagination helper (host-bound `grb_<base64url-json>` envelope; legacy GitHub/GitLab accepted; malformed/foreign rejected) and detection modes (numeric page+limit, Bitbucket opaque `next`, local offset, Link/total/full-page); unpaginated endpoint local slicing.
- Implement shared error normalization helpers (envelope extraction, status overrides, 200 body failure checks) and shared per-family utilities; keep `ADAPTERS` registry keyed by eight HostIds.
- Widen canonical types: `Issue.number` and `Comment.parent.number` to `number | string`; widen issue selectors; update SDK/CLI/server/surface serialization and exhaustive switches; keep PR numbers/selectors numeric. Add client-side `ValidationError` for non-numeric issue selectors on numeric hosts. Ensure `Issue.dueOn`/`isInternal` are documented/typed canonically.
- Tests: descriptor matrix snapshot against chapter 4; repo feature matrix; cursor round-trip/foreign/malformed/legacy; pagination detection per host; Gitee numeric-string issue number through model, SDK, CLI, server and contract signature tests. **DoD:** all existing GitHub/GitLab tests pass after adding widening; new capability/cursor tests pass; coverage thresholds apply to new directories.

### Slice S4 — Test/fixture infrastructure, sanitizer, live tooling
- Fixture schema optional `provenance`/`source`; loader/lint/integrity enumerate eight Hosts; add transcribed fixtures and references; update sanitizer and host replacements for all new hosts and query/form token redaction; implement credential-blind `RecordedTransport` replay.
- Generalize harness/contract around registry/profile with universal invariants and capability-aware assertions (S positive; P·d success + warning; P·e/U zero-request preflight; raw-only tests; repository feature flags); exempt Bitbucket issue/label/milestone scenarios; add Gitee `number|string` cases.
- Extend `scripts/fixtures-lint.ts`, `fixtures-integrity`, `scripts/verify-fixtures-live.ts`, `scripts/record-fixtures.ts` to eight Hosts (opt-in, never commit tokens); add skip-semantics tests and read-only live smoke harness.
- **DoD:** six integrity gates pass for all eight Hosts; GitHub/GitLab fixture files remain byte-identical; credential-blind replay test proves synthetic token works without secrets in fixtures; `fixtures:lint`, integrity and contract tests green.

### Slices S5–S9 — Host adapters, mappings, fixtures, and conformance
Each slice implements one adapter family or Host using shared S2/S3 utilities, the endpoint map in chapter 6, the chapter 4 capability rows, and the chapter 3 mapping:
- **S5 — Gitea/Forgejo** shared `adapters/gitea-forgejo/` and `mapping/gitea-forgejo/`, registered for both HostIds, with a per-Host quirk table covering all documented divergences (PR filters/reviewer creation, merge JSON key casing, lock reason key, issue PATCH concurrency field, label removal, repo field set, 2FA headers, `/version` detection only as metadata).
- **S6 — Bitbucket Cloud** PR/repo/comments-only adapter; async merge queue polling via `mergeWaitMs`; no issues/labels/milestones capabilities; 410→NotFound and 555→HostUnavailable; no fabricated issue data.
- **S7 — Gitee** API v5 adapter; query/form auth; Gitee number strings preserved; `/readme?ref=`; PR-only diff-comment exclusion; enterprise scope anomaly documented; no v8 mixing.
- **S8 — GitCode** v5 adapter; documented-vs-live conflicts resolved by fixture-gated defaults; PR review surfaces raw-only; label list+match; archive org-only path; merge response without persistent SHA handled honestly.
- **S9 — CNB** unversioned adapter; `Accept` header; `/git/head` companion GET for repo default branch/protection; state aliases and date mappings; `200 {merged:false}` failure; `x-cnb-identity-ticket` delete preflight/contract; `Secret` visibility fallback to private + raw; no fabricated actor IDs (lookup cache fallback).
- For each slice: mapping unit tests for inline DTOs and edge aliases; adapter fixture tests covering every S/P·d row and every P·e/U zero-request preflight; raw-only retention tests; host quirks tests; transcribed fixtures with manifest entries and provenance. **DoD:** all rows for that Host's columns pass capability-aware contract suite; no unverified path is called speculatively; live smoke skips clean without env; coverage thresholds met.

### Slice S10 — Surfaces, docs, and integration acceptance
- Update SDK/CLI/server surface tests and host enumerations for eight Hosts; update any host-ID switches, display strings, and health/rate-limit formatting.
- Update `GLOSSARY.md`, `docs/adr/0013–0016`, and add the cross-reference note to `docs/spec/v1.md`; confirm chapter 10 provenance links.
- Run the complete acceptance suite twice: hermetic check and skip-clean live smoke invocation without credentials.
- **Final DoD:** `npm run check` green (lint, format, typecheck, build, unit, adapter, contract, surface, coverage, fixtures:lint); fixture integrity tests green; 8-host contract suite green; existing GitHub/GitLab snapshots unchanged; no secrets or real tokens in the repo; all chapter 9 gates covered by a fixture or explicit contract test; final diff reviewed for accidental scope creep (no webhooks, sync/mirroring, host-native facades, Bitbucket Server, enterprise v8, Docker live jobs).

---


## 9 Verification gates and drift reconciliation

The following items were explicitly marked unverified in research. They are implementation and fixture gates, not blockers: each has a chosen implementation default in chapter 6 and a fixture that pins the assumed wire shape. Live capture later updates fixtures/prose only where actual behavior differs; it does not add speculative runtime branches.

### 9.1 Stale brief claims and spec/code drift for #29

- Research briefs sometimes say “40 `CapabilityId`s”; the current union has **55** (verified in `packages/core/src/provider/capabilities.ts`). Use 55.
- Briefs claiming canonical `Issue` lacks `dueOn`/`isInternal` are stale: current code `packages/core/src/model/issue.ts` defines both. `docs/spec/sections/02-canonical-model.md` §2.9 is stale; this expansion records both as canonical and reconciles the v1 text when v2 is adopted.
- Spec 04 §6 drifts from current descriptors for GitLab: `issues.closeReason`, `comments.replies`, `labels.default` are `degrade` in the spec but `unsupported`/`error` in `packages/core/src/provider/capabilities.ts`. Under the Q1 policy, #29 reconciles spec and code deliberately (spec §5.3/§6 semantics) and documents the chosen descriptor values.
- GitCode capability summaries differ between its brief's early table and §9; this resolution supersedes both where they differ (e.g. GitCode `issues.internal` U, `issues.closeReason` P·d, `comments.*` issue-only P·e, `mergeCommitSha` unrepresentable but merge rows S).
- Bitbucket brief proposals marking native queue / workspace code search as supported canonical capabilities are overridden: `mergeQueue` is P·e raw-only, `hostSideSearch` U.
- Gitee/GitCode/CNB briefs that call `Issue.number` always numeric or canonical-nullable-absent are superseded by Q3 Option A and the code-level `Issue.dueOn`/`isInternal` facts.

### 9.2 Unverified items as implementation/fixture gates (not blockers)

- **Gitee**: live payload shapes vs Swagger (PR head/base objects, extra/missing fields), issue-number formatting/case, `finished_at`/merged reopen semantics, PR assignee/reviewer/testers mapping, issue type create/read, security_hole internal write/toggle, label enterprise scope, pagination/error/token redaction; self-hosted/Team API unverified.
- **GitCode**: scalar types and state spellings (`opened`/`open`/`close`), close/reopen state read-back, org archive status, `merge_commit_sha` persistence, branch target update, single-assignee clearing, comment schema drift, enterprise issue types/priority, authentication query-token leakage; live fixtures required before freezing decoders.
- **CNB**: community vs enterprise identity/`CNB_API_ENDPOINT` behavior, actor lookup completeness, Secret visibility handling, `/git/head` fields, watchers/openIssues semantics, PR detail/list asymmetry and mergedAt/mergeCommitSha, 200 `merged:false`, filter defaults, comments delete/replies/internal, label single-get/default/anomalies, offset cursor behavior, rate limits and scope mapping (`repo-notes` vs `repo-issue`/`repo-pr`; archive requires `repo-manage:rw`+`repo-code:rw`), license-expiry write blocking, Wiki flag.
- **Gitea/Forgejo**: exhaustive product schema diff across supported versions, older versions and subpath URL rewriting, custom WIP prefixes, deleted-fork payloads, `commentsCount`/`openIssues` semantics, issue-list default type, PR milestone clear workaround, Forgejo label-removal version differences, archive/delete guards, branch-protection endpoint shape, hosted/proxy rate limits (no built-in rate-limit headers).
- **Bitbucket**: PR body mapping, actor login/uid/kind and uniqueness, create/PUT mutability, draft/title/target/reviewer mutation, comment reply/update/delete id scope and soft-delete behavior, `closed_on` field forcing, 429/Retry-After and non-JSON 401/403 handling, clone link labels, README htmlUrl, code-search metadata.

### 9.3 Transport and contract gates
- Gitea/Forgejo: subpath/reverse-proxy URL behavior; exact Link/total headers per endpoint; Forgejo quota payload/status; Gitea 28 vs Forgejo 17 baseline details; whether future version probes are needed.
- Bitbucket: live 201 create / PUT mutability; 202 task-status response schema; 555/409/503 shapes; HTML/non-JSON 401/403; exact 429 behavior beyond mergeability; whether Location is always same-origin.
- Gitee: live form-vs-JSON write encoding and auth acceptance (including JSON-body query fallback); authenticated quota and 403/429 behavior; non-JSON and error payloads for 400/403/422/429/5xx; headers on writes; whether Link appears beyond issues/PRs; self-hosted/Enterprise v8 exclusions.
- GitCode: live Link/total behavior, rate-limit headers and Retry-After, actual success statuses (200 vs 201/202/204), error bodies by status, scalar/state spellings, and CRUD response shapes.
- CNB: actual rate limits/quota headers/429, `errparam` validation shape, trace field, identity-ticket handshake, license-expiry responses, `{merged:false}` failure matrix, empty-page behavior, and enterprise/community scope differences.

## 10 Research references and provenance

Research briefs are commits on `research/*` branches (never merged, no PR). Permalinks are pinned at those commits:

- Gitea and Forgejo: `docs/research/parity-gitea-forgejo.md` at commit `ff5f524` — https://github.com/zhu181/git-remote-bridge/blob/ff5f524/docs/research/parity-gitea-forgejo.md
- Bitbucket Cloud: `docs/research/parity-bitbucket-cloud.md` at commit `66838e6` — https://github.com/zhu181/git-remote-bridge/blob/66838e6/docs/research/parity-bitbucket-cloud.md
- Gitee: `docs/research/parity-gitee.md` at commit `33e8744` — https://github.com/zhu181/git-remote-bridge/blob/33e8744/docs/research/parity-gitee.md
- GitCode: `docs/research/parity-gitcode.md` at commit `f7c4e4d` — https://github.com/zhu181/git-remote-bridge/blob/f7c4e4d/docs/research/parity-gitcode.md
- CNB: `docs/research/parity-cnb.md` at commit `56e72ad` — https://github.com/zhu181/git-remote-bridge/blob/56e72ad/docs/research/parity-cnb.md

Decision records from the map:
- #25 Host identities, config, credentials, and auth: https://github.com/zhu181/git-remote-bridge/issues/25
- #26 Capability matrix and canonical mapping: https://github.com/zhu181/git-remote-bridge/issues/26
- #27 Transport, pagination, errors, and adapter-family structure: https://github.com/zhu181/git-remote-bridge/issues/27
- #28 Testing, fixtures, live smoke, and CI: https://github.com/zhu181/git-remote-bridge/issues/28
- Map #19 and assembly task #29: https://github.com/zhu181/git-remote-bridge/issues/19 · https://github.com/zhu181/git-remote-bridge/issues/29

Architecture decisions: `docs/adr/0013-host-expansion-identities-and-auth.md`, `docs/adr/0014-canonical-identity-widening-and-multi-call-writes.md`, `docs/adr/0015-profile-driven-transport-pagination-and-adapter-families.md`, `docs/adr/0016-transcribed-fixtures-and-capability-aware-testing.md`.
