# 01 — Vocabulary, Glossary, and Candidate ADRs

Scope: this section fixes the domain language of **git-remote-bridge** and lists the decisions that
deserve an ADR. It contains no implementation detail: no HTTP calls, no class layouts, no package
internals. Field names appear only where a *name* is itself a vocabulary decision.

> **v2 host-expansion cross-reference (2026-11-29 / assembled 2026-12-19).** This chapter remains
> the v1 source of record for the GitHub/GitLab surface. The v2 expansion to Gitea, Forgejo,
> Bitbucket Cloud, Gitee, GitCode, and CNB lives in
> [`docs/spec/host-expansion.md`](../host-expansion.md): it amends the Host list, widens
> `Issue.number`/`Comment.parent.number` to `number | string`, records `Issue.dueOn` and
> `Issue.isInternal` as canonical, and adds the Transcribed fixture term. `GLOSSARY.md` carries the
> merged vocabulary. Where this chapter and the v2 expansion differ, the v2 expansion wins for the
> expanded surface only; v1 GitHub/GitLab semantics are unchanged.

Status: proposed. The glossary terms below are binding for the rest of the spec unless a later ADR
supersedes them. The ADRs in §2 are **candidates** for the coordinator to accept, amend, or reject.

---

## 1. Glossary

Each entry: **term** — one-line definition, followed by *Not:* the terms that must not be used as
synonyms (either because they mean something else here, or because they are a host's own word for a
different concept).

### 1.1 The addressing layer

**Host** — A git hosting service the bridge can talk to; in v1 exactly two: `github` and `gitlab`.
*Not:* Provider, Adapter, Remote, Account.

