/**
 * The `capabilities` command — spec chapter 07 §3.3.
 */

import { CAPABILITY_IDS } from '@git-remote-bridge/core';

import type { CliContext } from '../context.js';
import type { CommandDef } from './types.js';

/**
 * The `capabilities` command.
 */
export const CAPABILITIES_COMMANDS: readonly CommandDef[] = [
  {
    group: '',
    name: 'capabilities',
    summary: 'show the capability matrix of the host',
    positionals: [],
    flags: [
      {
        name: 'repo',
        kind: 'string',
        valueName: 'repo-ref',
        description: 'also show the capabilities of one repository',
      },
    ],
    needsProvider: true,
    run: async (ctx: CliContext) => {
      const provider = ctx.provider();
      const capabilities = provider.capabilities();
      const repoRef = ctx.flag('repo');
      const repository =
        repoRef === undefined ? undefined : await provider.repositoryCapabilities(repoRef);

      if (ctx.json) {
        const payload: Record<string, unknown> = { ...capabilities };
        if (repository !== undefined) payload['repository'] = repository;
        ctx.printJson(payload);
        return;
      }

      const rows = CAPABILITY_IDS.map((id) => {
        const descriptor = capabilities.features[id];
        return {
          host: capabilities.host,
          capability: id,
          support: descriptor?.support ?? 'unsupported',
          behaviour: descriptor?.whenUnsupported,
        };
      });
      ctx.printTable(
        [
          { key: 'host', label: 'HOST' },
          { key: 'capability', label: 'CAPABILITY' },
          { key: 'support', label: 'SUPPORT' },
          { key: 'behaviour', label: 'BEHAVIOUR' },
        ],
        rows,
      );
      if (repository !== undefined) {
        const featureRows = Object.entries(repository.features).map(([feature, available]) => ({
          host: repository.host,
          repo: repository.repo,
          feature,
          available,
          reason: repository.unavailable.find((entry) => entry.feature === feature)?.reason,
        }));
        ctx.printTable(
          [
            { key: 'host', label: 'HOST' },
            { key: 'repo', label: 'REPO' },
            { key: 'feature', label: 'FEATURE' },
            { key: 'available', label: 'AVAILABLE' },
            { key: 'reason', label: 'REASON' },
          ],
          featureRows,
        );
      }
    },
  },
];
