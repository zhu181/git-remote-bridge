# 06 — Testing strategy, fixture format, and CI

Status: proposed (resolves issue #8)
Scope: the whole monorepo — `packages/core`, `packages/sdk`, `packages/cli`, `packages/server` — plus
the repository-level fixture tooling and CI workflows.
Depends on: §5 (transport, `RecordedTransport`, exchange JSON shape), §4 (canonical model), §3 (remote
addressing). Vocabulary per §1.

---

## 1. Overview and invariants

The bridge is a thin, deterministic translation layer between a canonical model and two hosts that
disagree about almost everything. The test strategy follows from one decision:

> **Every adapter is tested by replaying recorded HTTP bytes, never by mocking the adapter's own
> methods, and never by calling the live API in the default test run.**

Invariants:

1. **No network in the default suite.** Any test that would open a socket fails, loudly, with
   `net::ERR_NETWORK_TEST`. The default CI run is fully hermetic and reproducible offline.
2. **Fixtures are the contract with the host.** A GitHub or GitLab API change is detected by
   replaying a fixture and observing a mapping mismatch — not by a maintainer noticing a broken
   screen.
3. **One test suite, two hosts.** The Provider contract suite (§9) is written once and executed
   against `GitHubAdapter` and `GitLabAdapter` with the *same* expectations. A host that cannot
   satisfy the contract fails the same test the other host passes.
4. **Fixtures are recorded, sanitized, and hash-pinned.** No fixture is hand-edited; every fixture
   carries a checksum, appears in a manifest, and is verified by a test (§6).
5. **Unit tests test mapping; adapter tests test translation.** Pure mapping functions
   (`mapRepository`, `mapPullRequest`, …) are tested directly with hand-written canonical inputs.
   Adapter tests test the whole path request-construction → response → canonical model using
   recorded exchanges.
6. **The live API is exercised only by opt-in smoke tests** (§11) and by the nightly drift job
   (§13.2). Live tests never assert on volatile values and never gate a pull request.

---

## 2. Test layers

| Layer | Name | What it proves | Location | Runs on push? |
|---|---|---|---|---|
| L0 | Static | The code compiles and lints; types agree across packages | repo-wide | yes |
| L1 | Unit | Pure mapping functions turn host DTOs into canonical resources | `packages/core/test/unit/` | yes |
| L2 | Adapter (replay) | Each adapter issues the right HTTP requests and translates the responses | `packages/core/test/adapters/` | yes |
| L3 | Contract | Both adapters satisfy the same Provider contract | `packages/core/test/contract/` | yes |
| L4 | Surface | CLI, SDK, and HTTP server expose the canonical model correctly | `packages/{cli,sdk,server}/test/` | yes |
| L5 | Live smoke | The real APIs still answer in the shapes we mapped | `packages/core/test/live/` | no — schedule / on demand |

Runner and tooling (decisions, not options):

- **Test runner:** Node's built-in `node:test`, executed through `tsx` (`node --import tsx --test`).
  No Jest/Vitest. Assertions use `node:assert/strict`.
- **Coverage:** `c8`, thresholds enforced in CI (§13.1): lines ≥ 85 %, branches ≥ 75 %, functions
  ≥ 80 % overall; `packages/core/src/mapping/**` and `packages/core/src/adapters/**` must reach
  ≥ 90 % lines.
- **No mocking framework.** Host behaviour is reproduced with recorded bytes and `RecordedTransport`
  (§5.3), never with hand-written stubs of adapter internals.
- **No test-only branches in production code.** Time, randomness, and transport are injected
  (`Clock`, seeded RNG, `HttpTransport`), per §5.

---

## 3. Repository test layout

```
git-remote-bridge/
  package.json                      # workspaces: packages/*
  scripts/
    record-fixtures.ts              # records + sanitizes + writes fixtures (§5)
    verify-fixtures-live.ts         # drift check against the live API (§11.3)
    sanitize-fixtures.ts            # re-sanitize existing fixtures in place (idempotent)
  packages/
    core/
      src/
        mapping/
          github/{map-repository,map-pull-request,map-issue,map-comment,map-label}.ts
          gitlab/{map-repository,map-pull-request,map-issue,map-comment,map-label}.ts
        adapters/{github-adapter,gitlab-adapter}.ts
        transport/                  # per §5, incl. recorded-transport.ts
      test/
        support/
          fixture-loader.ts         # fixture file -> RecordedExchange[]
          no-network.ts             # fetch trap for hermetic tests
          identities.ts             # sanitized identities used by all tests
        unit/
          mapping/github/map-repository.test.ts
          mapping/github/map-pull-request.test.ts
          mapping/github/map-issue.test.ts
          mapping/github/map-comment.test.ts
          mapping/github/map-label.test.ts
          mapping/gitlab/map-repository.test.ts
          mapping/gitlab/map-pull-request.test.ts
          mapping/gitlab/map-issue.test.ts
          mapping/gitlab/map-comment.test.ts
          mapping/gitlab/map-label.test.ts
          transport/retry.test.ts
          transport/errors.test.ts
          transport/ratelimit.test.ts
        adapters/
          github/repository.test.ts
          github/pull-request.test.ts
          github/issue.test.ts
          github/comment.test.ts
          github/label.test.ts
          github/errors.test.ts
          gitlab/repository.test.ts
          gitlab/pull-request.test.ts
          gitlab/issue.test.ts
          gitlab/comment.test.ts
          gitlab/label.test.ts
          gitlab/errors.test.ts
        contract/
          provider-contract.ts      # the shared suite (not a test file itself)
          contract-expectations.ts   # scenario -> canonical expectations
          provider-contract.test.ts  # runs the suite for both hosts
          contract-signature.test.ts # both adapters expose the same Provider surface
        live/
          github.live.test.ts
          gitlab.live.test.ts
        fixtures/
          manifest.json
          github/... (see §4.2)
          gitlab/... (see §4.2)
    sdk/test/{client.test.ts,pagination.test.ts,errors.test.ts}
    cli/test/{commands.test.ts,output.test.ts}
    server/test/{routes.test.ts,status-mapping.test.ts}
  .github/workflows/{ci.yml,live-smoke.yml,record-fixtures.yml}
```

---

## 4. Fixture format

### 4.1 Fixture file schema

A fixture file is a single JSON document. The `exchanges` array uses **exactly** the exchange shape
fixed by §5 (`method`, `path`, `query`, `status`, `headers`, `body`, `error`, `delayMs`) so that
`RecordedTransport` can consume it unchanged; the surrounding keys add provenance and sanitization
metadata.

```jsonc
{
  "version": 1,                       // fixture schema version; loader rejects anything but 1
  "host": "github",                   // "github" | "gitlab"
  "resource": "pull-request",         // "repository" | "pull-request" | "issue" | "comment" | "label" | "error"
  "scenario": "pr.list.page1",        // scenario id, identical across hosts (see §9.2)
  "recordedAt": "2026-11-20T09:41:12Z",
  "recordedBy": "scripts/record-fixtures.ts@0.1.0",
  "source": {
    "apiBaseUrl": "https://api.github.com",
    "account": "octo-org"             // sanitized account label, never the real login
  },
  "substitutions": {                  // what the sanitizer replaced, for auditability
    "zhu181": "octo-org",
    "git-remote-bridge": "demo-project"
  },
  "sanitized": [                      // which rules fired, for auditability
    "headers.authorization",
    "headers.set-cookie",
    "body.token",
    "body.email",
    "path.owner",
    "path.repo"
  ],
  "exchanges": [
    {
      "method": "GET",
      "path": "/repos/octo-org/demo-project/pulls",
      "query": { "state": "open", "per_page": "2" },
      "status": 200,
      "headers": {
        "content-type": "application/json; charset=utf-8",
        "link": "<https://api.github.com/repos/octo-org/demo-project/pulls?state=open&per_page=2&page=2>; rel=\"next\", <https://api.github.com/repos/octo-org/demo-project/pulls?state=open&per_page=2&page=3>; rel=\"last\"",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-remaining": "4999",
        "x-ratelimit-reset": "1767225600",
        "x-ratelimit-resource": "core",
        "x-github-request-id": "ABC:123"
      },
      "body": "[ … ]",                 // raw response body as a JSON *string*, exactly as received
      "bodySha256": "6f1a…"           // sha256 of body; loader verifies it
    }
  ]
}
```

Field rules:

- `body` is a **string**, not a parsed object, so byte-level assertions (and the checksum) are
  possible. `bodySha256` is the sha256 of the UTF-8 bytes of `body`; `loadRecordedExchanges()`
  (§5.4) is called with the parsed `exchanges` array and a separate `assertFixtureIntegrity()`
  verifies the checksums.
- `query` is a **subset** match: every key present must equal the request's value (§5.3 rule 1).
- An exchange with a literal `*` suffix in `path` (e.g. `/repos/octo-org/demo-project/issues/*`) is
  reusable and is matched in order (§5.3 rule 2).
- `error` simulates a transport-level failure; `delayMs` simulates latency (§5.3).
- Files are UTF-8, LF line endings, 2-space indentation, trailing newline. They are committed.

Loader contract (`packages/core/test/support/fixture-loader.ts`):

```ts
export interface FixtureFile {
  version: 1;
  host: HostId;
  resource: FixtureResource;
  scenario: string;
  recordedAt: string;
  recordedBy: string;
  source: { apiBaseUrl: string; account: string };
  substitutions: Record<string, string>;
  sanitized: string[];
  exchanges: RecordedExchange[];
}

export function loadFixtureFile(path: string): FixtureFile;   // throws on schema violation
export function fixturePath(host: HostId, scenario: string): string;
export function loadExchanges(host: HostId, scenario: string): RecordedExchange[];
```

`fixturePath` resolves `packages/core/test/fixtures/<host>/<scenario>.json`; scenario ids double as
file names, so the directory tree *is* the scenario index.

### 4.2 Directory layout and naming

Scenarios are named `<resource>.<verb>[.<qualifier>]` and are **identical across hosts**:

```
packages/core/test/fixtures/
  manifest.json
  github/
    repository.get.ok.json
    repository.get.not-found.json
    pull-request.list.page1.json
    pull-request.list.page2.json
    pull-request.get.ok.json
    issue.get.ok.json
    issue.list.page1.json
    comment.list.page1.json
    label.list.ok.json
    errors/404.json
    errors/401.json
    errors/403-rate-limit.json
    errors/422.json
    errors/500.json
  gitlab/
    repository.get.ok.json
    repository.get.not-found.json
    pull-request.list.page1.json
    pull-request.list.page2.json
    pull-request.get.ok.json
    issue.get.ok.json
    issue.list.page1.json
    comment.list.page1.json
    label.list.ok.json
    errors/404.json
    errors/401.json
    errors/403-rate-limit.json
    errors/422.json
    errors/500.json
```

Rules:

- Directories are `github/` and `gitlab/` only. `errors/` is a sub-directory shared by all
  resources for that host.
- File name = scenario id, `.json` suffix, lower-case, dot-separated, no dates, no issue numbers.
  A re-record **overwrites in place**; history lives in git.
- The **same scenario id must exist for both hosts** for every scenario in the contract suite (§9).
  The integrity test (§6) fails when a contract scenario is missing for one host.
- `manifest.json` lists every fixture:

```json
{
  "version": 1,
  "fixtures": [
    {
      "path": "github/repository.get.ok.json",
      "host": "github",
      "resource": "repository",
      "scenario": "repository.get.ok",
      "sha256": "b31f…",
      "recordedAt": "2026-11-20T09:38:02Z"
    }
  ]
}
```

### 4.3 Representative fixture examples (one per host per resource)

Bodies below are **abridged** for readability (a `…` marks elided fields); committed fixtures keep
the full recorded payload.

#### GitHub — `repository`

`packages/core/test/fixtures/github/repository.get.ok.json`

```json
{
  "version": 1,
  "host": "github",
  "resource": "repository",
  "scenario": "repository.get.ok",
  "recordedAt": "2026-11-20T09:38:02Z",
  "recordedBy": "scripts/record-fixtures.ts@0.1.0",
  "source": { "apiBaseUrl": "https://api.github.com", "account": "octo-org" },
  "substitutions": { "zhu181": "octo-org", "git-remote-bridge": "demo-project" },
  "sanitized": ["headers.authorization", "body.email", "path.owner", "path.repo"],
  "exchanges": [
    {
      "method": "GET",
      "path": "/repos/octo-org/demo-project",
      "status": 200,
      "headers": {
        "content-type": "application/json; charset=utf-8",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-remaining": "4999",
        "x-ratelimit-reset": "1767225600",
        "x-ratelimit-resource": "core",
        "x-github-request-id": "ABC:123"
      },
      "body": "{\"id\":1234567,\"node_id\":\"<node-id>\",\"name\":\"demo-project\",\"full_name\":\"octo-org/demo-project\",\"private\":true,\"owner\":{\"login\":\"octo-org\",\"id\":42,\"type\":\"Organization\"},\"html_url\":\"https://github.example.invalid/octo-org/demo-project\",\"description\":\"Fixture repository\",\"fork\":false,\"default_branch\":\"main\",\"archived\":false,\"created_at\":\"2024-03-01T10:00:00Z\",\"updated_at\":\"2026-11-18T08:12:00Z\",\"open_issues_count\":4}",
      "bodySha256": "b31f9d2e…"
    }
  ]
}
```

#### GitHub — `pull-request`

`packages/core/test/fixtures/github/pull-request.list.page1.json`

```json
{
  "version": 1,
  "host": "github",
  "resource": "pull-request",
  "scenario": "pull-request.list.page1",
  "recordedAt": "2026-11-20T09:39:15Z",
  "recordedBy": "scripts/record-fixtures.ts@0.1.0",
  "source": { "apiBaseUrl": "https://api.github.com", "account": "octo-org" },
  "substitutions": { "zhu181": "octo-org", "git-remote-bridge": "demo-project" },
  "sanitized": ["headers.authorization", "body.email", "path.owner", "path.repo"],
  "exchanges": [
    {
      "method": "GET",
      "path": "/repos/octo-org/demo-project/pulls",
      "query": { "state": "open", "per_page": "2" },
      "status": 200,
      "headers": {
        "content-type": "application/json; charset=utf-8",
        "link": "<https://api.github.com/repos/octo-org/demo-project/pulls?state=open&per_page=2&page=2>; rel=\"next\", <https://api.github.com/repos/octo-org/demo-project/pulls?state=open&per_page=2&page=3>; rel=\"last\"",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-remaining": "4998",
        "x-ratelimit-reset": "1767225600",
        "x-github-request-id": "ABC:124"
      },
      "body": "[{\"number\":41,\"id\":900001,\"title\":\"Add retry policy\",\"user\":{\"login\":\"octo-user\"},\"draft\":false,\"state\":\"open\",\"body\":\"Adds the retry policy.\",\"head\":{\"ref\":\"feature/retry\",\"sha\":\"1111111111111111111111111111111111111111\"},\"base\":{\"ref\":\"main\"},\"html_url\":\"https://github.example.invalid/octo-org/demo-project/pull/41\",\"created_at\":\"2026-11-10T09:00:00Z\",\"updated_at\":\"2026-11-11T09:00:00Z\",\"draft_at\":null,\"labels\":[{\"id\":9001,\"name\":\"enhancement\",\"color\":\"a2eeef\",\"description\":null}],\"merged_at\":null},{\"number\":42,\"id\":900002,\"title\":\"Document fixtures\",\"user\":{\"login\":\"octo-user\"},\"draft\":false,\"state\":\"open\",\"body\":null,\"head\":{\"ref\":\"feature/fixtures\",\"sha\":\"2222222222222222222222222222222222222222\"},\"base\":{\"ref\":\"main\"},\"html_url\":\"https://github.example.invalid/octo-org/demo-project/pull/42\",\"created_at\":\"2026-11-12T09:00:00Z\",\"updated_at\":\"2026-11-13T09:00:00Z\",\"labels\":[],\"merged_at\":null}]",
      "bodySha256": "9ac1e07b…"
    }
  ]
}
```

The companion `github/pull-request.list.page2.json` contains the same request **without** `query`
matching `page` (the adapter sends `?page=2` only when a cursor is passed; the fixture's `query`
matches `per_page` only and the recorded `path` is unchanged) and returns the next two pull requests
with `link` pointing to page 3.

#### GitHub — `issue`

`packages/core/test/fixtures/github/issue.get.ok.json` — exchange `GET /repos/octo-org/demo-project/issues/42`,
status `200`, body:

```json
{"number":42,"id":910042,"node_id":"<node-id>","title":"Fixtures drift","user":{"login":"octo-user"},"state":"open","state_reason":null,"body":"Recorded fixtures drifted.","comments":2,"html_url":"https://github.example.invalid/octo-org/demo-project/issues/42","created_at":"2026-11-01T12:00:00Z","updated_at":"2026-11-15T12:00:00Z","labels":[{"id":9002,"name":"bug","color":"d73a4a","description":null}],"assignees":[{"login":"octo-user"}],"pull_request":null}
```

#### GitHub — `comment`

`packages/core/test/fixtures/github/comment.list.page1.json` — exchange
`GET /repos/octo-org/demo-project/issues/42/comments` with `query {"per_page":"2"}`, status `200`,
body:

```json
[{"id":920001,"node_id":"<node-id>","body":"First comment by octo-user@example.invalid","user":{"login":"octo-user"},"html_url":"https://github.example.invalid/octo-org/demo-project/issues/42#issuecomment-920001","created_at":"2026-11-02T08:00:00Z","updated_at":"2026-11-02T08:00:00Z"},{"id":920002,"node_id":"<node-id>","body":"Second comment","user":{"login":"octo-user"},"html_url":"https://github.example.invalid/octo-org/demo-project/issues/42#issuecomment-920002","created_at":"2026-11-03T08:00:00Z","updated_at":"2026-11-03T08:00:00Z"}]
```

#### GitHub — `label`

`packages/core/test/fixtures/github/label.list.ok.json` — exchange
`GET /repos/octo-org/demo-project/labels`, status `200`, body:

```json
[{"id":9001,"name":"enhancement","color":"a2eeef","description":"New capability","default":true},{"id":9002,"name":"bug","color":"d73a4a","description":"Something is broken","default":true}]
```

#### GitLab — `repository`

`packages/core/test/fixtures/gitlab/repository.get.ok.json`

```json
{
  "version": 1,
  "host": "gitlab",
  "resource": "repository",
  "scenario": "repository.get.ok",
  "recordedAt": "2026-11-20T09:41:12Z",
  "recordedBy": "scripts/record-fixtures.ts@0.1.0",
  "source": { "apiBaseUrl": "https://gitlab.com/api/v4", "account": "octo-org" },
  "substitutions": { "zhu181": "octo-org", "git-remote-bridge": "demo-project" },
  "sanitized": ["headers.private-token", "body.email", "path.owner", "path.repo"],
  "exchanges": [
    {
      "method": "GET",
      "path": "/projects/octo-org%2Fdemo-project",
      "status": 200,
      "headers": {
        "content-type": "application/json",
        "ratelimit": "rate-limit-limit=600, rate-limit-remaining=598, rate-limit-reset=1767225600, rate-limit-observed=1767225590, rate-limit-resource=core",
        "x-request-id": "req-abc-1"
      },
      "body": "{\"id\":7654321,\"name\":\"demo-project\",\"name_with_namespace\":\"octo-org / demo-project\",\"path\":\"demo-project\",\"path_with_namespace\":\"octo-org/demo-project\",\"description\":\"Fixture project\",\"visibility\":\"private\",\"archived\":false,\"default_branch\":\"main\",\"web_url\":\"https://gitlab.example.invalid/octo-org/demo-project\",\"http_url_to_repo\":\"https://gitlab.example.invalid/octo-org/demo-project.git\",\"created_at\":\"2024-03-01T10:00:00Z\",\"last_activity_at\":\"2026-11-18T08:12:00Z\",\"namespace\":{\"full_path\":\"octo-org\",\"kind\":\"group\"},\"open_issues_count\":4}",
      "bodySha256": "c4e81f70…"
    }
  ]
}
```

#### GitLab — `pull-request`

`packages/core/test/fixtures/gitlab/pull-request.list.page1.json` — exchange
`GET /projects/octo-org%2Fdemo-project/merge_requests` with `query {"state":"opened","per_page":"2"}`,
status `200`, headers `x-next-page: 2`, `x-page: 1`, `x-per-page: 2`, `x-total: 5`,
`x-total-pages: 3`, body:

```json
[{"id":900001,"iid":41,"project_id":7654321,"title":"Add retry policy","description":"Adds the retry policy.","state":"opened","author":{"username":"octo-user","name":"Octo User"},"source_branch":"feature/retry","target_branch":"main","web_url":"https://gitlab.example.invalid/octo-org/demo-project/-/merge_requests/41","created_at":"2026-11-10T09:00:00Z","updated_at":"2026-11-11T09:00:00Z","labels":["enhancement"],"draft":false,"merged_at":null},{"id":900002,"iid":42,"project_id":7654321,"title":"Document fixtures","description":null,"state":"opened","author":{"username":"octo-user","name":"Octo User"},"source_branch":"feature/fixtures","target_branch":"main","web_url":"https://gitlab.example.invalid/octo-org/demo-project/-/merge_requests/42","created_at":"2026-11-12T09:00:00Z","updated_at":"2026-11-13T09:00:00Z","labels":[],"draft":false,"merged_at":null}]
```

#### GitLab — `issue`

`packages/core/test/fixtures/gitlab/issue.get.ok.json` — exchange
`GET /projects/octo-org%2Fdemo-project/issues/42`, status `200`, body:

```json
{"id":910042,"iid":42,"project_id":7654321,"title":"Fixtures drift","description":"Recorded fixtures drifted.","state":"opened","author":{"username":"octo-user","name":"Octo User"},"web_url":"https://gitlab.example.invalid/octo-org/demo-project/-/issues/42","created_at":"2026-11-01T12:00:00Z","updated_at":"2026-11-15T12:00:00Z","labels":["bug"],"upvotes":0,"downvotes":0,"due_date":null,"confidential":false}
```

#### GitLab — `comment`

`packages/core/test/fixtures/gitlab/comment.list.page1.json` — exchange
`GET /projects/octo-org%2Fdemo-project/issues/42/notes` with `query {"per_page":"2"}`, status `200`,
body:

```json
[{"id":920001,"body":"First comment by octo-user@example.invalid","author":{"username":"octo-user","name":"Octo User"},"created_at":"2026-11-02T08:00:00Z","updated_at":"2026-11-02T08:00:00Z","system":false},{"id":920002,"body":"Second comment","author":{"username":"octo-user","name":"Octo User"},"created_at":"2026-11-03T08:00:00Z","updated_at":"2026-11-03T08:00:00Z","system":false}]
```

#### GitLab — `label`

`packages/core/test/fixtures/gitlab/label.list.ok.json` — exchange
`GET /projects/octo-org%2Fdemo-project/labels`, status `200`, body:

```json
[{"id":9001,"name":"enhancement","color":"#a2eeef","description":"New capability","open_issues_count":1,"subscribed":false},{"id":9002,"name":"bug","color":"#d73a4a","description":"Something is broken","open_issues_count":2,"subscribed":false}]
```

#### Error fixtures (one per host, full set listed in §4.2)

`packages/core/test/fixtures/github/errors/404.json`

```json
{
  "version": 1,
  "host": "github",
  "resource": "error",
  "scenario": "errors.404",
  "recordedAt": "2026-11-20T09:44:00Z",
  "recordedBy": "scripts/record-fixtures.ts@0.1.0",
  "source": { "apiBaseUrl": "https://api.github.com", "account": "octo-org" },
  "substitutions": {},
  "sanitized": ["headers.authorization"],
  "exchanges": [
    {
      "method": "GET",
      "path": "/repos/octo-org/demo-project",
      "status": 404,
      "headers": {
        "content-type": "application/json; charset=utf-8",
        "x-github-request-id": "ABC:900",
        "x-ratelimit-remaining": "4997"
      },
      "body": "{\"message\":\"Not Found\",\"documentation_url\":\"https://docs.github.example.invalid/rest/repos/repos#get-a-repository\",\"status\":\"404\"}",
      "bodySha256": "51b0c8aa…"
    }
  ]
}
```

`packages/core/test/fixtures/gitlab/errors/404.json` — exchange
`GET /projects/octo-org%2Fdemo-project`, status `404`, body:

```json
{"message":"404 Project Not Found"}
```

---

## 5. How fixtures are recorded

### 5.1 The recorder

`scripts/record-fixtures.ts` is the **only** supported way to produce or refresh a fixture.

```sh
npm run fixtures:record -- --host=github --scenario=repository.get.ok
npm run fixtures:record -- --host=gitlab --scenario=pull-request.list.page1
npm run fixtures:record -- --host=github --all
```

It works in four phases, in this order, and the raw capture never touches disk:

1. **Resolve credentials** from the environment: `GRB_GITHUB_TOKEN` / `GRB_GITLAB_TOKEN` (a
   dedicated token with read-only scope on the `octo-org/demo-project` fixture account).
2. **Capture.** A recording transport wraps the real `FetchTransport` and records each
   request/response pair in memory as a `RecordedExchange` (§5.3 shape).
3. **Drive.** The recorder issues the exact request the adapter would issue, using the *sanitized*
   identifiers (`octo-org/demo-project`) and the scenario's canonical parameters. The scenario
   catalogue lives in `packages/core/test/fixtures/scenarios.ts` and maps a scenario id to a
   concrete request (method, path, query, host).
4. **Sanitize, hash, write.** The in-memory exchanges are passed through the sanitizer (§6), the
   `bodySha256` and `manifest.json` entry are computed, and the file is written to
   `packages/core/test/fixtures/<host>/<scenario>.json`. The file is then re-read and re-verified;
   a write that fails verification is rolled back (the previous file is restored).

A recording run that produces an unexpected status (anything but the status the scenario declares)
aborts with a non-zero exit and writes nothing.

### 5.2 Re-recording rules

- Re-recording **overwrites the scenario file in place** and updates `manifest.json`. Git history is
  the record of what changed.
- A PR that changes a fixture must also change the corresponding `manifest.json` entry; CI fails
  otherwise (§13.1).
- Fixtures are never edited by hand. If a fixture is wrong, fix the mapping code or re-record.
- A fixture whose `scenario` no longer exists in `scenarios.ts` is deleted by
  `npm run fixtures:lint -- --prune` (manual, never automatic in CI).

### 5.3 The recording transport

```ts
export interface RecordingTransport extends HttpTransport {
  readonly exchanges: RecordedExchange[];
  /** Every request the wrapped transport sent, in order. */
  readonly calls: HttpRequest[];
}
```

It is a thin wrapper over `FetchTransport` (`packages/core/src/transport/record.ts` per §5.4)
that appends to `exchanges` and forwards the response unchanged. It is **not** used by the test
suite directly; only by the recorder.

---

## 6. Sanitization

### 6.1 Rules

Sanitization is applied to headers, bodies (JSON, recursively), paths, and query values. The
sanitizer lives in `packages/core/test/support/sanitize.ts` and is exported for the recorder.

| # | Target | Rule | Result |
|---|---|---|---|
| S1 | Auth headers | `authorization`, `private-token`, `job-token`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token` | header **removed** from the fixture |
| S2 | Secret-ish JSON keys | any key matching `/^(access_token\|private_token\|client_secret\|token\|password\|api_key\|refresh_token)$/i` | value → `"<redacted>"` |
| S3 | Emails | any string matching `/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/` | → `octo-user@example.invalid`; further distinct emails → `octo-user-2@example.invalid`, … |
| S4 | Owner / repo / project names | every occurrence of the recorded account name and project name, in paths, query values, and body strings | account → `octo-org`; project → `demo-project` |
| S5 | Hostnames | any `https?://<host>` in a body string | → `https://<host>.example.invalid`, preserving the path (so `/api/v4` stays) |
| S6 | GitHub `node_id` | any value of `node_id` | → `"<node-id>"` |
| S7 | Absolute links | `_links.*.href`, `html_url`, `web_url`, `http_url_to_repo` | host replaced per S5, path preserved |
| S8 | Numeric ids | `id`, `iid`, `number`, `project_id`, `user.id`, `namespace.id` | **kept** (they are not secrets and are useful for ordering assertions) |
| S9 | Timestamps | `created_at`, `updated_at`, `closed_at`, `merged_at` | kept as recorded |
| S10 | Rate-limit / request-id headers | kept verbatim | — |

Sanitization is **idempotent**: running it again over an already-sanitized fixture produces a
byte-identical file. The integrity test asserts this (§7).

### 6.2 The sanitized identities

`packages/core/test/support/identities.ts` is the single source of truth for the pseudo-identities
used in tests and fixtures:

```ts
export const OWNER = 'octo-org';
export const REPO = 'demo-project';
export const PROJECT_PATH = 'octo-org/demo-project';          // GitLab path form
export const PROJECT_ID_ENCODED = 'octo-org%2Fdemo-project';  // GitLab URL form
export const USER = 'octo-user';
export const USER_EMAIL = 'octo-user@example.invalid';
```

The adapter tests address the fixture account with these values, so a test and its fixture always
agree on the request path.

### 6.3 What is deliberately *not* sanitized

Numeric ids, timestamps, host-specific enums, and host-specific headers are kept: they are what
makes a fixture able to detect a mapping regression. The raw payload stays available for the
`raw` escape hatch; only the identities and secrets are stripped.

---

## 7. Keeping fixtures honest

Six mechanisms, all enforced by tests in `packages/core/test/support/fixtures-integrity.test.ts`:

1. **Manifest pinning.** Every fixture file appears in `manifest.json` with its `sha256`. The test
   fails if a file is missing from the manifest, if the manifest lists a file that does not exist,
   or if a file's hash differs from the manifest.
2. **Per-body checksums.** Each exchange carries `bodySha256`; a mismatch fails the loader. A
   hand-edited body is detected even if the manifest was updated too (the recorder is the only
   writer that computes both).
3. **Secret scan.** The test scans every fixture for `ghp_[A-Za-z0-9]{16,}`, `github_pat_`,
   `gho_`, `ghu_`, `glpat-`, `glsoat-`, `-----BEGIN`, and for e-mail addresses not ending in
   `@example.invalid`. Any hit fails with the file and the pattern.
4. **Sanitizer idempotency.** Each fixture is re-sanitized in memory and compared byte-for-byte to
   the file on disk. A fixture that is not in sanitized form fails.
5. **Scenario coverage.** `packages/core/test/fixtures/scenarios.ts` declares the required scenario
   ids; the test fails if a required scenario is missing for either host, or if a fixture exists
   that no scenario declares (orphan).
6. **No silent passes.** `RecordedTransport` throws `TransportError{kind:'network',
   code:'ENOMATCH'}` for an unmatched request (§5.3 rule 4). Every adapter test therefore fails
   loudly if the adapter issues a request the fixture does not cover — a new request cannot slip
   through unrecorded.

Additionally, a **drift check** compares the live API with the fixtures (§11.3) on the nightly
schedule, so a host-side change is caught even when the recorded fixtures still replay cleanly.

---

## 8. Layer L1 — unit tests for mapping functions

Mapping functions are pure: `(host DTO) -> canonical resource`. They take no transport, no clock,
and no config, so their tests are plain table-driven assertions.

```ts
// packages/core/src/mapping/github/map-repository.ts
export function mapRepository(dto: GithubRepositoryDto): Repository;
```

Test file: `packages/core/test/unit/mapping/github/map-repository.test.ts`.

Rules:

- Each mapping function gets **one test file per host**, mirroring
  `packages/core/src/mapping/<host>/map-<resource>.ts`.
- Input DTOs are written **inline in the test file** (not imported from fixtures) — a unit test
  must not depend on the fixture corpus; it states its own inputs.
- Each test asserts the full canonical output with `assert.deepStrictEqual`, so an added or
  renamed canonical field breaks the test loudly.
- Edge cases that every mapping must cover: `null` / empty body → `null` or `''` per the canonical
  model; missing optional dates; a `raw` escape hatch that is exactly the host DTO
  (`assert.deepStrictEqual(result.raw, dto)`); unknown enum values map to a defined fallback
  (e.g. an unknown PR state → `'open'` is **not** allowed; the fallback is documented per field).
- Host-specific quirks get their own test, e.g. GitLab `state: "locked"`, GitHub `state_reason`,
  GitLab `author` being `null` after user deletion.

Contract-relevant field set (assumed canonical model, owned by issue #4 — see §14.1):

```ts
export interface Repository {
  id: string; host: HostId; owner: string; name: string; fullName: string;
  description: string | null; private: boolean; defaultBranch: string;
  url: string; archived: boolean; createdAt: string; updatedAt: string; raw?: unknown;
}
export interface PullRequest {
  id: string; number: number; title: string; body: string | null;
  state: 'open' | 'closed' | 'merged'; author: string;
  headRef: string; baseRef: string; url: string;
  createdAt: string; updatedAt: string; labels: Label[]; raw?: unknown;
}
export interface Issue {
  id: string; number: number; title: string; body: string | null;
  state: 'open' | 'closed'; author: string; url: string;
  commentsCount: number; labels: Label[]; createdAt: string; updatedAt: string; raw?: unknown;
}
export interface Comment {
  id: string; author: string; body: string; url: string;
  createdAt: string; updatedAt: string; raw?: unknown;
}
export interface Label {
  id: string; name: string; color: string; description: string | null; raw?: unknown;
}
```

---

## 9. Layer L2/L3 — adapter tests and the Provider contract

### 9.1 Adapter tests over recorded fixtures

One test file per host per resource, e.g. `packages/core/test/adapters/github/pull-request.test.ts`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubAdapter } from '../../../src/adapters/github-adapter';
import { RecordedTransport } from '../../../src/transport/recorded-transport';
import { loadExchanges } from '../../support/fixture-loader';

test('github: pull-request.list.page1 maps to canonical PullRequest[]', () => {
  const transport = new RecordedTransport(loadExchanges('github', 'pull-request.list.page1'));
  const adapter = new GitHubAdapter({ transport, owner: 'octo-org', repo: 'demo-project' });

  const page = await adapter.listPullRequests({ state: 'open', perPage: 2 });

  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].number, 41);
  assert.equal(page.items[0].state, 'open');
  assert.equal(page.items[0].labels[0].name, 'enhancement');
  assert.ok(page.nextCursor);
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].path, '/repos/octo-org/demo-project/pulls');
});
```

Each adapter test file asserts, at minimum:

1. **Request shape** — method, path, and query exactly as recorded (via `transport.calls`).
2. **Canonical output** — the mapped resources.
3. **Raw escape hatch** — `result.raw` is the untouched host payload.
4. **One-request expectation** — `transport.calls.length` is the expected count (a second silent
   request is a failure).
5. **No unmapped request** — an unmatched request surfaces as `ENOMATCH` and fails the test.

### 9.2 The contract suite

`packages/core/test/contract/provider-contract.ts` exports a reusable suite:

```ts
export interface ContractHarness {
  host: HostId;
  /** Build a provider whose transport replays the given scenario. */
  provider(scenario: string): Promise<Provider>;
}

