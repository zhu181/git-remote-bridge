/**
 * The REST shim of the compatibility facade — spec chapter 11 §4 (as scoped by slice S14).
 *
 * The one in-scope path is `POST /repos/{owner}/{repo}/labels` (`gh label create`), reached
 * with or without the GitHub Enterprise REST prefix `/api/v3`. Unknown paths answer the
 * host-native 404 of chapter 11 §6 — never a partial implementation.
 */

import type { Label, Provider } from '@git-remote-bridge/core';
import { ValidationError } from '@git-remote-bridge/core';

import { encodeNodeId } from './node-ids.js';

/** The GitHub Enterprise REST prefix gh puts in front of REST paths. */
const API_V3_PREFIX = '/api/v3';

/** The label-create path match — `POST /repos/{owner}/{repo}/labels` (optionally `/api/v3`). */
export interface CompatLabelCreateMatch {
  readonly owner: string;
  readonly repo: string;
}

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

/** Map a path onto the label-create route, tolerating the `/api/v3` prefix. */
export function matchLabelCreate(
  method: string,
  pathname: string,
): CompatLabelCreateMatch | undefined {
  if (method !== 'POST') return undefined;
  const rest = pathname.startsWith(API_V3_PREFIX) ? pathname.slice(API_V3_PREFIX.length) : pathname;
  const match = /^\/repos\/([^/]+)\/([^/]+)\/labels$/.exec(rest);
  if (match === null) return undefined;
  // A %-escaped path that is not valid UTF-8 (e.g. `%ZZ`) is a no-match, not a crash — an
  // unparseable segment answers the host-native 404 like any unknown path.
  try {
    return {
      owner: decodeURIComponent(match[1] as string),
      repo: decodeURIComponent(match[2] as string),
    };
  } catch {
    return undefined;
  }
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
  match: CompatLabelCreateMatch,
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
  if (typeof color === 'string' && color.length > 0) {
    // The canonical color is a hex value without the leading `#` (chapter 08 §7.6).
    input.color = color.startsWith('#') ? color.slice(1) : color;
  }
  const description = body?.['description'];
  if (typeof description === 'string' && description.length > 0) input.description = description;
  return input;
}

/** The label-create operation of the shim — `labels.create`, exactly as `/v1` calls it. */
export async function createLabel(
  provider: Provider,
  match: CompatLabelCreateMatch,
  input: { name: string; color?: string; description?: string },
  host: string,
  hostHeader: string | undefined,
): Promise<CompatLabelDto> {
  const label = await provider.labels.create(`${match.owner}/${match.repo}`, input);
  return labelDtoOf(label, host, match, hostHeader);
}
