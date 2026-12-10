# S15 — compat TLS provisioning: `grb compat setup`, loopback 443 bind (chapter 11 C5)

**Branch**: `s15-compat-tls` (worktree `D:/worktrees/git-remote-bridge/s15-compat-tls`, base: current `main` after S14 merge)
**Spec**: `docs/spec/v1.md` chapter 11 — decisions C5 and the §"Runtime arrangement" lines (DNS entries, loopback 443, `GRB_COMPAT_PORT`).
**ADR**: `docs/adr/0012-gh-compatibility-via-a-fake-ghe-host-with-a-locally-trusted-ca.md`
**Context from S14 review (finding 4)**: the compat surface currently dispatches on the `/v1` port before `/v1`'s `authenticate()`, with accept-any-token auth. S15 closes that exposure by giving the facade its own loopback-only TLS bind; after S15 the facade must NOT answer on the `/v1` listener (or, if kept as a dev fallback, it must be explicitly gated — decide and document, see Open question in the report).

## Goal

`gh` talks `https://<remote>.grb.test/`. Make that work end to end, offline, with one command.

## Scope

1. **`grb compat setup` CLI command** (packages/cli), idempotent:
   - Generates (or reuses) a local CA under the config directory (e.g. `<config-dir>/compat/ca.pem|ca-key.pem`), key never printed, file perms tightened on POSIX.
   - Per configured Remote, generates a host cert for `<remote>.grb.test` (SAN: DNS `<remote>.grb.test`, `*.grb.test`, IP 127.0.0.1).
   - Rejects Remote names that are not valid DNS labels (chapter 11: rejected at setup time).
   - Prints/validates the hosts-file entries needed (`<remote>.grb.test` → 127.0.0.1) — print the exact lines and the per-OS hosts file path; do not silently edit the hosts file.
   - Prints the exact per-OS trust command (macOS `security add-trusted-cert`, Windows `certutil -addstore -f Root`, Linux distro-specific guidance), then verifies the chain: connect to itself over TLS (loopback) and assert the cert validates against the CA — report PASS/FAIL with actionable next step on FAIL.
2. **TLS facade bind** (packages/server): when compat certs exist (or `GRB_COMPAT_CERT`/`GRB_COMPAT_KEY` are given), the server additionally binds `127.0.0.1:443` (`GRB_COMPAT_PORT` overrides) with node:https serving the compat dispatch from S14. `/v1` keeps its own bind. Without certs, no TLS bind starts (and state clearly in the startup line which surfaces are live).
3. **Config surface**: chapter 11's `GRB_COMPAT_PORT` env; add only what the chapter names — no extra config keys.
4. **Tests (hermetic)**: cert generation determinism/idempotence (second run reuses the CA), chain validation, TLS bind start/stop, `GRB_COMPAT_PORT` override, invalid Remote-name rejection, setup command golden(s). Bind tests must use the override on an ephemeral high port — never bind 443 in CI.

## Out of scope

- The two chapter 11 §4 REST rows (`PATCH /repos/{owner}/{repo}/labels/{name}`, `GET /repos/{owner}/{repo}/readme`) — follow-up slice unless trivially small.
- No changes to compat GraphQL/REST behavior from S14.
- No silent hosts-file mutation.

## Definition of done

- `npm run check` exit 0 from the worktree root.
- No `as any`; prettier clean; no CA material anywhere in the repo (fixtures:lint must stay green — synthetic test certs only, clearly marked as test fixtures).
- Commit: `S15: compat TLS provisioning — grb compat setup, loopback 443 TLS bind`.
- Do not push.
- Report: files changed, test count, check exit code, the answer to the Open question (does the facade keep answering on the /v1 port as a fallback, yes/no + rationale), and any chapter 11 statement you could not satisfy.