export function runProviderContract(h: ContractHarness): void;
```

`packages/core/test/contract/provider-contract.test.ts` runs it twice:

```ts
runProviderContract({ host: 'github', provider: (s) => githubProvider(s) });
runProviderContract({ host: 'gitlab', provider: (s) => gitlabProvider(s) });
```

The suite covers, for **every** host, using the **same scenario ids**:

| Scenario id | Contract assertion |
|---|---|
| `repository.get.ok` | `getRepository` returns a `Repository` with `owner`, `name`, `fullName`, `private`, `defaultBranch`, `url`; `id` is a non-empty string |
| `repository.get.not-found` | rejects with a normalized not-found error (see §10) |
| `pull-request.list.page1` | returns `PullRequest[]`; `number` is an integer; `state ∈ {open,closed,merged}`; `labels` is an array of `Label` |
| `pull-request.list.page2` | passing the `nextCursor` from page 1 returns the next page; no item appears on both pages; the cursor is **opaque** (assertion: it is not `null`, not `'2'`, and does not contain `page=`) |
| `pull-request.get.ok` | `getPullRequest(n)` returns the same `number` as the list entry |
| `issue.get.ok` | returns an `Issue` with `commentsCount` and `labels` |
| `comment.list.page1` | returns `Comment[]` with `author` and `body` |
| `label.list.ok` | returns `Label[]`; `color` is normalized to a 6-digit hex **without** the leading `#` on both hosts (GitLab returns `#a2eeef`, GitHub `a2eeef`) |
| `errors.404` | normalized not-found error |
| `errors.401` | normalized auth error, and the adapter does **not** retry |
| `errors.500` | normalized server error after the transport's retry budget is exhausted (the fixture's exchange is reusable so all attempts match) |

