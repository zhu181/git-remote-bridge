/**
 * Public entry point of the canonical model.
 *
 * The canonical model is a set of plain data interfaces (spec chapter 02). Every Adapter maps
 * a host's payload into these shapes; every surface (CLI, HTTP server, SDK) consumes only these
 * shapes. The host's own payload is never leaked except through the optional `raw` escape hatch.
 */

export type { Actor } from './actor.js';
export type { Comment } from './comment.js';
export type { Issue, IssueState, StateReason } from './issue.js';
export type { Label } from './label.js';
export type { MilestoneRef } from './milestone-ref.js';
export type { Cursor, Page } from './page.js';
export type { PullRequest, PullRequestState } from './pull-request.js';
export type { HostId, IsoDateTime, RawEnvelope, RawPayload, RawSource } from './raw-envelope.js';
export type { RepoReadme } from './readme.js';
export type { Repo, Visibility } from './repo.js';
export type { RepoRef } from './repo-ref.js';
