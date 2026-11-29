/**
 * Public entry point of `@git-remote-bridge/core`.
 *
 * Slices are merged in dependency order: model (S1), errors (S2), config (S3),
 * transport (S4), provider (S5), adapters (S6/S7).
 */
export type {
  Actor,
  Comment,
  Cursor,
  HostId,
  Issue,
  IssueState,
  IsoDateTime,
  Label,
  MilestoneRef,
  Page,
  PullRequest,
  PullRequestState,
  RawEnvelope,
  RawPayload,
  Repo,
  RepoRef,
  StateReason,
  Visibility,
} from './model/index.js';

export * from './errors/index.js';

export {
  CONFIG_VERSION,
  HOST_DEFAULTS,
  HOST_IDS,
  MAX_CONFIG_BYTES,
  REMOTE_NAME_PATTERN,
  TOKEN_KINDS,
  loadConfig,
  resolveRemote,
  resolveRepoRef,
  validateConfig,
  type BridgeConfig,
  type Credential,
  type LoadConfigOptions,
  type RemoteEntry,
  type RemoteSelector,
  type ResolvedRemote,
  type ResolvedRepoRef,
  type TokenKind,
} from './config/index.js';