The expectations themselves live in `packages/core/test/contract/contract-expectations.ts`, keyed by
scenario id, so a scenario's expectation is written once and enforced for both hosts.

`packages/core/test/contract/contract-signature.test.ts` additionally asserts that
`GitHubAdapter.prototype` and `GitLabAdapter.prototype` expose the **same set of method names**
(Provider surface parity), so a method added to one adapter and forgotten in the other fails
immediately.

### 9.3 Opaque cursors

The canonical pagination contract is host-neutral:

```ts
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
```

Cursor format (both hosts): `grb_<base64url-json>` where the JSON payload holds the host-specific
continuation state (GitHub: `{ "page": 2, "per_page": 2 }`; GitLab: `{ "page": 2, "per_page": 2 }`).
The prefix and encoding are part of the SDK contract; the payload is **not** documented and must
not be parsed by clients. A cursor from one host is never valid for another — the contract test
asserts that a GitHub cursor passed to the GitLab adapter fails with an invalid-cursor error
rather than silently returning page 1.

---

## 10. Error coverage

Error fixtures are per host and shared by all resources:

| Fixture | GitHub shape | GitLab shape | Normalized error (kind) |
|---|---|---|---|
| `errors/404.json` | `404` + `{"message":"Not Found", …}` | `404` + `{"message":"404 Project Not Found"}` | `not-found` |
| `errors/401.json` | `401` + `{"message":"Bad credentials"}` | `401` + `{"message":"401 Unauthorized"}` | `auth` |
| `errors/403-rate-limit.json` | `403` + `{"message":"You have exceeded a secondary rate limit"}` | `429` + `{"message":"Retry later"}` | `rate-limit` |
| `errors/422.json` | `422` + `{"message":"Validation Failed", …}` | `400` + `{"message":"title is missing"}` | `validation` |
| `errors/500.json` | `500` + `{"message":"Internal Server Error"}` | `500` + `{"message":"500 Internal Server Error"}` | `server` |

