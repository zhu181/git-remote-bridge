/**
 * The destructive-operation gate — spec chapter 08 §6.3.
 *
 * Extracted from the server entry point so that the compatibility facade (chapter 11) applies
 * exactly the same policy as `/v1`: the `X-GitRemote-Allow-Destructive` header. There is no
 * `gh`-flag equivalent (chapter 11 C7), so the facade requires the same header on its
 * destructive mutations.
 */

import { CapabilityUnsupportedError, type ResolvedRemote } from '@git-remote-bridge/core';

import type { IncomingHttpHeaders } from 'node:http';

/** True when the request allows the destructive operations — chapter 08 §6.3. */
export function allowsDestructive(headers: IncomingHttpHeaders): boolean {
  const value = headers['x-gitremote-allow-destructive'];
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

/** The gate of the destructive operations — chapter 08 §6.3. */
export function destructiveGateError(
  operation: string,
  remote: ResolvedRemote,
): CapabilityUnsupportedError {
  return new CapabilityUnsupportedError(
    `${operation} is destructive; send X-GitRemote-Allow-Destructive: true to enable it`,
    {
      host: remote.host,
      capability: operation,
      reason: 'disabled',
      scope: 'host',
      remote: remote.name,
      operation,
      note: 'destructive operations need the X-GitRemote-Allow-Destructive header',
    },
  );
}
