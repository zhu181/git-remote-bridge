/** Barrel for the GitHub mapping functions — one module per resource, chapter 02 §5. */

export {
  githubLabelUid,
  mapLabel,
  type GithubLabelDto,
  type GithubRepoContext,
} from './map-label.js';
export {
  mapActor,
  mapActorKind,
  mapMilestone,
  mapRepository,
  type GithubActorDto,
  type GithubMilestoneDto,
  type GithubRepositoryDto,
  type GithubRepositoryMapOptions,
} from './map-repository.js';
export {
  mapAssignees,
  mapPullRequest,
  mapPullRequestLabels,
  mapPullRequestState,
  mapRepoMini,
  type GithubPullRequestDto,
  type GithubRepoMiniDto,
} from './map-pull-request.js';
export {
  isPullRequestPayload,
  mapIssue,
  mapIssueAssignees,
  mapIssueLabels,
  mapIssueState,
  mapStateReason,
  ownerNameFromApiUrl,
  repoUrlFromItemHtmlUrl,
  type GithubIssueDto,
} from './map-issue.js';
export {
  mapComment,
  parentNumberFromIssueUrl,
  type GithubCommentContext,
  type GithubCommentDto,
} from './map-comment.js';
export { mapReadme, type GithubReadmeDto } from './map-readme.js';
