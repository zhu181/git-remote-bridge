/**
 * The REST shim of the compatibility facade — spec chapter 11 §4.
 *
 * The in-scope paths are the ones `gh` sends for the commands of chapter 11 §2: the label
 * writes (`gh label create`, `gh label edit`), the README read of `gh repo view` and the
 * repository read that carries `gh`'s id / permission prerequisites. Each is reached with or
 * without the GitHub Enterprise REST prefix `/api/v3`. Unknown paths answer the host-native 404
 * of chapter 11 §6 — never a partial implementation.
 */

import type { Label, Provider, Repo, RepoReadme, UpdateLabelInput } from '@git-remote-bridge/core';
import { ValidationError } from '@git-remote-bridge/core';

import { encodeNodeId } from './node-ids.js';

/** The GitHub Enterprise REST prefix gh puts in front of REST paths. */
const API_V3_PREFIX = '/api/v3';

/** The six-digit hex a GitHub label color is — with or without the leading `#`. */
const HEX_COLOR = /^#?[0-9a-fA-F]{6}$/;

/** The repository a REST path addresses. */
export interface CompatRepoPath {
  readonly owner: string;
  readonly repo: string;
}

/**
 * A REST path of the shim, matched by method and path — chapter 11 §4.
 *
 * The union is the single list of the paths the facade serves: a route that is not here answers
 * the host-native 404.
 */
export type CompatRestRoute =
  | ({ readonly kind: 'label-create' } & CompatRepoPath)
  | ({ readonly kind: 'label-update'; readonly label: string } & CompatRepoPath)
  | ({ readonly kind: 'readme'; readonly ref?: string } & CompatRepoPath)
  | ({ readonly kind: 'repo' } & CompatRepoPath);

/** The GitHub-shaped label DTO the shim answers with. */
export interface CompatLabelDto {
  readonly id: number;
  readonly node_id: string;
  readonly url: string;
  readonly name: string;
  readonly color: string | null;
  readonly default: boolean;
  readonly description: string | null;
}

/** The GitHub-shaped README DTO the shim answers with — chapter 11 §4. */
export interface CompatReadmeDto {
  readonly content: string;
  readonly encoding: string;
  readonly html_url: string;
  readonly name: string;
  readonly path: string;
  readonly sha: string;
}

/**
 * The GitHub-shaped repository DTO the shim answers with — chapter 11 §4.
 *
 * The fields are the ones a GitHub REST client needs to address the repository and decide
 * whether it may write to it (`id`, `node_id`, `full_name`, `owner`, `private`, `permissions`);
 * everything else the canonical model carries stays behind the facade until a client asks for it.
 */
export interface CompatRepoDto {
  readonly id: number;
  readonly node_id: string;
  readonly name: string;
  readonly full_name: string;
  readonly owner: {
    readonly login: string;
    readonly id: number;
    readonly type: string;
  };
  readonly private: boolean;
  readonly html_url: string;
  readonly description: string | null;
  readonly fork: boolean;
  readonly archived: boolean;
  readonly visibility: string;
  readonly default_branch: string | null;
  readonly permissions: {
    readonly admin: boolean;
    readonly maintain: boolean;
    readonly push: boolean;
    readonly triage: boolean;
    readonly pull: boolean;
  };
}

/** Decode the captured path segments, or `undefined` when one is not valid UTF-8. */
function decodeSegments<T>(
  match: RegExpExecArray,
  build: (owner: string, repo: string, rest: string) => T,
): T | undefined {
  // A %-escaped path that is not valid UTF-8 (e.g. `%ZZ`) is a no-match, not a crash — an
  // unparseable segment answers the host-native 404 like any unknown path.
  try {
    return build(
      decodeURIComponent(match[1] as string),
      decodeURIComponent(match[2] as string),
      // A path with no third segment (`GET /repos/{owner}/{repo}`) has nothing to decode.
      match[3] === undefined ? '' : decodeURIComponent(match[3]),
    );
  } catch {
    return undefined;
  }
}

/**
 * Map a method, path and query onto a route of the shim, tolerating the `/api/v3` prefix.
 *
 * The query is only read for the routes that carry one: `GET …/readme?ref=` (gh `repo view
 * --branch`) forwards the branch, every other route ignores it.
 */