Adapter error tests (`packages/core/test/adapters/<host>/errors.test.ts`) assert:

- the normalized error `kind` and the HTTP `status` carried on the error;
- the host's own error code is preserved in `error.hostCode` where the host provides one
  (GitHub `documentation_url` / `status`, GitLab `message`);
- the raw body is preserved on `error.raw` (truncated to 2048 chars, §5);
- **retry behaviour**: `errors/401` is attempted exactly once; `errors/500` is attempted up to the
  transport's `maxAttempts` (default 4), which the fixture supports through a reusable `*` path
  exchange; `errors/403-rate-limit` is retried only when a wait hint (`retry-after` /
  `x-ratelimit-reset`) is present — the fixture without a hint asserts a single attempt.

The exact error class names, exit codes, and HTTP status mapping are owned by issue #10; this
section pins only the **kind** taxonomy used by the test suite.

---

## 11. Layer L5 — live smoke tests and drift detection

### 11.1 Live smoke tests

`packages/core/test/live/{github,gitlab}.live.test.ts`. They are skipped unless
`GRB_LIVE=1` **and** the host's token env var is set:

```sh
GRB_LIVE=1 GRB_GITHUB_TOKEN=… GRB_GITLAB_TOKEN=… npm run test:live
```

Each live test performs one read-only call per resource (`repository`, `pull-request`, `issue`,
`comment`, `label`) and asserts only **structural** properties:

