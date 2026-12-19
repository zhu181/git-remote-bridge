/**
 * Gitea/Forgejo label mapping — host-expansion spec chapter 3.2.1 / chapter 6.1.
 *
 * Labels are addressed by numeric id on both products (the issue label endpoints accept ids
 * or names, but never a mix). Gitea answers colours with a leading `#`; the canonical colour
 * is bare uppercase 6-hex. Neither product has a default-label flag.
 */

import type { Label } from '../../model/index.js';

/** A Gitea/Forgejo label object. */
export interface GiteaLabelDto {
  id?: number | string | null;
  name?: string | null;
  color?: string | null;
  description?: string | null;
  exclusive?: boolean | null;
  is_archived?: boolean | null;
  url?: string | null;
  [key: string]: unknown;
}

/** The full label uid: `<repo>#labels/<urlencoded name>`. */
export function giteaLabelUid(fullName: string, name: string): string {
  return `${fullName}#labels/${encodeURIComponent(name)}`;
}

/** Normalize a Gitea/Forgejo colour to bare uppercase 6-hex. */
export function normalizeGiteaColor(color: string | null | undefined): string | null {
  if (color === undefined || color === null || color === '') return null;
  return color.replace(/^#/, '').toUpperCase();
}

/** Map a Gitea/Forgejo label to the canonical `Label`. */
export function mapLabel(dto: GiteaLabelDto, fullName: string): Label {
  const name = (dto.name ?? '').replace(/^#/, '');
  return {
    id: dto.id === undefined || dto.id === null ? name : String(dto.id),
    uid: giteaLabelUid(fullName, name),
    name,
    color: normalizeGiteaColor(dto.color),
    description: dto.description === '' ? null : (dto.description ?? null),
    // Neither product marks a label as the repository default — chapter 6.1 defaults.
    default: false,
  };
}

/** Synthesize a partial label when a payload carries a bare label name. */
export function synthesizeGiteaLabel(fullName: string, name: string): Label {
  const bare = name.replace(/^#/, '');
  return {
    id: bare,
    uid: giteaLabelUid(fullName, bare),
    name: bare,
    color: null,
    description: null,
    default: false,
  };
}

/** Resolve Gitea/Forgejo inline labels (objects or bare strings) to canonical labels. */
export function resolveGiteaLabels(
  labels: readonly (GiteaLabelDto | string)[] | null | undefined,
  fullName: string,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((entry) =>
    typeof entry === 'string' ? synthesizeGiteaLabel(fullName, entry) : mapLabel(entry, fullName),
  );
}
