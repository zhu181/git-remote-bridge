# Glossary — git-remote-bridge

Domain vocabulary for the bridge. This file is the single source of truth for these terms; code,
docs, CLI nouns, and the HTTP API must use them as defined here.

Source of record: `docs/spec/sections/01-vocabulary-and-adrs.md` §1. The architecture decisions these
terms encode live in `docs/adr/`.

Each entry lists the terms that must **not** be used as synonyms — either because they mean
something else here, or because they are a host's own word for a different concept.

## Addressing layer

**Host** — A git hosting service the bridge can talk to. In v1 exactly two: `github` and `gitlab`.
In v2 the Hosts are `github`, `gitlab`, `gitea`, `forgejo`, `bitbucket` (Bitbucket Cloud only),
`gitee`, `gitcode`, and `cnb`. A self-hosted deployment is an instance of a Host addressed by a
Remote's `apiBaseUrl`, not a separate Host.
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

## Canonical model

**Canonical model** — The host-neutral set of resource shapes every Adapter maps into and every
surface consumes.
*Not:* Raw payload, Host DTO, Wire format, Schema (a validation artifact about the canonical
model, not the model itself).

**Repository** — A canonical resource representing a project hosted on a Host.
*Not:* Repo (accepted abbreviation of Repository, not a separate concept), Remote (a local
binding, not a hosted project), Project (a generic word; use Repository), Mirror.

**Pull Request** — The canonical resource representing a proposed change to a Repository's
branches, together with its review and merge discussion.
*Not:* Merge Request (GitLab's host-specific word for the same canonical resource), Change Request
(Gerrit's term, out of scope), Issue (a Pull Request is not an Issue in the canonical model even
where a Host models it as one), Diff (a view of a Pull Request, not the resource), Branch (a branch
is a target/reference of a Pull Request, not the resource).

**Issue** — The canonical resource representing a tracked item of work on a Repository.
Its `number` is `number | string`: most Hosts use integers, while Gitee issues carry alphanumeric
host-native numbers. Pull Request numbers remain numeric.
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

## GitHub Pull Request vs GitLab Merge Request

GitHub's *Pull Request* and GitLab's *Merge Request* are the same canonical resource. The
canonical name is **Pull Request**; the canonical type is `PullRequest`.

Rules:

1. The canonical model, the Provider interface, the CLI, the HTTP API, and the SDK all say
   "Pull Request" — never "Merge Request" — regardless of the Host behind the Remote.
2. A Host's own word is preserved only as host vocabulary: the Adapter may read `merge_request`
   from GitLab's API, and the canonical model may expose the host's original wording through the
   optional `raw` escape hatch.
3. Distinguishing terms:
   - **Merge** — the act of integrating a Pull Request's source branch into its target branch.
     Canonical verb: *merge*.
   - **Merged state** — the State in which a Pull Request's changes are integrated. GitLab
     additionally reports a merge commit; GitHub may report a squash or rebase merge. The canonical
     model exposes only whether the Pull Request is merged, plus the optional `raw` payload for the
     host's merge-method detail.
   - **Merge request (host vocabulary)** — GitLab's name for what the canonical model calls a Pull
     Request. Never used as a canonical term.
4. Where a single word must cover both hosts, use *Pull Request*; where a word must cover a
   host-specific detail, use the host's own word explicitly qualified by the Host name
   ("GitLab merge request", "GitHub pull request").
5. The CLI's own noun is `pull-request` (`grb pull-request list`, `… show`, `… create`, `… merge`);
   `--host gitlab` selects the Adapter, and the canonical noun does not change.

## Transport and flow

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

## Testing vocabulary

**Transcribed fixture** — A test fixture hand-authored from official API documentation and/or
recorded live observations rather than captured by the recorder. It is labelled
`provenance.kind: "transcribed"`, cites its references, and satisfies the same manifest, checksum,
secret, and integrity gates as a recorded fixture.
*Not:* Recorded fixture, Mock, Stub.

**Compatibility facade** — A host-native API surface served by the bridge's HTTP server over the
same Provider, so a host's own CLI can talk to the bridge as if it were that host. Two facades
exist: gh (`/api/graphql` plus GitHub REST shapes, `docs/spec/v1.md` chapter 11), selected by
the fake host's hostname, and glab (`/api/v4` GitLab REST shapes, chapter 12), selected by
project path on one loopback port; one facade per Remote.
*Not:* Proxy (no traffic is forwarded to a real Host), Adapter (translation happens inside the
server, not per outbound call), Mock (the facade serves real configured Remotes).

## Non-synonyms, collected

- Host ≠ Provider ≠ Adapter ≠ Surface ≠ Bridge
- Remote ≠ Repository ≠ Account
- Pull Request ≠ Merge Request (as canonical terms) ≠ Issue ≠ Diff ≠ Branch
- Cursor ≠ page number ≠ offset
- Canonical model ≠ raw payload ≠ host DTO
- Label ≠ Tag ≠ Milestone
- Comment ≠ Review comment ≠ Discussion
- Capability ≠ feature ≠ permission
- Credential ≠ token-as-session ≠ Account
