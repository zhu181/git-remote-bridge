/**
 * The GitHub adapter's entry point — spec chapter 04 §2.
 *
 * Importing this module installs the factory into the adapter registry, so
 * `providerFor(remote)` builds a real GitHub provider once this module (or the package entry
 * point) has been loaded. The registry imports no adapter module, so there is no cycle.
 */

import { registerAdapter } from '../../provider/registry.js';
import type { AdapterFactory } from '../../provider/provider.js';
import { GITHUB_CAPABILITIES } from '../../provider/capabilities.js';
import { GitHubAdapter } from './github-adapter.js';

export { GitHubAdapter, encodeCursor, decodeCursor } from './github-adapter.js';
export type { GithubCommentDto, GithubCommentContext } from '../../mapping/github/map-comment.js';
export type { GithubIssueDto } from '../../mapping/github/map-issue.js';
export type { GithubLabelDto, GithubRepoContext } from '../../mapping/github/map-label.js';
export type { GithubPullRequestDto } from '../../mapping/github/map-pull-request.js';
export type {
  GithubActorDto,
  GithubMilestoneDto,
  GithubRepositoryDto,
} from '../../mapping/github/map-repository.js';

/** The factory of the GitHub adapter — spec chapter 04 §4.6. */
export const githubAdapterFactory: AdapterFactory = {
  host: 'github',
  capabilities() {
    return GITHUB_CAPABILITIES;
  },
  create(remote, transport, options) {
    return new GitHubAdapter({ remote, transport, ...(options === undefined ? {} : { options }) });
  },
};

registerAdapter('github', githubAdapterFactory);
