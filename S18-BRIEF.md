# S18 — compat breadth: `gh repo view`, `gh pr create`, `gh issue list` (amendment 50)

**Branch**: `s18-compat-breadth` (base: `main` after the S17 release commit)
**Spec**: `docs/spec/v1.md` chapter 11 — §2 command table, §4 REST table, §7 corpus claim, and the
new amendment 50 in §2.1.

## Goal

Chapter 11 §2 lists eight in-scope `gh` commands. The facade implements five of them; `label list`
already works but is documented as out of scope, and `repo view` / `pr create` / `issue list` are
missing. After this slice the table and the code agree, and every deviation is written down.

## Where you work

Worktree `D:/worktrees/git-remote-bridge/s18-compat-breadth` on branch `s18-compat-breadth`.
`cd` there first, then `git merge main --no-edit` before touching anything.

`npm ci` fails in this sandbox with EPERM on workspace symlinks; the accepted workaround is to
recreate `node_modules/@git-remote-bridge/{core,sdk,cli,server}` as directories whose
`package.json` has `main`/`types` pointing at the real `packages/<name>/src/index.ts`.

## 1. `gh repo view`

The default path already works. Two gaps.

**1a. `--json` fields.** `gh repo view --json <fields>` sends one `RepositoryInfo` query whose
selection set is built from gh's `RepositoryFields` (`api/query_builder.go:476-553`). Add to
`Repository` in `packages/server/src/compat/schema.ts` every field the canonical `Repo`
(`packages/core/src/model/repo.ts:7-74`) can source, with gh's exact GraphQL types:

| field                                  | type                         | canonical source                                                                  |
| -------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `homepageUrl`                          | `URI`                        | `repo.homepage`                                                                   |
| `stargazerCount`                       | `Int!`                       | `repo.stars`                                                                      |
| `forkCount`                            | `Int!`                       | `repo.forks`                                                                      |
| `isArchived`                           | `Boolean!`                   | `repo.isArchived`                                                                 |
| `isTemplate`                           | `Boolean!`                   | `repo.isTemplate`                                                                 |
| `visibility`                           | `RepositoryVisibility!`      | `repo.visibility` (`public`/`private`/`internal` → `PUBLIC`/`PRIVATE`/`INTERNAL`) |
| `createdAt` / `updatedAt` / `pushedAt` | `DateTime`                   | the same-named `Repo` fields                                                      |
| `repositoryTopics(first, after)`       | `RepositoryTopicConnection!` | `repo.topics` → `{ nodes: [{ topic: { name } }], totalCount, pageInfo }`          |
| `primaryLanguage`                      | `Language`                   | `{ name: repo.language }` when non-null, else `null`                              |
| `licenseInfo`                          | `License`                    | `{ key, name, spdxId }` from `repo.license`                                       |
| `watchers`                             | `Watchers!`                  | `{ totalCount: repo.watchers ?? 0 }`                                              |
| `diskUsage`                            | `Int`                        | `null` (no canonical source)                                                      |

Add the supporting types (`RepositoryVisibility` enum, `RepositoryTopic`, `RepositoryTopicConnection`,
`Topic`, `Language`, `License`, `Watchers`) following the SDL style already in the file. Any gh
field **not** in this table stays absent: `gh repo view --json viewerHasStarred` then fails schema
validation, which is the honest failure mode of chapter 11 §4 — record it there, do not fake it.

**1b. `?ref=` on the README read.** `gh repo view --branch X` sends
`GET /repos/{owner}/{repo}/readme?ref=X`; `rest.ts:344-349` ignores the query string, so the
default-branch README is shown for a branch that may not have one. Fix it end to end:

- `packages/core/src/provider/provider.ts:148` — `readme(repo: string, options?: { ref?: string })`.
- GitHub adapter (`github-adapter.ts:666`) — pass `?ref=` when `options.ref` is set.
- GitLab adapter keeps rejecting (`repos.readme` is unsupported there) — no change.
- `rest.ts` — parse the query string of the request, forward `ref`, and keep the existing
  host-native 404 when the README is missing on that ref.

**1c. Stale deviations.** `repositoryOf` (`schema.ts:1079-1103`) says the canonical model has no
SSH-URL/wiki/visibility/parent state and answers `sshUrl: null`, `isPrivate: true`. The model does
carry `sshUrl` and `visibility` (`repo.ts:22-41`). Answer `sshUrl: repo.sshUrl` and
`isPrivate: repo.visibility === 'private'`, and rewrite the comment to list only the deviations
that remain (`hasWikiEnabled: false`, `viewerPermission: 'WRITE'`, `parent: null`).

## 2. `gh pr create`

`gh pr create` issues four requests. The first one — `api.GitHubRepo` — already fails today
because `mergeCommitAllowed`, `rebaseMergeAllowed`, `squashMergeAllowed` are missing from
`Repository`. Then the mutation is missing too.

**2a. Merge-method booleans** on `Repository` (`Boolean!`), constant `true` for all three, added to
the deviation comment beside `hasWikiEnabled`.

**2b. The mutation.** gh sends (`api/queries_pr.go:491-512`):

```graphql
mutation PullRequestCreate($input: CreatePullRequestInput!) {
  createPullRequest(input: $input) {
    pullRequest {
      id
      url
    }
  }
}
```

Add to the SDL:

```graphql
input CreatePullRequestInput {
  clientMutationId: String
  repositoryId: ID!
  title: String!
  body: String
  baseRefName: String
  headRefName: String!
  draft: Boolean
  maintainerCanModify: Boolean
}
type CreatePullRequestPayload {
  clientMutationId: String
  pullRequest: PullRequest
}
```