- the call succeeds and the canonical result has the expected type and non-empty ids;
- the canonical field set equals the field set asserted by the fixture-based contract test
  (field names, not values);
- no assertion depends on a specific id, title, count, or timestamp.

Live tests never write, never mutate, and never print response bodies.

### 11.2 What live tests may not do

They must not assert on values that legitimately change between runs (ids, counts, titles,
timestamps, pagination sizes), must not create issues or pull requests, and must not be
dependency for any other test.

### 11.3 Drift check (`fixtures:verify-live`)

`scripts/verify-fixtures-live.ts` re-issues the recorded requests against the live API and
compares **key paths only** (never values) between the live JSON body and the recorded body:

- a key present live but absent in the fixture → **drift** (a new field appeared);
- a key present in the fixture but absent live → **drift** (a field disappeared);
- a changed value type → **drift**;
- a changed *value* → ignored (expected).

The command prints a report and exits non-zero on drift:

```
DRIFT github/pull-request.list.page1
  + draft_at          (string | null)      added by host
  - body               (string | null)      removed by host
Re-record with: npm run fixtures:record -- --host=github --scenario=pull-request.list.page1
```

---

## 12. Layer L4 — surface tests

- **SDK** (`packages/sdk/test/`): the SDK is a thin wrapper over core; tests cover cursor
  pass-through, error propagation, and remote selection (§3). The SDK tests use the same
  `RecordedTransport` and fixtures as core.
