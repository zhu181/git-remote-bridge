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

export * from './transport/index.js';

export type {
  AdapterFactory,
  CommentProvider,
  IssueProvider,
  LabelProvider,
  Provider,
  PullRequestProvider,
  RepoProvider,
} from './provider/provider.js';
export { OPERATION_IDS } from './provider/provider.js';

export type {
  CapabilityCheck,
  CapabilityDescriptor,
  CapabilityId,
  CapabilitySupport,
  MissingCapabilityBehavior,
  ProviderCapabilities,
  RepositoryCapabilities,
  RepositoryFeatureId,
} from './provider/capabilities.js';
export {
  CAPABILITY_IDS,
  capabilitiesFor,
  GITHUB_CAPABILITIES,
  GITLAB_CAPABILITIES,
} from './provider/capabilities.js';

export type {
  ActorSelector,
  CreateCommentInput,
  CreateIssueInput,
  CreateLabelInput,
  CreatePullRequestInput,
  CreateRepoInput,
  IssueListOptions,
  ItemRef,
  LabelSelector,
  ListOrder,
  MergePullRequestInput,
  MilestoneSelector,
  ProviderOptions,
  PullRequestListOptions,
  RepoListOptions,
  UpdateCommentInput,
  UpdateIssueInput,
  UpdateLabelInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from './provider/types.js';

export {
  ADAPTERS,
  placeholderFactory,
  profileFor,
  providerFor,
  registerAdapter,
  transportFor,
} from './provider/registry.js';

export type { Bridge } from './provider/bridge.js';

/**
 * The GitHub adapter (slice S6). Loading this module registers the factory with the adapter
 * registry, so `providerFor` builds real GitHub providers; the GitLab entry stays the S5
 * placeholder until slice S7 registers its own.
 */
export {
  decodeCursor,
  encodeCursor,
  GitHubAdapter,
  githubAdapterFactory,
} from './adapters/github/index.js';
export * from './mapping/github/index.js';

// `RateLimitState` and `TransportErrorKind` are declared in the error taxonomy and re-exported by
// the transport; the explicit export wins over the two star exports.
export type { RateLimitState, TransportErrorKind } from './errors/index.js';
