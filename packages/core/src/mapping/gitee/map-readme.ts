/** Gitee README mapping — `GET /repos/{owner}/{repo}/readme`. */

import type { RepoReadme } from '../../model/index.js';

/** A Gitee README content object. */
export interface GiteeReadmeDto {
  content?: string | null;
  encoding?: string | null;
  html_url?: string | null;
  name?: string | null;
  path?: string | null;
  sha?: string | null;
  [key: string]: unknown;
}

/** Map a Gitee README content object to the canonical `RepoReadme`. */
export function mapReadme(dto: GiteeReadmeDto): RepoReadme {
  return {
    content: dto.content ?? '',
    encoding: dto.encoding === 'none' ? 'none' : 'base64',
    htmlUrl: dto.html_url ?? '',
    name: dto.name ?? '',
    path: dto.path ?? '',
    sha: dto.sha ?? '',
  };
}
