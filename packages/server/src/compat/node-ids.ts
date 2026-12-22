/**
 * The synthetic global node ids of the compatibility facade — spec chapter 11 §5.
 *
 * Format: `grb_<base64url(JSON {kind, host, owner, repo, number|id})>`. The ids are opaque to
 * `gh`, decodable by the facade, stable for the lifetime of a server process, and never
 * persisted anywhere.
 */

import { NotFoundError } from '@git-remote-bridge/core';

/** The kinds a node id can carry. */
export type CompatNodeKind =
  | 'repository'
  | 'issue'
  | 'pull_request'
  | 'comment'
  | 'label'
  | 'milestone'
  | 'user';

/** The payload inside a node id. */
export interface CompatNodeIdPayload {
  readonly kind: CompatNodeKind;
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  /** The host-native number — issues may be alphanumeric strings. */
  readonly number?: number | string;
  /** The host-native id — repositories, comments, labels, users. */
  readonly id?: string;
}

/** The prefix of every synthetic global node id — chapter 11 §5. */
const NODE_ID_PREFIX = 'grb_';

/** Encode a node payload into the facade's global id format. */
export function encodeNodeId(payload: CompatNodeIdPayload): string {
  return NODE_ID_PREFIX + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Decode a global id into its payload.
 *
 * A malformed id — wrong prefix, invalid base64url, unknown kind — is a `not_found` failure
 * (chapter 11 §6: unknown ids answer NOT_FOUND in the host-native shape).
 */
export function decodeNodeId(id: string): CompatNodeIdPayload {
  const knownKinds: readonly string[] = [
    'repository',
    'issue',
    'pull_request',
    'comment',
    'label',
    'milestone',
    'user',
  ];
  if (!id.startsWith(NODE_ID_PREFIX)) {
    throw new NotFoundError(`could not resolve to a node with the global id of '${id}'`, {
      details: { uid: id },
    });
  }
  const encoded = id.slice(NODE_ID_PREFIX.length);
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new NotFoundError(`could not resolve to a node with the global id of '${id}'`, {
      details: { uid: id },
    });
  }
  if (typeof payload !== 'object' || payload === null) {
    throw new NotFoundError(`could not resolve to a node with the global id of '${id}'`, {
      details: { uid: id },
    });
  }
  const candidate = payload as Record<string, unknown>;
  const kind = candidate['kind'];
  const host = candidate['host'];
  const owner = candidate['owner'];
  const repo = candidate['repo'];
  const number = candidate['number'];
  const idValue = candidate['id'];
  const validNumber =
    number === undefined ||
    (kind === 'issue'
      ? (typeof number === 'number' && Number.isInteger(number)) ||
        (typeof number === 'string' && number.length > 0)
      : typeof number === 'number' && Number.isInteger(number));
  const valid =
    typeof kind === 'string' &&
    knownKinds.includes(kind) &&
    typeof host === 'string' &&
    host.length > 0 &&
    typeof owner === 'string' &&
    owner.length > 0 &&
    typeof repo === 'string' &&
    repo.length > 0 &&
    validNumber &&
    (idValue === undefined || typeof idValue === 'string');
  if (!valid) {
    throw new NotFoundError(`could not resolve to a node with the global id of '${id}'`, {
      details: { uid: id },
    });
  }
  return {
    kind: kind as CompatNodeKind,
    host,
    owner,
    repo,
    ...(typeof number === 'number' || typeof number === 'string' ? { number } : {}),
    ...(typeof idValue === 'string' ? { id: idValue } : {}),
  };
}
