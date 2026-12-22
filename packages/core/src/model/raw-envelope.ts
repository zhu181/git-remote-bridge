/**
 * Shared canonical primitives and the `raw` escape hatch.
 *
 * The hosting-service id, the timestamp alias and the raw-payload type live here because
 * this module is the leaf of the model dependency graph: every other model module imports
 * them from here, and this module imports nothing from its siblings.
 */

/** The hosting services supported in v1. */
export type HostId =
  | 'github'
  | 'gitlab'
  | 'gitea'
  | 'forgejo'
  | 'bitbucket'
  | 'gitee'
  | 'gitcode'
  | 'cnb';

/** The host API surfaces a raw payload can come from. */
export type RawSource =
  | 'github.rest'
  | 'github.graphql'
  | 'gitlab.rest'
  | 'gitea.rest'
  | 'forgejo.rest'
  | 'bitbucket.rest'
  | 'gitee.rest'
  | 'gitcode.rest'
  | 'cnb.rest';

/** RFC 3339 / ISO 8601 timestamp in UTC, e.g. "2026-04-01T12:34:56.000Z". */
export type IsoDateTime = string;

/** Any JSON object, used as the default payload type of the `raw` escape hatch. */
export type RawPayload = { [key: string]: unknown };

/**
 * Host-native payload carried alongside a canonical resource.
 *
 * - `payload` is the JSON object the host returned, byte-for-byte as parsed (no field
 *   renaming, no dropping). It is `RawPayload` by default; an adapter may narrow it to a
 *   host-specific interface, e.g. `RawEnvelope<GitHubIssuePayload>`.
 * - `source` records which host API surface produced it.
 * - `fetchedAt` is when the bridge received the payload (not a host field).
 *
 * Contract: `raw` is opaque to every consumer except code that knowingly targets one host.
 * Nothing in `packages/core` may branch on `raw` to decide canonical behaviour.
 */
export interface RawEnvelope<T = RawPayload> {
  host: HostId;
  source: RawSource;
  payload: T;
  fetchedAt: IsoDateTime;
}
