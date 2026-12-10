/**
 * The TLS bind of the compatibility facade — spec chapter 11 §3 and C5.
 *
 * When compat certificates exist (provisioned by `grb compat setup` under the config
 * directory, or given via `GRB_COMPAT_CERT`/`GRB_COMPAT_KEY`), the server additionally binds
 * `127.0.0.1:443` (`GRB_COMPAT_PORT` overrides) with node:https and serves the same compat
 * dispatch. Without certificates no TLS bind starts. Every host certificate covers
 * `*.grb.test` and `127.0.0.1`, so any one of them serves the whole fake host; the SNI
 * callback still picks the exact host's certificate when it exists.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
import { join } from 'node:path';

import { discoverConfigPath } from '@git-remote-bridge/core';

import { allowsDestructive } from '../destructive-policy.js';
import { handleCompatRequest, type CompatServerState } from './index.js';
import { compatDirOf, DEFAULT_COMPAT_PORT, GRB_TEST_SUFFIX } from './provision.js';

/** One loadable TLS certificate of the fake host. */
export interface CompatCertEntry {
  /** The host name the certificate was generated for — empty for an explicit override. */
  readonly host: string;
  /** The PEM-encoded certificate chain. */
  readonly cert: string;
  /** The PEM-encoded private key — loaded from disk, never logged. */
  readonly key: string;
}

/**
 * Load the compat certificates — chapter 11 §3.
 *
 * `GRB_COMPAT_CERT`/`GRB_COMPAT_KEY` (file paths) win when both are set; otherwise the
 * `*.grb.test.pem` certificates of the compat directory are used. Returns an empty list when
 * nothing is provisioned — no TLS bind then.
 */
export function loadCompatCerts(
  env: Record<string, string | undefined>,
  configPath?: string,
): CompatCertEntry[] {
  const certPath = env['GRB_COMPAT_CERT'];
  const keyPath = env['GRB_COMPAT_KEY'];
  if (certPath !== undefined || keyPath !== undefined) {
    if (certPath === undefined || keyPath === undefined || certPath.length === 0) {
      throw new Error('GRB_COMPAT_CERT and GRB_COMPAT_KEY must be set together');
    }
    return [{ host: '', cert: readFileSync(certPath, 'utf8'), key: readFileSync(keyPath, 'utf8') }];
  }
  const dir = compatDirOf(configPath ?? discoverConfigPath(env));
  if (!existsSync(dir)) return [];
  const entries: CompatCertEntry[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(`${GRB_TEST_SUFFIX}.pem`)) continue;
    const keyFile = join(dir, name.replace(/\.pem$/, '-key.pem'));
    if (!existsSync(keyFile)) continue;
    const host = name.slice(0, -'.pem'.length);
    entries.push({
      host,
      cert: readFileSync(join(dir, name), 'utf8'),
      key: readFileSync(keyFile, 'utf8'),
    });
  }
  return entries;
}

/** The https server serving the compat dispatch — chapter 11 §3. */
export function createCompatTlsServer(
  state: CompatServerState,
  certs: readonly CompatCertEntry[],
): https.Server {
  const byHost = new Map(certs.map((entry) => [entry.host, entry]));
  const fallback = certs[0] as CompatCertEntry;
  const server = https.createServer(
    {
      SNICallback: (servername, callback) => {
        const entry = byHost.get(servername.toLowerCase()) ?? fallback;
        callback(null, tls.createSecureContext({ cert: entry.cert, key: entry.key }));
      },
    },
    (req, res) => {
      const requestId = randomUUID();
      void handleCompatRequest(req, res, {
        state,
        requestId,
        allowDestructive: allowsDestructive(req.headers),
      });
    },
  );
  return server;
}

/** The compat port of a server run — `GRB_COMPAT_PORT` overrides the default 443. */
export function compatPortOf(env: Record<string, string | undefined>, explicit?: number): number {
  if (explicit !== undefined) return explicit;
  const raw = env['GRB_COMPAT_PORT'];
  if (raw !== undefined && raw.length > 0) {
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return DEFAULT_COMPAT_PORT;
}