and `createPullRequest(input: CreatePullRequestInput!): CreatePullRequestPayload!` on `Mutation`.
Resolve it with `provider.pullRequests.create`:

- `repositoryId` is a facade node id — decode it with `decodeNodeId` (`compat/node-ids.ts`) and use
  `owner/repo` as the repo reference; a non-`repository` kind is the chapter 11 §6 NOT_FOUND.
- `title` → `title`, `body` → `body`, `headRefName` → `sourceRef`, `baseRefName` → `targetRef`
  (omit when null so the default branch applies), `draft` → `isDraft`.
- `maintainerCanModify` has no canonical equivalent: accept and ignore it (deviation).
- Answer `{ pullRequest: { id, url } }` from the returned canonical `PullRequest`, reusing the
  existing `pullRequestOf`/`idOf` helpers so the ids are consistent with `repository.pullRequest`.

**2c. What still fails, and must be documented.** gh's follow-ups
`updatePullRequest` (only with `--label/--assignee/--milestone/--project`), `requestReviews`
(`--reviewer`), `Repository.forks` (only when no pushable remote exists) and
`Repository.pullRequestTemplates` (editor mode) stay absent. `gh pr create --label x` therefore
fails schema validation instead of silently dropping the label. Put each of these in the §4
deviation note.

## 3. `gh issue list`

The default query is already fully supported by the schema — nothing in the resolver needs to
change. What is missing is coverage: `packages/server/test/compat-queries.ts` has no `IssueList`
entry, so the facade has never been asked this question. Add gh's verbatim text
(`pkg/cmd/issue/list/http.go:28-45`, `IssueGraphQL` fragment from `api/query_builder.go:385-465`):

```graphql
fragment issue on Issue {
  number
  title
  url
  state
  updatedAt
  labels(first: 100) {
    nodes {
      id
      name
      description
      color
    }
    totalCount
  }
  stateReason
}
query IssueList(
  $owner: String!
  $repo: String!
  $limit: Int
  $endCursor: String
  $states: [IssueState!] = OPEN
  $assignee: String
  $author: String
  $mention: String
) {
  repository(owner: $owner, name: $repo) {
    hasIssuesEnabled
    issues(
      first: $limit
      after: $endCursor
      orderBy: { field: CREATED_AT, direction: DESC }
      states: $states
      filterBy: { assignee: $assignee, createdBy: $author, mentioned: $mention }
    ) {
      totalCount
      nodes {
        ...issue
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
```

plus a fixture and a test: 200, two issues, `stateReason`, labels, `pageInfo.hasNextPage`.

Three behavioural deviations already in the code stay as they are and go into the §4 note:
`totalCount` is the page length, `mentioned` yields an empty connection, `createdBy` filters
client-side, and `--search` / `--label` / `--milestone` (which switch gh to the search path, needing
`SearchType.ISSUE_ADVANCED`) fail schema validation.

## 4. `gh label list` — documentation only

`packages/server/test/compat-queries.ts:710` holds gh's verbatim `LabelList` query,
`schema.ts:525` implements `repository.labels(...)` and
`packages/server/test/compat-facade.test.ts:472` asserts it. It is **GraphQL**, so there is no
`GET /labels` REST row and none should be added. Move it to in-scope in §2.

## 5. Spec

**Amendment 50** (append to §2.1, after 49), one paragraph:

- chapter 11 §2: `label list` moves to in scope (GraphQL `repository.labels`), and `repo view`,
  `pr create`, `issue list` are added with their prerequisite queries.
- chapter 11 §4: no REST `GET /labels` exists (labels are GraphQL only); the facade's REST table
  stays as it is. The deviation list from §1b/§2c/§3 lives here.
- chapter 11 §8: out-of-scope list loses `label list`, keeps `glab`/webhooks/other commands.

**§7 corpus claim.** Chapter 11 §7 says the compat corpus "records real gh↔GitHub traffic once —
manual, credentialed". That is not what the repository contains: `compat-queries.ts` is query text
transcribed from gh's source, and the `github-*.json` fixtures are hand-authored
(`recordedAt: 2026-11-29T21:40:00Z`). Rewrite the claim to say exactly that, and that the
responses are verified by the manual live pass of §3 (done bar), not by a recording run.

## Definition of done

1. `npm run check` exits 0 in the worktree (lint, format, typecheck, build, test, coverage,
   fixtures:lint). Test count must not fall.
2. New tests beside their neighbours:
   - `compat-facade.test.ts` — `gh repo view` default query (name/owner/description), a `--json`
     query selecting at least `stargazerCount`, `visibility`, `repositoryTopics`, `licenseInfo`,
     `primaryLanguage`; `sshUrl`/`isPrivate` now sourced from the model.
   - `compat-facade.test.ts` — `createPullRequest` happy path (asserts the canonical call's
     arguments and the returned `id`/`url`), unknown `repositoryId` → NOT_FOUND.
   - `compat-rest.test.ts` (or its neighbour) — `GET /repos/{o}/{r}/readme?ref=feature-x` reaches
     `repos.readme` with `{ ref: 'feature-x' }`, and without the param it is unchanged.
   - `compat-facade.test.ts` — `gh issue list` default query returns the fixture issues.
3. Fixtures hand-authored in the existing style, listed in `fixtures/manifest.json`.
4. No `as any`, prettier clean, `fixtures:lint` green.
5. One commit: `S18: compat breadth — repo view, pr create, issue list (amendment 50)`.
   Nothing pushed, no PR.
6. Report: files changed, test count, `npm run check` exit code, and the full text of amendment 50
   and the §7 rewrite so they can be reviewed without opening the diff.
