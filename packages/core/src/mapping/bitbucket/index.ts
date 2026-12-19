/**
 * Bitbucket Cloud payload → canonical model mapping — spec chapter 02 §5 and chapter 6.2.
 *
 * The mappers are pure: they never fetch, and every canonical entity keeps the host payload
 * through a `RawEnvelope` with `source: 'bitbucket.rest'` when `includeRaw` is requested.
 */

export {
  type BitbucketMappingOptions,
  type BitbucketRepoContext,
  type BitbucketRepositoryDto,
  type BitbucketUserDto,
  bitbucketRaw,
  bitbucketRepoRef,
  bitbucketTimestamp,
  bitbucketVisibility,
  mapBitbucketActor,
  mapRepository,
  repositoryContext,
} from './map-repository.js';
export {
  type BitbucketBranchDto,
  type BitbucketMergeStrategy,
  type BitbucketPullRequestDto,
  bitbucketPullRequestState,
  mapMergeStrategy,
  mapPullRequest,
} from './map-pull-request.js';
export { type BitbucketCommentDto, bitbucketIsInlineComment, mapComment } from './map-comment.js';