**Remote** — A named local binding of a Host, the credentials used against it, and an account or
organization scope; the unit through which the user says "which repo" to the bridge.
*Not:* Host, Repository, Provider, Adapter, Origin (git's own term for a remote), Account.

**Account** — A user or organization on a Host that owns or scopes repositories.
*Not:* Remote, User (a person, not the owning entity), Organization (a specific kind of Account on
GitHub; GitLab groups have their own kind).

**Credential** — A token the bridge presents to a Host on behalf of a Remote.
*Not:* Remote, Password, Session.

**Provider** — The single host-neutral surface a client programs against: the union of operations
the bridge exposes over repositories, pull requests, and issues.
*Not:* Host, Adapter, Bridge, API (a concrete HTTP API of one host), SDK (a packaging of the
Provider for one language).

**Adapter** — One Host's implementation of the Provider interface, responsible for translating the
canonical model into that host's API and back.
*Not:* Provider, Host, Driver, Connector (no second synonym may be introduced).

**Capability** — A named operation or resource class a Host supports, used to describe the
difference between hosts (e.g. a Host may not support every Label operation, or may support
destructive operations a bridge disables by default).
*Not:* Feature (a marketing word), Flag, Option, Permission (an account-level grant, not a
Host's API surface).

### 1.2 The canonical model

**Canonical model** — The host-neutral set of resource shapes every Adapter maps into and every
surface consumes.
*Not:* Raw payload, Host DTO, Wire format, Schema (a validation artifact about the canonical
model, not the model itself).

**Repository** — A canonical resource representing a project hosted on a Host.
*Not:* Repo (accepted abbreviation of Repository, not a separate concept), Remote (a local
binding, not a hosted project), Project (a generic word; use Repository), Mirror.

**Pull Request** — The canonical resource representing a proposed change to a Repository's
branches, together with its review and merge discussion.
*Not:* Merge Request (GitLab's host-specific word for the same canonical resource — see
§1.3), Change Request (Gerrit's term, out of scope), Issue (a Pull Request is not an Issue in the
canonical model even where a Host models it as one), Diff (a view of a Pull Request, not the
resource), Branch (a branch is a target/reference of a Pull Request, not the resource).

**Issue** — The canonical resource representing a tracked item of work on a Repository.
*Not:* Ticket (generic), Bug (an Issue may be a bug, but the canonical type is Issue),
Pull Request (distinct resource even where a Host conflates them), Work Item.

**Comment** — A canonical resource representing a message attached to an Issue or a Pull Request.
*Not:* Note, Discussion (a container, not a message), Review Comment (a distinct, Host-specific
concept GitHub attaches to a diff position), Reply (a comment that references another comment —
same canonical resource).

**Label** — A canonical resource representing a tag that classifies an Issue or a Pull Request.
*Not:* Tag (generic; Git tags are a different thing), Category, Milestone (a separate concept on
both hosts), Status (a field, not a resource).

**State** — The canonical lifecycle status of a resource: for an Issue or Pull Request, open or
closed; for a Pull Request additionally merged. Never host-native strings such as `OPEN`,
`CLOSED`, `merged`, `locked`.
*Not:* Status (Host-native or API-specific spelling), Condition, Phase.

**Label set** — The set of Labels available to a Remote on a Repository.
*Not:* Label group, Taxonomy.

### 1.3 GitHub Pull Request vs GitLab Merge Request

**Pull Request / Merge Request (host vocabulary)** — GitHub's *Pull Request* and GitLab's *Merge
Request* are the same canonical resource. The canonical name is **Pull Request**; the canonical
type is `PullRequest`.

Rules:

1. The canonical model, the Provider interface, the CLI, the HTTP API, and the SDK all say
   "Pull Request" — never "Merge Request" — regardless of the Host behind the Remote.
2. A Host's own word is preserved only as host vocabulary: the Adapter may read `merge_request`
   from GitLab's API and the canonical model may expose the host's original wording through the
   optional `raw` escape hatch.
3. The *distinguishing* terms are:
   - **Merge** — the act of integrating a Pull Request's source branch into its target branch.
     GitLab calls it a merge; GitHub calls it a merge too. Canonical verb: *merge*.
   - **Merged state** — the State in which a Pull Request's changes are integrated. GitLab
     additionally reports a merge commit; GitHub may report a squash or rebase merge. The canonical
     model exposes only whether the Pull Request is merged, plus the optional `raw` payload for the
     host's merge-method detail.
   - **Merge request (host vocabulary)** — GitLab's name for what the canonical model calls a
     Pull Request. Never used as a canonical term.
4. Where a single word must cover both hosts, use *Pull Request*; where a word must cover a
   host-specific detail, use the host's own word explicitly qualified by the Host name
   ("GitLab merge request", "GitHub pull request").
5. The CLI's own noun is `pull-request` (`grb pull-request list`, `… show`,
   `… create`, `… merge`); `--host gitlab` selects the Adapter, and the canonical noun does not
   change.

### 1.4 Transport and flow

**Cursor** — An opaque token that identifies a position in a paginated list; passed back to the
next page's request, it selects the following page. Its contents are never interpreted by clients
and never guaranteed stable across calls.
*Not:* Page number, Offset, Bookmark, Token (ambiguous with a Credential), Link (an HTTP
mechanism), Continuation (a generic word for the same idea; do not introduce it as a synonym).

**Page** — One result set returned by a list operation, together with the Cursor for the next page
(if any).
*Not:* Batch (a size, not a result), Chunk.

**Pagination** — The mechanism by which list operations return results in ordered pages linked by
Cursors.
*Not:* Cursor (the token), Paging.

**Surface** — A delivery shape of the Provider to a client: the core library used in-process, the
CLI, or the HTTP server.
*Not:* Interface (a Surface may expose several interfaces), Client (the program on the other side),
Adapter (a Host implementation, not a Surface), Transport.

**Bridge** — The whole system: Provider, Adapters, canonical model, and Surfaces.
*Not:* Provider (one interface), Adapter (one Host), Remote (one binding).

**Error** — A normalized typed error raised by the core, carrying a stable code, a human message,
an optional host error code, and optional context.
*Not:* Exception (language-level construct), Failure (generic), Host error (a raw upstream error
preserved in `raw`).

**Raw** — The optional escape hatch on a canonical resource carrying the untouched host payload
for that resource.
*Not:* Metadata, Extra, Bag, Attributes (also not synonyms).

### 1.5 Non-synonyms, collected

The following word pairs are NOT interchangeable in this project:

- Host ≠ Provider ≠ Adapter ≠ Surface ≠ Bridge
- Remote ≠ Repository ≠ Account
- Pull Request ≠ Merge Request (as canonical terms) ≠ Issue ≠ Diff ≠ Branch
- Cursor ≠ page number ≠ offset
- Canonical model ≠ raw payload ≠ host DTO
- Label ≠ Tag ≠ Milestone
- Comment ≠ Review comment ≠ Discussion
- Capability ≠ feature ≠ permission
- Credential ≠ token-as-session ≠ Account

---

## 2. Candidate ADRs

Each candidate names the decision, the alternatives that were rejected, and the trade-off it
records. The coordinator accepts, amends, or rejects each one; accepted ones become
`docs/adr/000N-*.md` with the standard Context / Decision / Consequences shape.

### ADR candidate A — "Pull Request" is the single canonical name for GitHub PRs and GitLab MRs

- **Decision**: The canonical resource, Provider operations, CLI nouns, HTTP routes, and SDK types
  use "Pull Request" / `PullRequest` / `pull-request` for both hosts. Host wording survives only in
  `raw` and in host-qualified prose.
- **Rejected alternatives**: (a) "Merge Request" as canonical (privileges GitLab, misreads GitHub);
  (b) two distinct canonical types, `PullRequest` and `MergeRequest`, unified by a union or an
  `isMergeRequest` flag (doubles the model and every client branch); (c) a neutral third name such
  as "Change" or "Review Request" (diverges from both hosts and from every user tool vocabulary);
  (d) keeping host-native types and normalizing at the surface layer (pushes divergence inward).
- **Trade-off recorded**: one canonical name loses the immediate local vocabulary of one host, and
  users must learn one word for both; in exchange, clients, docs, and code have a single name and
  the abstraction is genuinely host-neutral.

### ADR candidate B — Normalized canonical model with an optional `raw` escape hatch

- **Decision**: Every resource crossing the Provider is a canonical shape with stable field names
  and host-neutral `State` values. Each canonical resource may carry `raw`, the untouched host
  payload.
- **Rejected alternatives**: (a) host-native passthrough types only (no canonical model — every
  client branches on host); (b) canonical model with no `raw` (forces the model to grow host-only
  fields, or loses data outright); (c) host-native types plus a parallel canonical type
  (two sources of truth, ambiguous which one a surface returns); (d) a fixed, deliberately lossy
  subset with no escape hatch (data loss the user cannot work around).
- **Trade-off recorded**: `raw` is a permanent, if narrow, leak of host shape into the canonical
  world, and consumers must resist reading it for portable logic; in exchange, no request the
  bridge can make is permanently impossible.

### ADR candidate C — One Provider interface implemented by per-host Adapters

- **Decision**: The core exposes a single `Provider` interface. Each Host is implemented by an
  `Adapter` that owns all host-specific request/response translation and pagination mechanics.
- **Rejected alternatives**: (a) per-host clients exposed directly to surfaces (no shared surface —
  the abstraction is not real); (b) a base class with host subclasses and shared mutable state
  (leaks host assumptions into shared code); (c) an adapter-per-capability rather than
  per-host (capabilities do not line up 1:1 with hosts); (d) a generic "REST plumbing" layer with
  host-specific declarative mapping (pushes real complexity into a mapping DSL).
- **Trade-off recorded**: a single interface must express hosts that differ in capability, so the
  interface grows and a `Capability` matrix becomes necessary; in exchange, clients are written
  once and new hosts are additive.

### ADR candidate D — Remote as the addressing layer

- **Decision**: The user addresses a resource through a named `Remote` (host + credentials +
  account scope); the Provider is obtained from a Remote, and every operation takes a Remote plus
  a resource reference within it.
- **Rejected alternatives**: (a) URL-first addressing ("pass the repo URL") — re-implements git
  remote semantics, ambiguity between fork and upstream, no place for credential scoping);
  (b) host-first addressing with credentials per call ("github + token + owner/repo" everywhere) —
  pushes credential plumbing into every client call; (c) a single global credential per host —
  cannot express two accounts on one host; (d) one Remote able to address several accounts —
  blurs "which identity am I acting as", which authentication and audit need to be unambiguous.
