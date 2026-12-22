/** Barrel for the Gitee mapping functions. */

export { mapComment, type GiteeCommentContext, type GiteeCommentDto } from './map-comment.js';
export {
  mapIssue,
  mapIssueState,
  type GiteeIssueDto,
  type GiteeIssueRepositoryDto,
} from './map-issue.js';
export {
  giteeLabelUid,
  mapLabel,
  normalizeGiteeColor,
  resolveGiteeLabels,
  synthesizeGiteeLabel,
  type GiteeLabelDto,
} from './map-label.js';
export {
  giteeRepoUrlFromItemUrl,
  mapGiteeRepoMini,
  mapPullRequest,
  mapPullRequestState,
  type GiteePullRequestDto,
  type GiteePullRequestRefDto,
  type GiteeRepoMiniDto,
} from './map-pull-request.js';
export { mapReadme, type GiteeReadmeDto } from './map-readme.js';
export {
  giteeDateOnly,
  giteeRaw,
  giteeRepoRef,
  giteeTimestamp,
  giteeWebUrl,
  mapGiteeActor,
  mapGiteeActorKind,
  mapGiteeMilestone,
  mapGiteeOwner,
  mapGiteeVisibility,
  mapRepository,
  type GiteeLicenseObjectDto,
  type GiteeMappingOptions,
  type GiteeMilestoneDto,
  type GiteeNamespaceDto,
  type GiteeRepoContext,
  type GiteeRepositoryDto,
  type GiteeRepositoryMapOptions,
  type GiteeUserDto,
} from './map-repository.js';
