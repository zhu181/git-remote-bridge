/**
 * Public entry point of `@git-remote-bridge/core`.
 *
 * Slices are merged in dependency order: model (S1), errors (S2), config (S3),
 * transport (S4), provider (S5), adapters (S6/S7).
 */
import {
  BITBUCKET_RAW_SOURCE,
  BitbucketAdapter,
  bitbucketAdapterFactory,
} from './adapters/bitbucket/index.js';
import { CnbAdapter, cnbAdapterFactory } from './adapters/cnb/index.js';
import {
  GITCODE_RAW_SOURCE,
  GitCodeAdapter,
  gitcodeAdapterFactory,
} from './adapters/gitcode/index.js';
import {
  FORGEJO_RAW_SOURCE,
  GITEA_RAW_SOURCE,
  GiteaAdapter,
  forgejoAdapterFactory,
  giteaAdapterFactory,
} from './adapters/gitea/index.js';
import { GITEE_RAW_SOURCE, GiteeAdapter, giteeAdapterFactory } from './adapters/gitee/index.js';
import { registerAdapter } from './provider/registry.js';

registerAdapter('gitea', giteaAdapterFactory);
registerAdapter('forgejo', forgejoAdapterFactory);
registerAdapter('bitbucket', bitbucketAdapterFactory);
registerAdapter('gitee', giteeAdapterFactory);
registerAdapter('gitcode', gitcodeAdapterFactory);
registerAdapter('cnb', cnbAdapterFactory);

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
  RawSource,
  Repo,
  RepoReadme,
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
  isAllowedApiBaseUrl,
  normalizeApiBaseUrl,
  candidateConfigPaths,
  discoverConfigPath,
  loadConfig,
  resolveRemote,
  resolveRepoRef,
  validateConfig,
  writeConfigFile,
  type BridgeConfig,
  type ConfigEnv,
  type Credential,
  type HostDefaults,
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
  BITBUCKET_CAPABILITIES,
  CNB_CAPABILITIES,
  FORGEJO_CAPABILITIES,
  GITEA_CAPABILITIES,
  GITCODE_CAPABILITIES,
  GITEE_CAPABILITIES,
  capabilitiesFor,
  GITHUB_CAPABILITIES,
  GITLAB_CAPABILITIES,
} from './provider/capabilities.js';

export {
  createRepositoryCapabilitiesCache,
  REPOSITORY_FEATURE_SPECS,
  resolveRepositoryCapabilities,
  type HostRepositoryFeatureSpec,
  type RepositoryCapabilitiesCache,
  type RepositoryFeatureRule,
} from './provider/repository-features.js';

export {
  hostRequiresNumericIssueNumber,
  normalizeIssueNumber,
  numericIssueNumber,
  NUMERIC_ISSUE_NUMBER_HOSTS,
  type IssueNumber,
} from './provider/selectors.js';

export {
  buildNextPage,
  buildNumericPage,
  clampPageLimit,
  CURSOR_PREFIX,
  decodeNextCursor,
  decodeOffsetCursor,
  decodePageCursor,
  decodePaginationCursor,
  DEFAULT_PAGE_LIMIT,
  detectNextPage,
  encodeNextCursor,
  encodeOffsetCursor,
  encodePageCursor,
  HOST_PAGINATION_SPECS,
  linkHasNext,
  localOffsetPaginationSpec,
  MAX_PAGE_LIMIT,
  numericPaginationSpec,
  opaqueNextPaginationSpec,
  resolveNextPageRequest,
  resolveNumericPageRequest,
  resolveOffsetPageRequest,
  sliceLocalPage,
  totalCountFromHeaders,
  validateNextUri,
  type DecodedPaginationCursor,
  type LocalSlice,
  type NextCursorData,
  type NextPageDetection,
  type NextPageRequest,
  type NumericPageRequest,
  type NumericPaginationSpecOptions,
  type OffsetCursorData,
  type OffsetPageRequest,
  type PageCursorData,
  type PageDetectionInput,
  type PaginationMode,
  type PaginationSpec,
  type PaginationStrategy,
} from './provider/pagination.js';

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
  ReadmeOptions,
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
 * The GitHub adapter (slice S6) and the GitLab adapter (slice S7). Loading these modules
 * registers the factories with the adapter registry, so `providerFor` builds real providers
 * instead of the placeholder that refuses to run.
 */
export {
  decodeCursor,
  encodeCursor,
  GitHubAdapter,
  githubAdapterFactory,
} from './adapters/github/index.js';
export * from './mapping/github/index.js';

export { GitLabAdapter, gitlabAdapterFactory } from './adapters/gitlab/index.js';

export {
  BITBUCKET_RAW_SOURCE,
  BitbucketAdapter,
  bitbucketAdapterFactory,
  CnbAdapter,
  cnbAdapterFactory,
  FORGEJO_RAW_SOURCE,
  GITCODE_RAW_SOURCE,
  GITEA_RAW_SOURCE,
  GITEE_RAW_SOURCE,
  GitCodeAdapter,
  GiteaAdapter,
  GiteeAdapter,
  forgejoAdapterFactory,
  gitcodeAdapterFactory,
  giteaAdapterFactory,
  giteeAdapterFactory,
};
export type { CnbRequest } from './adapters/cnb/index.js';

// `RateLimitState` and `TransportErrorKind` are declared in the error taxonomy and re-exported by
// the transport; the explicit export wins over the two star exports.
export type { RateLimitState, TransportErrorKind } from './errors/index.js';
