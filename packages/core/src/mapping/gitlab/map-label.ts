/**
 * GitLab label mapping — spec chapter 02 §5.5 and §5.6 (GitLab column).
 *
 * GitLab sends labels as plain strings on issues and merge requests; the label
 * objects themselves carry a `#rrggbb` color that the canonical model always
 * stores as bare 6-hex (leading `#` stripped).
 */

import type { Label } from '../../model/index.js';

/** A GitLab project label — `GET /projects/{id}/labels`. */
export interface GitLabLabelDto {
  id?: number;
  name?: string;
  color?: string | null;
  description?: string | null;
  [key: string]: unknown;
}

/**
 * Strip the leading `#` of a GitLab color so the canonical value is always a
 * bare 6-hex string — spec chapter 02 §5.5 (GitLab column).
 */
export function stripHash(color: string | null | undefined): string | null {
  if (color === undefined || color === null || color === '') return null;
  return color.startsWith('#') ? color.slice(1) : color;
}

/**
 * Strip a leading `#` of a label name; GitLab labels never carry one, but the
 * canonical name is the bare name (spec chapter 02 §5.5).
 */
function stripLabelHash(name: string): string {
  return name.startsWith('#') ? name.slice(1) : name;
}

/**
 * Map a GitLab label to the canonical value — spec chapter 02 §5.5.
 *
 * `default` is always `false` on GitLab (the capability reports it as
 * unsupported); the uid URL-encodes the label name (spec §3.1).
 */
export function mapLabel(dto: GitLabLabelDto, projectFullName: string): Label {
  const name = stripLabelHash(dto.name ?? '');
  const label: Label = {
    id: dto.id === undefined ? name : String(dto.id),
    uid: `${projectFullName}#labels/${encodeURIComponent(name)}`,
    name,
    color: stripHash(dto.color),
    // Spec chapter 02 §5.5: an empty description is null.
    description: dto.description === undefined || dto.description === '' ? null : dto.description,
    default: false,
  };
  return label;
}

/**
 * Synthesize a partial label for a name that is not in the project label
 * list — spec chapter 02 §5.6 (rule 2).
 *
 * The id is the name itself; no request per label is made.
 */
export function synthesizeLabel(projectFullName: string, name: string): Label {
  return {
    id: name,
    uid: `${projectFullName}#labels/${encodeURIComponent(name)}`,
    name,
    color: null,
    description: null,
    default: false,
  };
}

/**
 * Resolve GitLab label strings to canonical labels — spec chapter 02 §5.6.
 *
 * Names are matched case-sensitively against the project label index the
 * adapter fetched once and cached per Provider; a name that is not in the
 * index yields a synthesized partial label rather than one request per label.
 */
export function resolveGitLabLabels(
  names: readonly string[],
  projectFullName: string,
  index?: ReadonlyMap<string, Label>,
): Label[] {
  return names.map((name) => {
    const resolved = index?.get(name);
    return resolved ?? synthesizeLabel(projectFullName, name);
  });
}