- **Trade-off recorded**: an indirection layer the user must configure before doing anything, and
  multi-account work needs multiple Remotes; in exchange, credentials never appear in client code
  and "which repo" has exactly one answer.

### ADR candidate E — Opaque cursors for pagination

- **Decision**: Every list operation returns `items` plus an optional opaque `cursor`; passing the
  cursor returns the next page. Cursor contents are never exposed and not guaranteed stable.
- **Rejected alternatives**: (a) page number + page size (GitHub's style — breaks when the
  underlying collection shifts, and does not exist on GitLab's keyset pagination);
  (b) offset/limit (same instability, plus a cost that grows with the offset);
  (c) host-native pagination tokens leaked through (each client learns two pagination schemes and
  cannot be written generically); (d) loading all results and paginating locally (unbounded
  memory, and impossible for large repositories).
- **Trade-off recorded**: cursors are opaque, so a client cannot compute a page count, jump to an
  arbitrary page, or persist a position across sessions; in exchange, pagination is correct and
  uniform across hosts.

### ADR candidate F — Normalized typed error hierarchy

- **Decision**: The core raises a fixed set of typed errors (authentication failed, not found,
  forbidden, conflict, rate limited, host unavailable, capability unsupported, invalid request,
  internal), each with a stable code; hosts' native errors are mapped into them, with the original
  retained in `raw`/context. Surfaces map errors to exit codes and HTTP statuses.
- **Rejected alternatives**: (a) propagate host-native errors (clients must know both hosts' error
  shapes); (b) string error codes with no types (no exhaustiveness checking, drift);
  (c) a single generic `BridgeError` with a message (loses the distinction between retryable and
  fatal, and between "not found" and "forbidden"); (d) Result-style returns instead of throwing
  (doubles every signature and complicates adapters).
- **Trade-off recorded**: a closed error set cannot perfectly describe host-specific failures, so
  some information must survive only in context/raw; in exchange, clients handle failure modes
  generically and surfaces map them mechanically.

### ADR candidate G — Explicit Capability matrix per Host

- **Decision**: Each Adapter declares its capabilities explicitly (e.g. label creation, issue
  transfer, PR merge, draft PRs, self-hosted instance support). Unsupported operations fail with a
  `capability unsupported` error before the request is sent; the matrix is queryable.
- **Rejected alternatives**: (a) assume a uniform surface and let host 4xx errors surface at
  runtime (the client discovers host differences only by failing); (b) runtime feature detection by
  probing each call (extra requests, non-deterministic, still ambiguous); (c) an optional-chaining
  style where unsupported ops return null/undefined (erases the difference between "not
  supported" and "not found"); (d) expose host-native capability flags to clients (reintroduces
  host branching).
- **Trade-off recorded**: the matrix must be maintained as hosts change and may lag reality; in
  exchange, failures are deterministic, checkable before the call, and documentable.

### ADR candidate H — npm workspace monorepo with separately versioned packages

- **Decision**: `packages/core`, `packages/sdk`, `packages/cli`, `packages/server` are separate
  npm packages in one workspace, versioned and published independently; core carries no runtime
  dependency on the others.
- **Rejected alternatives**: (a) single package with all surfaces (release granularity lost;
  server/CLI dependencies forced on SDK users); (b) separate repositories per package (monorepo
  atomicity and cross-package changes lost); (c) one published package plus unpublished internal
  packages (SDK consumers could not install the SDK alone).
- **Trade-off recorded**: independent publishing means version-skew between packages and a
  compatibility matrix to maintain; in exchange, each surface can be installed and upgraded on its
  own, and the core can be consumed by surfaces not in this repo.

### ADR candidate I — Local config file plus environment variables for credentials; no OAuth flow in v1

- **Decision**: A per-User config file stores Remotes and references to tokens; tokens may be
  supplied by environment variable (e.g. `GIT_REMOTE_BRIDGE_GITHUB_TOKEN`) so CI can inject
  secrets. The bridge never performs an interactive login.
- **Rejected alternatives**: (a) OAuth device/app flow with token refresh (significant v1 scope,
  refresh-token storage and expiry handling); (b) OS keychain integration (platform-specific,
  out of scope for v1); (c) credentials in a single global config with no per-Remote scoping
  (cannot express two accounts on one host); (d) reading credentials only from the environment
  (no persistent, discoverable configuration of Remotes).
- **Trade-off recorded**: token-based auth has no built-in expiry refresh and no multi-user
  delegation, and users must manage tokens by hand; in exchange, authentication is transparent,
  scriptable, and CI-ready with no browser interaction.

### ADR candidate J — Optional HTTP server wraps the same core in-process

- **Decision**: `packages/server` is an optional HTTP surface that resolves a Remote from the
  request, calls the core in-process, and maps canonical models and typed errors to JSON and
  status codes. It holds no domain logic of its own.
- **Rejected alternatives**: (a) a separate backend service with its own domain layer (two
  implementations of the semantics, guaranteed drift); (b) proxying the host APIs directly
  (no canonical model, no uniform errors, no cursor semantics); (c) making the HTTP server
  mandatory in v1 (forces deployment choices on CLI/SDK-only users); (d) a GraphQL/RPC surface
  first (richer query model, but a second design to specify and version alongside REST).
- **Trade-off recorded**: an HTTP surface adds a deployment and a security perimeter, and REST
  forces pagination and error shapes to be flat; in exchange, remote clients get the same
  canonical guarantees as local ones, with no duplicated domain logic.

### ADR candidate K — Scope boundary: hosting APIs only, no git transport, no mirroring, no webhooks (v1)

- **Decision**: v1 talks only to hosting APIs. Local git transport (clone/fetch/push), cross-host
  mirroring or sync, and webhook/event ingestion are out of scope and get no partial API surface.
- **Rejected alternatives**: (a) adding clone/fetch/push because users ask for it (git transport
  is a different, large domain — credential helpers, protocol versions, packfile handling — and
  would double the project); (b) mirroring a repository to another host (requires conflict
  semantics, and hosts disagree on issue/PR identity — no coherent v1 semantics);
  (c) ingesting webhooks for near-real-time updates (needs a public endpoint, secret rotation, and
  event normalization per host, for a use case a poll loop serves); (d) an experimental
  "pre-release" version of these features (adds a permanent compatibility burden).
- **Trade-off recorded**: users who want clone/push or cross-host sync must use their existing git
  and CI tooling alongside the bridge; in exchange, v1's semantics stay small, complete, and
  uniform across hosts.

---

## 3. Assumptions made

1. The canonical **code** type for a Repository is spelled `Repo` (`02-canonical-model.md` §2.7);
   the prose term is "Repository", and `Repository` is *not* a type name in v1. The shared
   context's shorthand "Repo" and the canonical model agree.
2. Canonical model names use singular PascalCase (`PullRequest`, `Comment`, `Label`); the CLI uses
   kebab-case nouns (`pull-request`), consistent with the CLI-noun rule in §1.3.
3. The canonical `State` vocabulary is `open` | `closed` for Issue and Pull Request, plus `merged`
   for Pull Request only. Draft is a separate boolean-ish field, not a State.
4. The capability matrix is queryable at the Provider level (e.g. `provider.capabilities()`), but
   the exact signature is left to the interface-design section of the spec.
5. Names of ADRs and their final numbering are decided by the coordinator when accepted; this
   section fixes only titles and content.
