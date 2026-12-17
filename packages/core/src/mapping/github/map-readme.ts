/**
 * GitHub README DTO → canonical `RepoReadme` — spec chapter 02 §2.12.
 *
 * Pure function: `(host DTO) → canonical shape`. No I/O, no host constants beyond the
 * `encoding` values GitHub itself reports.
 */

import type { RepoReadme } from '../../model/index.js';

/**
 * A GitHub README as `GET /repos/{owner}/{repo}/readme` returns it — the contents API's file
 * object, trimmed to the fields the canonical shape carries.
 */
export interface GithubReadmeDto {
  name: string;
  path: string;
  sha: string;
  html_url: string;
  /** Base64 file content; GitHub leaves it empty (`encoding: 'none'`) above 1 MB. */
  content?: string | null | undefined;
  encoding?: string | null | undefined;
}

/** Map a GitHub README — spec chapter 02 §2.12. */
export function mapReadme(dto: GithubReadmeDto): RepoReadme {
  return {
    content: dto.content ?? '',
    // Only GitHub's own `'none'` is passed through: an unexpected encoding would otherwise
    // reach a client that tries to decode the content and fails.
    encoding: dto.encoding === 'none' ? 'none' : 'base64',
    htmlUrl: dto.html_url,
    name: dto.name,
    path: dto.path,
    sha: dto.sha,
  };
}
