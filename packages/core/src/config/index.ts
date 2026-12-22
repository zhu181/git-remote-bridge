/**
 * Public entry point of the config slice — spec chapter 03 §2–§8.
 *
 * The CLI, the HTTP server and the SDK all resolve remotes through these helpers.
 */

export {
  candidateConfigPaths,
  discoverConfigPath,
  loadConfig,
  type ConfigEnv,
  type LoadConfigOptions,
} from './load.js';

export { writeConfigFile } from './write.js';

export { resolveRemote, resolveRepoRef } from './resolve.js';

export {
  CONFIG_VERSION,
  HOST_DEFAULTS,
  HOST_IDS,
  MAX_CONFIG_BYTES,
  REMOTE_NAME_PATTERN,
  TOKEN_KINDS,
  isAllowedApiBaseUrl,
  normalizeApiBaseUrl,
  validateConfig,
  type BridgeConfig,
  type Credential,
  type HostDefaults,
  type RemoteEntry,
  type RemoteSelector,
  type ResolvedRemote,
  type ResolvedRepoRef,
  type TokenKind,
} from './schema.js';
