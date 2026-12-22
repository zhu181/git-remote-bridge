# @git-remote-bridge/cli

## 0.2.0

### Minor Changes

- Eight-host Provider support (the v2 host-expansion specification): six new adapters — Gitea,
  Forgejo, Bitbucket Cloud, Gitee, GitCode and CNB — join GitHub and GitLab, each with its own
  capability matrix, transport profile, pagination strategy and canonical mapping. The six new hosts'
  fixtures are **transcribed** from documented wire shapes, not recorded: no host has been exercised
  against a live API yet, and `docs/spec/host-expansion.md` §9.2 lists the behaviors that remain
  unverified. Capability matrices make the gaps explicit — Bitbucket Cloud has no issue tracker and no
  label API, so every `issues.*` and `labels.*` capability is `unsupported` and errors before HTTP.

  BREAKING: `Issue.number` and `Comment.parent.number` are now `number | string`, because Gitee's
  issue identifiers are alphanumeric (e.g. `IL430Z`, case-sensitive, no `#`) and CNB may answer
  numeric-looking strings. Issue selectors accept `number | string`; numeric hosts (GitHub, GitLab,
  Gitea, Forgejo, Bitbucket) reject non-numeric string selectors client-side with `ValidationError`
  before any HTTP call. Pull request numbers stay numeric. Code that compares, sorts or formats
  `Issue.number` must handle both types.

  This release also carries the `gh` compatibility facade breadth from the S18 slice (chapter 11,
  amendment 50): `gh repo view` answers the full `--json` field set, `gh pr create` reaches
  `createPullRequest`, and `gh issue list` runs the transcribed `IssueList` query.

  All four packages move together because their `0.x` internal ranges are exact pins.

### Patch Changes

- 9180869: gh compatibility facade breadth (spec chapter 11, amendment 50): `gh repo view` answers the full
  `--json` field set, `gh pr create` reaches `createPullRequest`, and `gh issue list` runs the
  transcribed `IssueList` query. `repos.readme` and the `GET /repos/{owner}/{repo}/readme` REST route
  now forward the `ref` query parameter, and `Repository` answers `sshUrl`, `isPrivate`,
  `visibility`, counts, topics, language, license and the timestamps from the canonical model. All
  four packages move together because their `0.x` internal ranges are exact pins.
- Updated dependencies [9180869]
- Updated dependencies
  - @git-remote-bridge/core@0.2.0
  - @git-remote-bridge/sdk@0.2.0
  - @git-remote-bridge/server@0.2.0
