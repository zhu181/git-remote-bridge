/**
 * GitCode label mapping — host-expansion spec chapter 3.2.4 / chapter 6.4.
 *
 * Labels are addressed by name; descriptions and default flags are not representable.
 */

import type { Label } from '../../model/index.js';

/** A GitCode label object. */
export interface GitCodeLabelDto {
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
export function gitcodeLabelUid(fullName: string, name: string): string {
  return `${fullName}#labels/${encodeURIComponent(name)}`;
}

/** Normalize a GitCode colour to bare uppercase 6-hex (null when unusable). */
export function normalizeGitCodeColor(color: string | null | undefined): string | null {
  if (color === undefined || color === null || color === '') return null;
  const bare = color.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(bare)) {
    return bare
      .split('')
      .map((part) => part + part)
      .join('');
  }
  return /^[0-9A-F]{6}$/.test(bare) ? bare : null;
}

/** Map a GitCode label to the canonical `Label`. */
export function mapLabel(dto: GitCodeLabelDto, fullName: string): Label {
  const name = (dto.name ?? '').replace(/^#/, '');
  return {
    id: dto.id === undefined || dto.id === null ? name : String(dto.id),
    uid: gitcodeLabelUid(fullName, name),
    name,
    color: normalizeGitCodeColor(dto.color),
    description: null,
    default: false,
  };
}

/** Synthesize a partial label when a payload carries only a label name. */
export function synthesizeGitCodeLabel(fullName: string, name: string): Label {
  const bare = name.replace(/^#/, '');
  return {
    id: bare,
    uid: gitcodeLabelUid(fullName, bare),
    name: bare,
    color: null,
    description: null,
    default: false,
  };
}

/** Resolve GitCode inline labels (objects or bare strings) to canonical labels. */
export function resolveGitCodeLabels(
  labels: readonly (GitCodeLabelDto | string)[] | null | undefined,
  fullName: string,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((entry) =>
    typeof entry === 'string' ? synthesizeGitCodeLabel(fullName, entry) : mapLabel(entry, fullName),
  );
}
