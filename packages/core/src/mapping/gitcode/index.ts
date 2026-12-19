/** GitCode mapping modules — host-expansion spec chapter 3.2.4 / chapter 6.4. */

export {
  gitcodeDateOnly,
  gitcodeRaw,
  gitcodeRepoRef,
  gitcodeTimestamp,
  gitcodeWebUrl,
  mapGitCodeActor,
  mapGitCodeActorKind,
  mapGitCodeMilestone,
  mapGitCodeOwner,
  mapGitCodeVisibility,
  mapRepository,
  type GitCodeLicenseObjectDto,
  type GitCodeMappingOptions,
  type GitCodeMilestoneDto,
  type GitCodeNamespaceDto,
  type GitCodeRepoContext,
  type GitCodeRepositoryDto,
  type GitCodeRepositoryMapOptions,
  type GitCodeUserDto,
} from './map-repository.js';
export {
  gitcodeLabelUid,
  mapLabel,
  normalizeGitCodeColor,
  resolveGitCodeLabels,
  synthesizeGitCodeLabel,
  type GitCodeLabelDto,
} from './map-label.js';
export {
  mapIssue,
  mapIssueState,
  type GitCodeIssueDto,
  type GitCodeIssueRepositoryDto,
} from './map-issue.js';
export {
  mapPullRequest,
  mapPullRequestState,
  type GitCodePullRequestDto,
  type GitCodePullRequestRefDto,
  type GitCodeRepoMiniDto,
} from './map-pull-request.js';
export { mapComment, type GitCodeCommentContext, type GitCodeCommentDto } from './map-comment.js';
