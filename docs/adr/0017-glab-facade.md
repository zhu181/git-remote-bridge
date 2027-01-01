# 0017. glab compatibility via a loopback `/api/v4` facade

- **Status**: Accepted
- **Date**: 2027-01-01
- **Deciders**: foreman worker task `task_190dbccaf94e`; decisions recorded in GitHub issues #35–#38 (comments on zhu181/git-remote-bridge), spec work in issue #39
- **Source**: wayfinder task #39 (glab facade spec); `docs/spec/v1.md` chapter 12; amendment 51 of `docs/spec/v1.md` §2.1

## Context

glab, like gh, cannot be pointed at an arbitrary URL: it derives the API endpoint from the
hostname (`http://<host>/api/v4/...`) plus the path the command sends. For the bridge to look
like a GitLab host to an unmodified glab, the server needs a second host-native surface beside
the gh facade (chapter 11, ADR-0012): a GitLab-flavoured `/api/v4` REST facade over the same
core `Provider`.

The server already binds `/v1` (8787 default) and the gh compat facade (loopback 443 TLS,
`GRB_COMPAT_PORT`). glab speaks plain HTTP and takes its target hostname on the command line,
so the TLS-with-local-CA machinery of ADR-0012 is not a good fit here: glab's model is one
port, one base URL, path-selects-the-project.

## Decision

The glab facade runs as a **separate loopback listener on port `GRB_GLAB_PORT`** (default 8443,
`127.0.0.1` only; `GRB_GLAB_PORT=0` disables it), speaking plain HTTP. `grb glab setup` prints
`glab auth login --hostname 127.0.0.1:<port> --api-protocol http --token <token>` plus a
`~/.config/glab-cli/config.yml` JSON snippet.

- There is no `.grb.test` suffix, no hosts-file entry, no local CA, and no TLS: glab addresses
  the loopback port directly, and one port serves every Remote.
- The Remote is selected by the project path (`GET /api/v4/projects/<url-encoded
  "{owner}/{repo}">`, matched case-insensitively against the Remote's canonical full name), not
  by a `Host` header; numeric or project-only ids answer 404 — no synthetic project ids are
  invented (chapter 10 §3's "no slice invents a name"). Zero matches answer a glab-shaped 404
  suggesting `-R owner/repo`; more than one answers 400 asking for `-R`/`GITLAB_REPO`.
- Auth (G2): any non-empty `PRIVATE-TOKEN`, `JOB-TOKEN`, or `Authorization: Bearer` token is
  accepted; empty or missing answers `401 {"message":"401 Unauthorized"}`. The token is never
  validated against the Remote's credential; the Remote's configured credential (03 §4)
  authenticates to GitLab — the chapter 11 C6 accept-any-token analogue.
- `GET /user` returns a static synthetic identity
  (`{id: 0, username: "bridge", name: "git-remote-bridge", state: "active", ...}`); user lookup
  (`GET /users?username=`) answers 404 — no user-lookup capability is fabricated. The approvals
  endpoint answers 404 always: no approval capability exists. MR/issue/label/project ids are
  synthetic where the canonical model carries none (chapter 12 §5).
- Same server process, same bootstrap/config/credential chain as `/v1` (chapter 11 C3 analogue);
  the listener never shares or replaces the `/v1` bind. No new `CapabilityId`s are added; the
  facade reuses existing `Provider` operations and the chapter 09 error table.

## Consequences

- Port 8443 on loopback is occupied while the facade runs (configurable, disable-able).
- This is a deliberate deviation from chapter 11's mandatory-TLS rule (C5/C9): acceptable because
  the surface is loopback-only, nothing leaves the machine, and no secret travels beyond loopback.
  Any future non-loopback or TLS fallback must be a separately documented, explicitly env-gated
  opt-in.
- Presentation-layer only: ADR-0011's scope boundary (no git transport) is unchanged — `glab
  repo clone` and `glab mr checkout` cannot work and answer with a host-style error.
- `docs/spec/v1.md` chapter 12, amendment 51, and the `Compatibility facade` glossary entry are
  amended accordingly; the "no host-native compatibility facades" statements in
  `docs/spec/host-expansion.md` (intro, §8 S1 intro, §8 S10 DoD) now read as "beyond v1's two
  compatibility facades".