export function matchRestRoute(
  method: string,
  pathname: string,
  query?: URLSearchParams,
): CompatRestRoute | undefined {
  const rest = pathname.startsWith(API_V3_PREFIX) ? pathname.slice(API_V3_PREFIX.length) : pathname;
  if (method === 'POST') {
    const match = /^\/repos\/([^/]+)\/([^/]+)\/labels$/.exec(rest);
    if (match !== null) {
      return decodeSegments(match, (owner, repo) => ({ kind: 'label-create', owner, repo }));
    }
  }
  if (method === 'PATCH') {
    const match = /^\/repos\/([^/]+)\/([^/]+)\/labels\/([^/]+)$/.exec(rest);
    if (match !== null) {
      return decodeSegments(match, (owner, repo, label) => ({
        kind: 'label-update',
        owner,
        repo,
        label,
      }));
    }
  }
  if (method === 'GET') {
    const repoMatch = /^\/repos\/([^/]+)\/([^/]+)$/.exec(rest);
    if (repoMatch !== null) {
      return decodeSegments(repoMatch, (owner, repo) => ({ kind: 'repo', owner, repo }));
    }
    const match = /^\/repos\/([^/]+)\/([^/]+)\/readme$/.exec(rest);
    if (match !== null) {
      const ref = query?.get('ref') ?? undefined;
      return decodeSegments(match, (owner, repo) => ({
        kind: 'readme',
        owner,
        repo,
        ...(ref === undefined || ref === '' ? {} : { ref }),
      }));
    }
  }
  return undefined;
}

/** True when the path belongs to the REST shim's territory (host-native 404s inside). */
export function isCompatRestPath(pathname: string): boolean {
  return (
    pathname === API_V3_PREFIX ||
    pathname.startsWith(`${API_V3_PREFIX}/`) ||
    pathname.startsWith('/repos/')
  );
}

/** The GitHub label DTO derived from the canonical model at request time (chapter 11 C9). */
export function labelDtoOf(
  label: Label,
  host: string,
  match: CompatRepoPath,
  hostHeader: string | undefined,
): CompatLabelDto {
  const origin = `https://${hostHeader ?? `${host}.grb.test`}`;
  return {
    id: numericId(label.id),
    node_id: encodeNodeId({
      kind: 'label',
      host,
      owner: match.owner,
      repo: match.repo,
      ...(label.id !== null && label.id !== undefined ? { id: label.id } : {}),
    }),
    url: `${origin}/repos/${match.owner}/${match.repo}/labels/${encodeURIComponent(label.name)}`,
    name: label.name,
    color: label.color,
    default: label.default,
    description: label.description,
  };
}

/** The host-native decimal id as a GitHub numeric id, when it is numeric. */
function numericId(id: string | null | undefined): number {
  if (id === null || id === undefined) return 0;
  const value = Number(id);
  return Number.isSafeInteger(value) ? value : 0;
}

/** The canonical color of a GitHub hex color, or a validation error — chapter 09 §6.1. */
function hexColorOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new ValidationError(`the ${field} must be a 6-digit hex color`, {
      details: { fields: { [field]: 'must be a 6-digit hex color' } },
    });
  }
  // The canonical color is a hex value without the leading `#` (chapter 08 §7.6).
  return value.startsWith('#') ? value.slice(1) : value;
}

/** The canonical `CreateLabelInput` of the shim's request body. */
export function labelInputOf(body: Record<string, unknown> | undefined): {
  name: string;
  color?: string;
  description?: string;
} {
  const name = body?.['name'];
  if (typeof name !== 'string' || name.length === 0) {
    throw new ValidationError('the label name is required', {
      details: { fields: { name: 'is required' } },
    });
  }
  const input: { name: string; color?: string; description?: string } = { name };
  const color = body?.['color'];
  if (color !== undefined) input.color = hexColorOf(color, 'color');
  const description = body?.['description'];
  if (typeof description === 'string' && description.length > 0) input.description = description;
  return input;
}

/**
 * The canonical `UpdateLabelInput` of the shim's request body — the GitHub body of
 * `PATCH /repos/{owner}/{repo}/labels/{name}`, which names the rename `new_name`.
 *
 * At least one of `new_name`, `color` and `description` must be present: an empty PATCH is a
 * request the facade cannot honour, not a no-op.
 */
