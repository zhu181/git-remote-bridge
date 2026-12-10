/**
 * Host-header remote selection of the compatibility facade — spec chapter 11 §3 and C4.
 *
 * The bridge is reached as a fake GitHub Enterprise host under the reserved `.grb.test`
 * suffix, one hostname per configured Remote: `Host: <remote>.grb.test` selects that Remote.
 * Unknown host names and bare `grb.test` fall back to the config's `defaultRemote`. The
 * `X-GitRemote-Remote` header, when present, still wins — consistent with `/v1`.
 */

import { RemoteNotFoundError } from '@git-remote-bridge/core';

import type { ServerSettings } from '../routes/types.js';

/** The reserved hostname suffix of the fake host — chapter 11 §3. */
export const GRB_TEST_SUFFIX = '.grb.test';

/** The host header of the request without its port part (`<remote>.grb.test:443`). */
export function hostWithoutPort(hostHeader: string): string {
  if (hostHeader.startsWith('[')) {
    // IPv6 literal — `[::1]:8443`; no `.grb.test` host is an IPv6 literal, but strip anyway.
    const end = hostHeader.indexOf(']');
    return end === -1 ? hostHeader : hostHeader.slice(1, end);
  }
  const colon = hostHeader.lastIndexOf(':');
  if (colon === -1) return hostHeader;
  const after = hostHeader.slice(colon + 1);
  if (/^\d+$/.test(after)) return hostHeader.slice(0, colon);
  return hostHeader;
}

/**
 * The remote name the compat request addresses — chapter 11 §3.
 *
 * `fallback` is the `/v1` selection tail (default remote, then the single configured remote,
 * then ambiguity) so that the two surfaces cannot drift apart.
 */
export function selectCompatRemoteName(
  settings: ServerSettings,
  headerRemote: string | undefined,
  hostHeader: string | undefined,
  fallback: () => string,
): string {
  if (headerRemote !== undefined && headerRemote.length > 0) {
    if (!settings.remoteNames.includes(headerRemote)) {
      throw new RemoteNotFoundError(`remote not found: ${headerRemote}`, {
        details: { requested: headerRemote, configured: [...settings.remoteNames] },
      });
    }
    return headerRemote;
  }
  if (hostHeader !== undefined) {
    const host = hostWithoutPort(hostHeader).toLowerCase();
    if (host.endsWith(GRB_TEST_SUFFIX)) {
      const prefix = host.slice(0, host.length - GRB_TEST_SUFFIX.length);
      if (settings.remoteNames.includes(prefix)) return prefix;
      // Unknown host or bare `grb.test` — the fallback applies (chapter 11 §3).
    }
  }
  return fallback();
}
