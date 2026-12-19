/**
 * CNB issue mapping — spec chapter 03 §3.2.5 and chapter 06 §6.5.
 *
 * List payloads omit `body`; the adapter maps body as `null` there. `ended_at` /
 * `end_date` is the closest host field to canonical `dueOn`; CNB accepts a date-only
 * `end_date`, so time-of-day precision is truncated. Host-only `priority`, `work_mode`
 * and custom `properties` stay in `raw`.
 */

import type { Actor, Issue, Label, RawEnvelope, RepoRef, StateReason } from '../../model/index.js';
import { mapActor, mapLabel, type CnbLabelDto, type CnbUserDto } from './map-repository.js';
import { cnbNumber } from './map-pull-request.js';

/** A CNB issue (`api.Issue` list item or `api.IssueDetail`). */
export interface CnbIssueDto {
  id?: string | number | undefined;
  number?: number | string | undefined;
  title?: string | undefined;
  body?: string | null | undefined;
  state?: string | undefined;
  state_reason?: string | null | undefined;
  reason?: string | null | undefined;
  author?: CnbUserDto | null | undefined;
  assignees?: CnbUserDto[] | null | undefined;
  labels?: Array<CnbLabelDto | string> | null | undefined;
  web_url?: string | undefined;
  created_at?: string | null | undefined;
  updated_at?: string | null | undefined;
  closed_at?: string | null | undefined;
  closed_by?: CnbUserDto | null | undefined;
  comment_count?: number | null | undefined;
  invisible?: boolean | undefined;
  ended_at?: string | null | undefined;
  end_date?: string | null | undefined;
  started_at?: string | null | undefined;
  start_date?: string | null | undefined;
  priority?: number | string | null | undefined;
  work_mode?: boolean | null | undefined;
  properties?: unknown;
  locked?: boolean | undefined;
  milestone?: unknown;
  [key: string]: unknown;
}

export interface CnbIssueMappingContext {
  repo: RepoRef;
  number?: number | string | undefined;
  /** Explicit `null` on list reads (the CNB list model omits body). */
  body?: string | null | undefined;
  author?: Actor | undefined;
  assignees?: Actor[] | undefined;
  labels?: Label[] | undefined;
  dueOn?: string | null | undefined;
  isInternal?: boolean | undefined;
  commentsCount?: number | null | undefined;
  raw?: RawEnvelope | undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function issueState(value: unknown): 'open' | 'closed' {
  return text(value).toLowerCase() === 'closed' ? 'closed' : 'open';
}

function stateReason(value: unknown, state: 'open' | 'closed'): StateReason | undefined {
  if (state === 'open') return undefined;
  const normalized = text(value).toLowerCase();
  if (normalized === 'completed' || normalized === 'not_planned' || normalized === 'reopened') {
    return normalized;
  }
  return undefined;
}

function dateOnly(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? value;
}

function issueLabels(
  labels: Array<CnbLabelDto | string> | null | undefined,
  fullName: string,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((label) =>
    typeof label === 'string'
      ? {
          id: label,
          uid: `${fullName}#labels/${encodeURIComponent(label)}`,
          name: label,
          color: null,
          description: null,
          default: false,
        }
      : mapLabel(label, fullName),
  );
}

/** Map a CNB issue — spec chapter 03 §3.2.5. */
export function mapIssue(dto: CnbIssueDto, ctx: CnbIssueMappingContext): Issue {
  const rawNumber = ctx.number ?? dto.number;
  const number = cnbNumber(rawNumber, 'number');
  const state = issueState(dto.state);
  const baseUrl = ctx.repo.url.replace(/\/$/, '');
  const issue: Issue = {
    id: String(number),
    uid: `${ctx.repo.fullName}#${number}`,
    host: 'cnb',
    repo: ctx.repo,
    number,
    title: String(dto.title ?? ''),
    body: ctx.body !== undefined ? ctx.body : (dto.body ?? null),
    state,
    author: ctx.author ?? mapActor(dto.author ?? (dto.user as CnbUserDto | undefined)),
    assignees:
      ctx.assignees ??
      (Array.isArray(dto.assignees) ? dto.assignees.map((user) => mapActor(user)) : []),
    labels: ctx.labels ?? issueLabels(dto.labels, ctx.repo.fullName),
    milestone: null,
    dueOn:
      ctx.dueOn !== undefined
        ? dateOnly(ctx.dueOn)
        : dateOnly(dto.ended_at ?? dto.end_date ?? null),
    isInternal: ctx.isInternal ?? dto.invisible === true,
    createdAt: dto.created_at ?? dto.updated_at ?? '',
    updatedAt: dto.updated_at ?? dto.created_at ?? '',
    closedAt: state === 'closed' ? (dto.closed_at ?? null) : null,
    closedBy: null,
    url: dto.web_url ?? `${baseUrl}/-/issues/${number}`,
    commentsCount: ctx.commentsCount ?? dto.comment_count ?? null,
    locked: false,
  };
  const reason = stateReason(dto.state_reason ?? dto.reason, state);
  if (reason !== undefined) issue.stateReason = reason;
  if (ctx.raw !== undefined) issue.raw = ctx.raw;
  return issue;
}
