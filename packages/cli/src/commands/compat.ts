/**
 * The `compat` commands — spec chapter 11 §3 and C5.
 *
 * `grb compat setup` provisions the local CA and the per-Remote TLS certificates under the
 * config directory, prints the hosts-file entries and the per-OS trust command, and verifies
 * the chain by connecting to itself over TLS on the loopback. It never edits the hosts file
 * and never prints or executes anything that touches key material.
 */

import {
  compatDirOf,
  hostKeyFile,
  hostsEntryOf,
  hostsFilePath,
  isDnsLabel,
  provisionCompatCerts,
  trustCommand,
  verifyCompatChain,
} from '@git-remote-bridge/server';

import { ValidationError } from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import type { CommandDef } from './types.js';

/** Run one `compat setup` pass and render it. */
async function runSetup(ctx: CliContext): Promise<void> {
  const config = ctx.config();
  const remoteNames = Object.keys(config.remotes);
  for (const name of remoteNames) {
    if (!isDnsLabel(name)) {
      throw new ValidationError(
        `remote "${name}" is not a valid DNS label — the fake host <remote>.grb.test must be ` +
          'a legal host name; rename the remote in the config (chapter 11 §3)',
        { details: { fields: { remote: name } } },
      );
    }
  }

  const dir = compatDirOf(ctx.configPath());
  const provisioned = await provisionCompatCerts({ dir, remoteNames });
  const hostsFile = hostsFilePath();
  const trust = trustCommand(provisioned.caCertPath);

  const verifyLines: string[] = [];
  const verifyResults: Array<{ host: string; ok: boolean; message: string }> = [];
  for (const host of provisioned.hosts) {
    const verification = await verifyCompatChain({
      certPath: host.certPath,
      keyPath: hostKeyFile(dir, host.remote),
      host: host.host,
    });
    verifyResults.push({ host: host.host, ok: verification.ok, message: verification.message });
    verifyLines.push(verification.ok ? `PASS  ${host.host}` : `FAIL  ${verification.message}`);
  }

  if (ctx.json) {
    ctx.printJson({
      caCertPath: provisioned.caCertPath,
      caReused: provisioned.caReused,
      hosts: provisioned.hosts.map((host) => ({
        remote: host.remote,
        host: host.host,
        certPath: host.certPath,
        reused: host.reused,
      })),
      hostsFile,
      hostsEntries: remoteNames.map(hostsEntryOf),
      trustCommand: trust,
      verify: verifyResults,
    });
    return;
  }

  ctx.out(`compat directory: ${provisioned.dir}`);
  ctx.out(
    `CA: ${provisioned.caCertPath} (${provisioned.caReused ? 'reused' : 'created'}; key never printed)`,
  );
  for (const host of provisioned.hosts) {
    ctx.out(`${host.host}: ${host.certPath} (${host.reused ? 'reused' : 'created'})`);
  }
  ctx.out('');
  ctx.out(`Add these lines to ${hostsFile} (the hosts file is never edited automatically):`);
  for (const name of remoteNames) {
    ctx.out(`  ${hostsEntryOf(name)}`);
  }
  ctx.out('');
  ctx.out('Trust the CA with the command for your platform:');
  ctx.out(`  ${trust}`);
  if (verifyLines.length > 0) {
    ctx.out('');
    for (const line of verifyLines) ctx.out(line);
  }
}

/**
 * The commands of the `compat` group.
 */
export const COMPAT_COMMANDS: readonly CommandDef[] = [
  {
    group: 'compat',
    name: 'setup',
    summary: 'provision the local CA and TLS certificates for the gh compatibility facade',
    run: (ctx: CliContext) => runSetup(ctx),
  },
];
