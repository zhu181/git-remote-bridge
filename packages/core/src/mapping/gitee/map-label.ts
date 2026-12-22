/**
 * Gitee label mapping — host-expansion spec chapter 3.2.3 / chapter 6.3.
 *
 * Labels are addressed by name; there is no description or default flag on Gitee.
 */

import type { Label } from '../../model/index.js';

/** A Gitee label object. */
export interface GiteeLabelDto {
  id?: number | string | null;
  name?: string | null;
  color?: string | null;
  description?: string | null;
  default?: boolean | null;
  url?: string | null;
  repository_id?: number | string | null;
  [key: string]: unknown;
}

/** The full label uid: `<repo>#labels/<urlencoded name>`. */
export function giteeLabelUid(fullName: string, name: string): string {
  return `${fullName}#labels/${encodeURIComponent(name)}`;
}

/** Normalize a Gitee colour to bare uppercase 6-hex. */
export function normalizeGiteeColor(color: string | null | undefined): string | null {
  if (color === undefined || color === null || color === '') return null;
  return color.replace(/^#/, '').toUpperCase();
}

/** Map a Gitee label to the canonical `Label`. */
export function mapLabel(dto: GiteeLabelDto, fullName: string): Label {
  const name = (dto.name ?? '').replace(/^#/, '');
  return {
    id: dto.id === undefined || dto.id === null ? name : String(dto.id),
    uid: giteeLabelUid(fullName, name),
    name,
    color: normalizeGiteeColor(dto.color),
    description: null,
    default: false,
  };
}

/** Synthesize a partial label when a payload carries a bare label name. */
export function synthesizeGiteeLabel(fullName: string, name: string): Label {
  const bare = name.replace(/^#/, '');
  return {
    id: bare,
    uid: giteeLabelUid(fullName, bare),
    name: bare,
    color: null,
    description: null,
    default: false,
  };
}

/** Resolve Gitee inline labels (objects or bare strings) to canonical labels. */
export function resolveGiteeLabels(
  labels: readonly (GiteeLabelDto | string)[] | null | undefined,
  fullName: string,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((entry) =>
    typeof entry === 'string' ? synthesizeGiteeLabel(fullName, entry) : mapLabel(entry, fullName),
  );
}