export function labelUpdateInputOf(body: Record<string, unknown> | undefined): UpdateLabelInput {
  const input: { name?: string; color?: string; description?: string | null } = {};
  const name = body?.['new_name'];
  if (name !== undefined) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new ValidationError('the new label name must be a non-empty string', {
        details: { fields: { new_name: 'must be a non-empty string' } },
      });
    }
    // A label name is not a color: a leading `#` is part of the name and stays.
    input.name = name;
  }
  const color = body?.['color'];
  if (color !== undefined) input.color = hexColorOf(color, 'color');
  const description = body?.['description'];
  if (description !== undefined) {
    if (typeof description !== 'string' && description !== null) {
      throw new ValidationError('the label description must be a string', {
        details: { fields: { description: 'must be a string' } },
      });
    }
    input.description = description;
  }
  if (input.name === undefined && input.color === undefined && input.description === undefined) {
    throw new ValidationError('at least one of new_name, color or description is required', {
      details: {
        fields: { new_name: 'at least one of new_name, color or description is required' },
      },
    });
  }
  return input;
}

/** The GitHub README DTO derived from the canonical shape (chapter 11 C9). */
export function readmeDtoOf(readme: RepoReadme): CompatReadmeDto {
  return {
    content: readme.content,
    encoding: readme.encoding,
    html_url: readme.htmlUrl,
    name: readme.name,
    path: readme.path,
    sha: readme.sha,
  };
}

/** The GitHub `type` of a canonical owner kind — the owner object's discriminator. */
function ownerTypeOf(kind: Repo['owner']['kind']): string {
  switch (kind) {
    case 'user':
      return 'User';
    case 'organization':
    case 'group':
      return 'Organization';
    case 'bot':
      return 'Bot';
    case 'service':
      return 'User';
  }
}

/** The GitHub repository DTO derived from the canonical model at request time (chapter 11 C9). */
export function repoDtoOf(repo: Repo, match: CompatRepoPath): CompatRepoDto {
  return {
    id: numericId(repo.id),
    node_id: encodeNodeId({
      kind: 'repository',
      host: repo.host,
      owner: match.owner,
      repo: match.repo,
      ...(repo.id !== null && repo.id !== undefined ? { id: repo.id } : {}),
    }),
    name: repo.name,
    full_name: repo.fullName,
    owner: {
      login: repo.owner.login,
      id: numericId(repo.owner.id),
      type: ownerTypeOf(repo.owner.kind),
    },
    // GitHub's `private` is false for an `internal` repository — that flag lives in
    // `visibility` only.
    private: repo.visibility === 'private',
    html_url: repo.url,
    description: repo.description,
    fork: repo.isFork,
    archived: repo.isArchived,
    visibility: repo.visibility,
    default_branch: repo.defaultBranch,
    // The facade reports every repository as writable, exactly as its GraphQL `viewerPermission`
    // says `WRITE` (chapter 11 §4, documented deviation): the bridge cannot ask the host for the
    // caller's permission without a second request, and gh only uses these flags to decide
    // whether to offer an edit.
    permissions: { admin: false, maintain: false, push: true, triage: false, pull: true },
  };
}

/** The label-create operation of the shim — `labels.create`, exactly as `/v1` calls it. */
export async function createLabel(
  provider: Provider,
  match: CompatRepoPath,
  input: { name: string; color?: string; description?: string },
  host: string,
  hostHeader: string | undefined,
): Promise<CompatLabelDto> {
  const label = await provider.labels.create(`${match.owner}/${match.repo}`, input);
  return labelDtoOf(label, host, match, hostHeader);
}

/** The label-update operation of the shim — `labels.update`, exactly as `/v1` calls it. */
export async function updateLabel(
  provider: Provider,
  match: CompatRepoPath & { readonly label: string },
  input: UpdateLabelInput,
  host: string,
  hostHeader: string | undefined,
): Promise<CompatLabelDto> {
  const label = await provider.labels.update(`${match.owner}/${match.repo}`, match.label, input);
  return labelDtoOf(label, host, match, hostHeader);
}

/** The README read of the shim — `repos.readme`, exactly as `/v1` calls it. */
export async function readReadme(
  provider: Provider,
  match: CompatRepoPath & { readonly ref?: string },
): Promise<CompatReadmeDto> {
  return readmeDtoOf(
    await provider.repos.readme(
      `${match.owner}/${match.repo}`,
      match.ref === undefined ? {} : { ref: match.ref },
    ),
  );
}

/** The repository read of the shim — `repos.get`, exactly as `/v1` calls it. */
export async function readRepo(provider: Provider, match: CompatRepoPath): Promise<CompatRepoDto> {
  return repoDtoOf(await provider.repos.get(`${match.owner}/${match.repo}`), match);
}
