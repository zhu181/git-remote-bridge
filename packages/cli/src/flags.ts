/**
 * The global flags — spec chapter 07 §2.
 *
 * Global flags are global: they are accepted before and after the group and the command.
 */

import type { FlagDef } from './args.js';

/**
 * Every global flag of chapter 07 §2.
 */
export const GLOBAL_FLAGS: readonly FlagDef[] = [
  {
    name: 'remote',
    kind: 'string',
    short: 'r',
    valueName: 'name',
    description: 'the remote to use (env GRB_REMOTE)',
  },
  {
    name: 'host',
    kind: 'string',
    valueName: 'host',
    description: 'the host to use: github or gitlab (env GRB_HOST)',
  },
  {
    name: 'account',
    kind: 'string',
    valueName: 'account',
    description: 'the account the remote belongs to (env GRB_ACCOUNT)',
  },
  {
    name: 'config',
    kind: 'string',
    valueName: 'path',
    description: 'the config file to use (env GRB_CONFIG)',
  },
  {
    name: 'token',
    kind: 'string',
    valueName: 'token',
    description: 'the credential to use (env GRB_TOKEN)',
  },
  {
    name: 'token-env',
    kind: 'string',
    valueName: 'name',
    description: 'the environment variable that holds the credential',
  },
  {
    name: 'token-kind',
    kind: 'string',
    valueName: 'kind',
    description: 'the kind of credential: pat, fine-grained, oauth, job, installation',
  },
  {
    name: 'api-base-url',
    kind: 'string',
    valueName: 'url',
    description: 'the API base URL (env GRB_API_BASE_URL)',
  },
  {
    name: 'api-version',
    kind: 'string',
    valueName: 'version',
    description: 'the API version (env GRB_API_VERSION)',
  },
  {
    name: 'output',
    kind: 'string',
    valueName: 'format',
    description: 'the output format: table or json',
  },
  {
    name: 'json',
    kind: 'boolean',
    description: 'print canonical JSON (the same as --output json)',
  },
  {
    name: 'raw',
    kind: 'boolean',
    description: 'include the raw host payload in the output',
  },
  {
    name: 'limit',
    kind: 'number',
    valueName: 'n',
    description: 'how many items to fetch (env GRB_LIMIT, default 30)',
  },
  {
    name: 'cursor',
    kind: 'string',
    valueName: 'token',
    description: 'the page to continue from (env GRB_CURSOR)',
  },
  {
    name: 'all',
    kind: 'boolean',
    description: 'fetch every page',
  },
  {
    name: 'timeout',
    kind: 'number',
    valueName: 'ms',
    description: 'the per-request timeout in milliseconds (env GRB_TIMEOUT_MS, default 30000)',
  },
  {
    name: 'quiet',
    kind: 'boolean',
    short: 'q',
    description: 'suppress warnings and diagnostics',
  },
  {
    name: 'verbose',
    kind: 'boolean',
    short: 'v',
    repeatable: true,
    description: 'print diagnostics; repeat for more',
  },
  {
    name: 'no-color',
    kind: 'boolean',
    description: 'never colour the output',
  },
  {
    name: 'color',
    kind: 'string',
    valueName: 'mode',
    description: 'when to colour the output: auto, always, never',
  },
  {
    name: 'help',
    kind: 'boolean',
    short: 'h',
    description: 'print the help of the command and exit',
  },
  {
    name: 'version',
    kind: 'boolean',
    short: 'V',
    description: 'print the version and exit',
  },
];

/**
 * The flags that only a list command accepts — chapter 07 §2 R6.
 */
export const PAGINATION_FLAGS: readonly string[] = ['limit', 'cursor', 'all'];

/**
 * The `--number` alias of the second positional argument — chapter 07 §3.2 S2.
 */
export const NUMBER_FLAG: FlagDef = {
  name: 'number',
  kind: 'string',
  valueName: 'n',
  description: 'the number of the resource; an alias of the number argument',
};