- **CLI** (`packages/cli/test/`): command tests run the CLI in-process with a recorded transport
  injected through the core factory, and assert the **exact stdout** (golden strings, not
  snapshots — a golden file per command under `packages/cli/test/__golden__/`). Exit codes are
  asserted against the error-kind table (issue #10).
- **Server** (`packages/server/test/`): route tests call the HTTP handlers with `node:http`'s
  `Request`/`Response` (or `supertest` if added — **decision: use `node:http` + a small in-process
  listener, no new dependency**). They assert the JSON body, the status code derived from the
  error kind, and that pagination cursors are passed through as opaque strings.

---

## 13. CI

### 13.1 On every push and pull request — `.github/workflows/ci.yml`

Triggers: `push` to `main` and any feature branch, `pull_request` targeting `main`.

Jobs:

| Job | Steps | Secrets |
|---|---|---|
| `lint` | `npm ci` → `npm run lint` | none |
| `typecheck` | `npm ci` → `npm run typecheck` | none |
| `test` | `npm ci` → `npm run test:unit` → `npm run test:adapter` → `npm run test:contract` → `npm run test:surface` → `npm run coverage` | none |
| `fixtures` | `npm ci` → `npm run fixtures:lint` | none |
| `build` | `npm ci` → `npm run build` → `npm pack --dry-run` per package | none |

Node matrix: `22` and `20` (both LTS). The `fixtures` job runs on Node 22 only.

`npm run test` runs the four hermetic layers in one process (unit → adapter → contract → surface)
and is the command contributors use locally; the CI jobs above call the layers separately so a
failure points at one layer.

`npm run fixtures:lint` performs exactly the checks of §7: manifest pinning, per-body checksums,
secret scan, sanitizer idempotency, scenario coverage, orphan detection. It **never** contacts the
network and never writes.

No job in `ci.yml` has network access to a host API, and no job holds a token.

### 13.2 On a schedule and on demand — `.github/workflows/live-smoke.yml`

Triggers:

- `schedule`: `17 3 * * *` (daily, 03:17 UTC) and `23 5 * * 0` (weekly, Sunday 05:23 UTC);
- `workflow_dispatch`: with inputs `host` (`github` | `gitlab` | `all`) and `update_fixtures`
  (`false` by default).

Steps: `npm ci` → `npm run test:live` → `npm run fixtures:verify-live`.

Secrets: `GRB_GITHUB_TOKEN` and `GRB_GITLAB_TOKEN`, scoped to a dedicated `octo-org/demo-project`
fixture account with read-only access.

Failure of this workflow **does not block a pull request**; it opens (or updates) an issue in the
tracker with the drift report, titled `Fixture drift: <host> <scenario>`.

### 13.3 On demand — `.github/workflows/record-fixtures.yml`

Trigger: `workflow_dispatch` only, with inputs `host` and `scenario` (or `all`).

Steps: `npm ci` → `npm run fixtures:record -- --host=<host> --scenario=<scenario>` →
`npm run fixtures:lint` → upload the changed fixture files as a build artifact.

The workflow **does not commit**; a human opens a PR with the regenerated fixtures. This keeps the
token out of any write path and keeps fixture changes reviewable.

### 13.4 Local commands

| Command | Meaning |
|---|---|
| `npm test` | All hermetic layers (unit, adapter, contract, surface) |
| `npm run test:unit` | L1 only |
| `npm run test:adapter` | L2 only |
| `npm run test:contract` | L3 only |
| `npm run test:surface` | L4 only (sdk, cli, server) |
| `npm run test:live` | L5 only; requires `GRB_LIVE=1` + tokens |
| `npm run coverage` | `c8` report + thresholds |
| `npm run fixtures:lint` | Fixture integrity checks (§7) |
| `npm run fixtures:record -- --host=<h> --scenario=<s>` | Record/re-record one scenario |
| `npm run fixtures:verify-live` | Live-vs-fixture key-path drift check |
| `npm run typecheck` / `npm run lint` / `npm run build` | L0 |

---

## 14. Assumptions

1. **Canonical model** is owned by issue #4; this document assumes the field sets in §8. The
   contract test file must be updated when §4 lands — the *shape* of the contract (one suite, two
   hosts, identical scenario ids) does not change.
2. **Fixture schema version** is `1`. The loader rejects any other value; a future schema is a new
   `version` with a migration in `loadFixtureFile()`.
3. **Fixture corpus is committed** to the repository (not an npm package). It is small: the target
   ceiling is 2 MB total.
4. **The fixture account is `octo-org/demo-project`** on GitHub and GitLab, created by a maintainer;
   tokens are CI secrets. Contributors who need to re-record ask a maintainer to run the
   `record-fixtures.yml` workflow.
5. **GitLab self-hosted instances are not fixture-recorded** in v1; only `gitlab.com` is.
6. **Rate-limit header values in fixtures are the recorded ones**, and the fake clock is used for
   any timing assertion; no fixture asserts on real elapsed time.
7. **The `*` reusable-path convention** for retry fixtures is inherited from §5.3 rule 2.

## 15. Open items for other tickets

- Issue #4 (canonical model) owns the exact field names; §8 lists the assumed set.
- Issue #10 owns the error classes, exit codes, and HTTP statuses; §10 pins only the error *kind*.
- Issue #9 owns the CLI command surface; `packages/cli/test/` asserts against whatever §9 fixes.
- Issue #12 (implementation plan) sequences this work; the CI workflows in §13 are part of the
  plan's v1 milestone.
