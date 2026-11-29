/**
 * The key/value blocks of the single-resource commands — spec chapter 07 §3.3.
 *
 * Every block is a projection of the canonical model; the JSON mode prints the same value
 * verbatim.
 */

import type { Comment, Issue, Label, PullRequest, Repo } from '@git-remote-bridge/core';

import { formatCell } from './format.js';

/** One line of a key/value block. */
export type Pair = readonly [key: string, value: unknown];

function logins(actors: readonly { login: string }[] | undefined): string {
  if (actors === undefined) return '-';
  if (actors.length === 0) return '';
  return actors.map((actor) => actor.login).join(', ');
}

function labelNames(labels: readonly Label[] | undefined): string {
  if (labels === undefined) return '-';
  if (labels.length === 0) return '';
  return labels.map((label) => label.name).join(', ');
}

function milestoneTitle(milestone: { title: string } | null | undefined): string {
  if (milestone === null || milestone === undefined) return '-';
  return milestone.title;
}

/**
 * The `repo view` block.
 */
export function repoPairs(repo: Repo): Pair[] {
  return [
    ['name', repo.name],
    ['fullName', repo.fullName],
    ['host', repo.host],
    ['owner', repo.owner?.login],
    ['visibility', repo.visibility],
    ['description', repo.description],
    ['defaultBranch', repo.defaultBranch],
    ['fork', repo.isFork],
    ['archived', repo.isArchived],
    ['url', repo.url],
    ['stars', repo.stars],
    ['topics', repo.topics === undefined ? '-' : repo.topics.join(', ')],
    ['createdAt', repo.createdAt],
    ['updatedAt', repo.updatedAt],
  ];
}

/**
 * The `pull-request view` block.
 */
export function pullRequestPairs(pr: PullRequest): Pair[] {
  return [
    ['number', pr.number],
    ['title', pr.title],
    ['state', pr.state],
    ['draft', pr.isDraft],
    ['author', pr.author?.login],
    ['assignees', logins(pr.assignees)],
    ['reviewers', logins(pr.reviewers)],
    ['labels', labelNames(pr.labels)],
    ['milestone', milestoneTitle(pr.milestone)],
    ['sourceRef', pr.sourceRef],
    ['targetRef', pr.targetRef],
    ['sourceSha', pr.sourceSha],
    ['targetSha', pr.targetSha],
    ['createdAt', pr.createdAt],
    ['updatedAt', pr.updatedAt],
    ['closedAt', pr.closedAt],
    ['mergedAt', pr.mergedAt],
    ['mergedBy', pr.mergedBy?.login],
    ['mergeCommitSha', pr.mergeCommitSha],
    ['commentsCount', pr.commentsCount],
    ['locked', pr.locked],
    ['url', pr.url],
    ['uid', pr.uid],
  ];
}

/**
 * The `issue view` block.
 */
export function issuePairs(issue: Issue): Pair[] {
  // The canonical model of chapter 04 has no due date and no internal flag; the host payload
  // may carry them, so they are read defensively and shown as `-` when the host does not.
  const extra = issue as unknown as { dueOn?: string | null; isInternal?: boolean | null };
  return [
    ['number', issue.number],
    ['title', issue.title],
    ['state', issue.state],
    ['stateReason', issue.stateReason],
    ['author', issue.author?.login],
    ['assignees', logins(issue.assignees)],
    ['labels', labelNames(issue.labels)],
    ['milestone', milestoneTitle(issue.milestone)],
    ['dueOn', extra.dueOn],
    ['isInternal', extra.isInternal],
    ['createdAt', issue.createdAt],
    ['updatedAt', issue.updatedAt],
    ['closedAt', issue.closedAt],
    ['closedBy', issue.closedBy?.login],
    ['commentsCount', issue.commentsCount],
    ['locked', issue.locked],
    ['url', issue.url],
    ['uid', issue.uid],
  ];
}

/**
 * The `comment view` block.
 */
export function commentPairs(comment: Comment): Pair[] {
  return [
    ['id', comment.id],
    ['author', comment.author?.login],
    ['body', comment.body],
    ['createdAt', comment.createdAt],
    ['updatedAt', comment.updatedAt],
    ['isSystem', comment.isSystem],
    ['isInternal', comment.isInternal],
    ['inReplyToId', comment.inReplyToId],
    ['url', comment.url],
    ['uid', comment.uid],
  ];
}

/**
 * The `label view` block.
 */
export function labelPairs(label: Label): Pair[] {
  return [
    ['name', label.name],
    ['color', label.color],
    ['description', label.description],
    ['default', label.default],
    ['url', (label as { url?: string | null }).url],
    ['uid', label.uid],
  ];
}

/**
 * The value of a key/value pair, rendered like a table cell.
 */
export function pairValue(value: unknown): string {
  return formatCell(value);
}
