---
'@git-remote-bridge/core': patch
'@git-remote-bridge/sdk': patch
'@git-remote-bridge/cli': patch
'@git-remote-bridge/server': patch
---

gh compatibility facade breadth (spec chapter 11, amendment 50): `gh repo view` answers the full
`--json` field set, `gh pr create` reaches `createPullRequest`, and `gh issue list` runs the
transcribed `IssueList` query. `repos.readme` and the `GET /repos/{owner}/{repo}/readme` REST route
now forward the `ref` query parameter, and `Repository` answers `sshUrl`, `isPrivate`,
`visibility`, counts, topics, language, license and the timestamps from the canonical model. All
four packages move together because their `0.x` internal ranges are exact pins.
