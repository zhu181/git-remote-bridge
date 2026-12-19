/**
 * Helpers shared by the command handlers — spec chapter 07 §3.2 and §3.3.
 */

import {
  ValidationError,
  normalizeIssueNumber,
  type ResolvedRepoRef,
} from '@git-remote-bridge/core';

import { resolveRepoRef } from '@git-remote-bridge/sdk';

import type { CliContext } from '../context.js';

/** The kind of the parent of a comment. */
export type ParentKind = 'issue' | 'pull_request';

/**
 * Drop the `undefined` entries of an options object.
 *
 * The provider options of chapter 04 use optional properties that may not be `undefined`
 * (the compiler runs with `exactOptionalPropertyTypes`), so an unset flag is an absent
 * property rather than an `undefined` one.
 */
export type Compact<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/**
 * Drop the `undefined` entries of an options object.
 */
export function compact<T extends Record<string, unknown>>(input: T): Compact<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) result[key] = value;
  }
  return result as Compact<T>;
}

/** A resolved resource: the repository and the canonical number. */
export interface ResourceTarget<Number extends number | string = number | string> {
  /** The resolved repository. */
  readonly repo: ResolvedRepoRef;
  /** The repository as the provider wants it: `owner/name`. */
  readonly repoString: string;
  /** The canonical number of the resource (issues may be alphanumeric strings). */
  readonly number: Number;
}

/**
 * The repository argument of a command.
 */
export function repoArgument(ctx: CliContext, index = 0): string {
  const value = ctx.positionals[index];
  if (value === undefined || value.length === 0) {
    throw new ValidationError('a repository reference is required', {
      details: { fields: { repo: 'a repository reference is required' } },
    });
  }
  return value;
}

/**
 * Resolve a repository reference against the remote of the run.
 *
 * The reference is validated here so that a bad reference fails with exit code 2 before any
 * request is made.
 */
export function resolveRepo(ctx: CliContext, ref: string): ResolvedRepoRef {
  return resolveRepoRef(ref, ctx.remote());
}

/**
 * The repository as the provider wants it.
 */
export function repoString(repo: ResolvedRepoRef): string {
  return `${repo.owner}/${repo.name}`;
}

/**
 * Split a `owner/repo#12` / `owner/repo!12` selector — chapter 07 §3.2 S1.
 */
export function splitUidSelector(
  value: string,
): { ref: string; number: string; kind: ParentKind } | undefined {
  const hash = value.lastIndexOf('#');
  if (hash > 0) {
    return { ref: value.slice(0, hash), number: value.slice(hash + 1), kind: 'issue' };
  }
  const bang = value.lastIndexOf('!');
  if (bang > 0) {
    return { ref: value.slice(0, bang), number: value.slice(bang + 1), kind: 'pull_request' };
  }
  return undefined;
}

/**
 * Parse a canonical number — chapter 07 §3.2 S4.
 */
export function parseNumber(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ValidationError(`${what} must be a positive integer`, {
      details: { fields: { number: `${what} must be a positive integer` } },
    });
  }
  return parsed;
}

/**
 * Parse an issue selector — chapter 1 §1.3. Issues may carry alphanumeric host-native numbers;
 * numeric hosts reject non-numeric values through `normalizeIssueNumber` before any request.
 */
export function parseIssueNumber(ctx: CliContext, value: string, what: string): number | string {
  if (value.length === 0 || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) {
    throw new ValidationError(`${what} must be a positive integer or issue number`, {
      details: { fields: { number: `${what} must be a positive integer or issue number` } },
    });
  }
  const parsed = /^\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed === 'number' && (!Number.isSafeInteger(parsed) || parsed < 1)) {
    throw new ValidationError(`${what} must be a positive integer`, {
      details: { fields: { number: `${what} must be a positive integer` } },
    });
  }
  return normalizeIssueNumber(ctx.remote().host, parsed);
}

/**
 * The number of a resource: the second positional argument or `--number`.
 *
 * `--number` and the positional argument exclude each other (chapter 07 §3.2 S2).
 */
export function resourceNumber(
  ctx: CliContext,
  what: string,
  kind: ParentKind = 'pull_request',
): number | string {
  const flagValue = ctx.flag('number');
  const positional = ctx.positionals[1];
  if (flagValue !== undefined && positional !== undefined) {
    throw new ValidationError('--number and the number argument cannot be used together', {
      details: {
        fields: {
          number: '--number cannot be combined with the number argument',
        },
      },
    });
  }
  const parse = (value: string): number | string =>
    kind === 'issue' ? parseIssueNumber(ctx, value, what) : parseNumber(value, what);
  if (flagValue !== undefined) return parse(flagValue);
  if (positional !== undefined) return parse(positional);
  throw new ValidationError(`a ${what} is required`, {
    details: { fields: { number: `a ${what} is required` } },
  });
}

