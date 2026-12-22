/** Barrel for the Gitea/Forgejo mapping functions. */

export {
  giteaCommentParentHint,
  mapComment,
  type GiteaCommentContext,
  type GiteaCommentDto,
  type GiteaCommentParentHint,
} from './map-comment.js';
export {
  mapIssue,
  mapIssueState,
  type GiteaIssueDto,
  type GiteaIssueRepositoryDto,
} from './map-issue.js';
export {
  giteaLabelUid,
  mapLabel,
  normalizeGiteaColor,
  resolveGiteaLabels,
  synthesizeGiteaLabel,
  type GiteaLabelDto,
} from './map-label.js';
export {
  hasDraftPrefix,
  mapGiteaRepoMini,
  mapPullRequest,
  mapPullRequestState,
  stripDraftPrefix,
  withDraftPrefix,
  type GiteaBranchDto,
  type GiteaPullRequestContext,
  type GiteaPullRequestDto,
} from './map-pull-request.js';
export {
  GITEA_WEB_BASE_URLS,
  giteaDateOnly,
  giteaRaw,
  giteaRepoRef,
  giteaTimestamp,
  giteaWebUrl,
  mapGiteaActor,
  mapGiteaMilestone,
  mapGiteaOwner,
  mapGiteaVisibility,
  mapRepository,
  type GiteaHost,
  type GiteaMappingOptions,
  type GiteaMilestoneDto,
  type GiteaRepoContext,
  type GiteaRepositoryDto,
  type GiteaRepositoryMapOptions,
  type GiteaUserDto,
} from './map-repository.js';
