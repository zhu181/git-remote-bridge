/**
 * The `config` commands — spec chapter 07 §3.3.
 */

import { existsSync } from 'node:fs';

import type { CliContext } from '../context.js';
import type { CommandDef } from './types.js';

/**
 * The commands of the `config` group.
 */
export const CONFIG_COMMANDS: readonly CommandDef[] = [
  {
    group: 'config',
    name: 'path',
    summary: 'print the path of the config file',
    run: (ctx: CliContext) => {
      const configPath = ctx.configPath();
      const exists = existsSync(configPath);
      if (ctx.json) {
        ctx.printJson({ configPath, exists });
        return;
      }
      ctx.out(configPath);
    },
  },
];
