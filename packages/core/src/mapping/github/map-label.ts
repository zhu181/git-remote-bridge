/**
 * GitHub label DTO → canonical `Label` — spec chapter 02 §5.5.
 *
 * Pure function: `(host DTO) → canonical resource`. No I/O, no host constants beyond the
 * `host` id.
 */

import type { Label, RawEnvelope } from '../../model/index.js';

/**
 * A GitHub label as it appears in `GET /repos/{owner}/{repo}/labels` and inside the
 * `labels[]` arrays of issue and pull-request payloads (`02` §5.5).
 *
 * Unknown host-only fields are preserved structurally so that `raw` keeps the whole payload.
 */
export interface GithubLabelDto {
  id?: number | undefined;
  name: string;
  color?: string | null | undefined;
  description?: string | null | undefined;
  default?: boolean | undefined;
  /** Present on labels embedded in issue payloads; entries with the value 'pull_request' are dropped (`02` §5.3). */
  type?: string | undefined;
}

/**
 * Everything a GitHub mapping needs to know about the repository the payload belongs to.
 *
 * The adapter fills it from the addressing layer (`owner/name`) and, once known, from the
 * cached repository payload (`repoId`, `repoUrl`). `raw` is the `RawEnvelope` the adapter
 * attaches when `includeRaw` is set (`02` §4 rule 10).
 */
export interface GithubRepoContext {
  owner: string;
  name: string;
  /** The repository's numeric id, when the adapter knows it. */
  repoId?: string | null | undefined;
  /** The repository's web URL, when the adapter knows it. */
  repoUrl?: string | null | undefined;
  /** The `raw` envelope of the enclosing read, when `includeRaw` is on (`Label` itself carries none). */
  raw?: RawEnvelope | undefined;
}

/** The full label uid of spec chapter 02 §5.5: `<repo>#labels/<urlencoded name>`. */
export function githubLabelUid(owner: string, name: string, labelName: string): string {
  return `${owner}/${name}#labels/${encodeURIComponent(labelName)}`;
}

/**
 * Map a GitHub label — spec chapter 02 §5.5.
 *
 * The canonical colour is a bare 6-hex string (GitHub returns it bare; `02` §2.6). A leading
 * `#` on the name is stripped. When the payload carries no id, the name stands in for it.
 */
export function mapLabel(dto: GithubLabelDto, ctx: GithubRepoContext): Label {
  const name = dto.name.replace(/^#/, '');
  const label: Label = {
    id: dto.id === undefined ? name : String(dto.id),
    uid: githubLabelUid(ctx.owner, ctx.name, name),
    name,
    color: dto.color ?? null,
    description: dto.description ?? null,
    default: dto.default ?? false,
  };
  return label;
}
