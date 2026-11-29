/**
 * The public surface of `@git-remote-bridge/sdk` — spec chapter 03 §8.3 and chapter 04 §4.
 *
 * The SDK is a facade: it creates a bridge (one resolved remote bound to one provider) and
 * re-exports the canonical types and the error classes of `core`. It holds no domain logic of
 * its own — every rule about remotes, credentials and hosts lives in `packages/core/src/`.
 */

export { createBridge, type BridgeOptions } from './client.js';

export type { Bridge } from '@git-remote-bridge/core';

/* -------------------------------------------------------------------------- */
/* the resolution helpers the SDK shares with the CLI (spec chapter 03 §8.3)  */
/* -------------------------------------------------------------------------- */

export { loadConfig, resolveRemote, resolveRepoRef } from '@git-remote-bridge/core';

/* -------------------------------------------------------------------------- */
/* the canonical model (spec chapter 02)                                       */
/* -------------------------------------------------------------------------- */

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
} from '@git-remote-bridge/core';

/* -------------------------------------------------------------------------- */
/* remote addressing (spec chapter 03)                                        */
/* -------------------------------------------------------------------------- */

export type {
  BridgeConfig,
  Credential,
  RemoteEntry,
  RemoteSelector,
  ResolvedRemote,
  ResolvedRepoRef,
  TokenKind,
} from '@git-remote-bridge/core';

/* -------------------------------------------------------------------------- */
/* the provider surface (spec chapter 04)                                     */
/* -------------------------------------------------------------------------- */

export type {
  ActorSelector,
  AdapterFactory,
  CapabilityCheck,
  CapabilityDescriptor,
  CapabilityId,
  CapabilitySupport,
  CommentProvider,
  CreateCommentInput,
  CreateIssueInput,
  CreateLabelInput,
  CreatePullRequestInput,
  CreateRepoInput,
  IssueListOptions,
  IssueProvider,
  ItemRef,
  LabelProvider,
  LabelSelector,
  ListOrder,
  MergePullRequestInput,
  MilestoneSelector,
  MissingCapabilityBehavior,
  Provider,
  ProviderCapabilities,
  ProviderOptions,
  PullRequestListOptions,
  PullRequestProvider,
  RepoListOptions,
  RepoProvider,
  RepositoryCapabilities,
  RepositoryFeatureId,
  UpdateCommentInput,
  UpdateIssueInput,
  UpdateLabelInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from '@git-remote-bridge/core';

/* -------------------------------------------------------------------------- */
/* the error taxonomy (spec chapter 09)                                       */
/* -------------------------------------------------------------------------- */

export {
  AmbiguousRemoteError,
  AuthError,
  BridgeError,
  CapabilityUnsupportedError,
  ConfigInvalidError,
  ConfigNotFoundError,
  ConflictError,
  CredentialHostMismatchError,
  CredentialNotFoundError,
  HostUnavailableError,
  InternalError,
  isBridgeError,
  NetworkError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  RemoteNotFoundError,
  RepoHostMismatchError,
  RepoRefInvalidError,
  TimeoutError,
  toErrorPayload,
  UpstreamError,
  ValidationError,
} from '@git-remote-bridge/core';

export type { ErrorCode, ErrorContext, ErrorEnvelope, ErrorPayload } from '@git-remote-bridge/core';