/**
 * Resolve the repository and the number of a resource.
 */
export function resourceTarget(ctx: CliContext, what: string, kind: 'issue'): ResourceTarget;
export function resourceTarget(
  ctx: CliContext,
  what: string,
  kind?: 'pull_request',
): ResourceTarget<number>;
export function resourceTarget(
  ctx: CliContext,
  what: string,
  kind: ParentKind = 'pull_request',
): ResourceTarget<number | string> {
  const argument = repoArgument(ctx);
  const uid = splitUidSelector(argument);
  if (uid !== undefined) {
    const repo = resolveRepo(ctx, uid.ref);
    const number =
      kind === 'issue' ? parseIssueNumber(ctx, uid.number, what) : parseNumber(uid.number, what);
    return { repo, repoString: repoString(repo), number };
  }
  const repo = resolveRepo(ctx, argument);
  const number = resourceNumber(ctx, what, kind);
  return { repo, repoString: repoString(repo), number };
}

/**
 * The parent of a comment: an issue or a pull request — chapter 07 §3.2 S5.
 */
export function commentParent(ctx: CliContext): { parent: ResourceTarget; kind: ParentKind } {
  const argument = repoArgument(ctx);
  const uid = splitUidSelector(argument);
  const kindFlag = ctx.flag('kind');

  let kind: ParentKind = 'issue';
  if (uid !== undefined) kind = uid.kind;
  if (kindFlag !== undefined) {
    if (kindFlag !== 'issue' && kindFlag !== 'pull-request') {
      throw new ValidationError('--kind must be issue or pull-request', {
        details: { fields: { kind: '--kind must be issue or pull-request' } },
      });
    }
    kind = kindFlag === 'issue' ? 'issue' : 'pull_request';
  }

  const repo = resolveRepo(ctx, uid !== undefined ? uid.ref : argument);
  const number =
    uid !== undefined
      ? kind === 'issue'
        ? parseIssueNumber(ctx, uid.number, 'number')
        : parseNumber(uid.number, 'number')
      : resourceNumber(ctx, 'number', kind);
  return { parent: { repo, repoString: repoString(repo), number }, kind };
}

/**
 * The body of a command: `--body`, `--body-file` or standard input for `-`.
 */
export async function readBody(ctx: CliContext): Promise<string | undefined> {
  const body = ctx.flag('body');
  const bodyFile = ctx.flag('body-file');
  if (bodyFile !== undefined) {
    if (bodyFile === '-') {
      return await readStdin();
    }
    const { readFileSync } = await import('node:fs');
    try {
      return readFileSync(bodyFile, 'utf8');
    } catch (cause) {
      throw new ValidationError(`cannot read --body-file: ${bodyFile}`, {
        details: {
          fields: {
            'body-file': cause instanceof Error ? cause.message : 'the file could not be read',
          },
        },
      });
    }
  }
  return body;
}

/**
 * Read standard input.
 */
export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The `--order` flag of a list command: `field:direction`.
 */
export function parseOrder(
  value: string | undefined,
  allowed: readonly string[],
): { field: string; direction: 'asc' | 'desc' } | undefined {
  if (value === undefined) return undefined;
  const [field, direction] = value.split(':');
  if (field === undefined || !allowed.includes(field)) {
    throw new ValidationError(`--order must be one of ${allowed.join(', ')}`, {
      details: { fields: { order: `--order must be one of ${allowed.join(', ')}` } },
    });
  }
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') {
    throw new ValidationError('--order direction must be asc or desc', {
      details: { fields: { order: '--order direction must be asc or desc' } },
    });
  }
  return { field, direction: direction ?? defaultDirection(field) };
}

/**
 * The default direction of an order field — chapter 04 §3.
 */
function defaultDirection(field: string): 'asc' | 'desc' {
  return field === 'number' || field === 'title' ? 'asc' : 'desc';
}

/**
 * The `--milestone` / `--milestone-title` pair.
 */
export function parseMilestone(
  ctx: CliContext,
): { id?: string; number?: number; title?: string } | undefined {
  const number = ctx.flag('milestone');
  const title = ctx.flag('milestone-title');
  if (number === undefined && title === undefined) return undefined;
  const milestone: { id?: string; number?: number; title?: string } = {};
  if (number !== undefined) milestone.number = parseNumber(number, 'milestone number');
  if (title !== undefined) milestone.title = title;
  return milestone;
}

/**
 * The list of assignees: logins.
 */
export function actorSelectors(logins: readonly string[]): { login: string }[] {
  return logins.map((login) => ({ login }));
}

/**
 * A short date — the `UPDATED` column of the list tables.
 */
export function shortDate(value: string | undefined): string {
  if (value === undefined) return '-';
  return value.slice(0, 10);
}
