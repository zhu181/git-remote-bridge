/**
 * The route table — spec chapter 08 §7.
 *
 * Every route of the table lives under the `/v1` prefix (chapter 08 §2).
 */

import { commentRoutes } from './comments.js';
import { issueRoutes } from './issues.js';
import { labelRoutes } from './labels.js';
import { pullRoutes } from './pulls.js';
import { repoRoutes } from './repos.js';
import { serviceRoutes } from './service.js';
import type { RouteDefinition } from './types.js';

export { commentRoutes } from './comments.js';
export { issueRoutes } from './issues.js';
export { labelRoutes } from './labels.js';
export { pullRoutes } from './pulls.js';
export { repoRoutes } from './repos.js';
export { serviceRoutes } from './service.js';
export type { RequestContext, RouteDefinition, RouteResult, ServerSettings } from './types.js';

/** Every route of chapter 08 §7, in the order of the table. */
export const ROUTES: RouteDefinition[] = [
  ...serviceRoutes,
  ...repoRoutes,
  ...pullRoutes,
  ...issueRoutes,
  ...commentRoutes,
  ...labelRoutes,
];

/** The segments of a route path. */
function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

/** The result of matching a request against the route table. */
export type RouteMatch =
  | { readonly ok: true; readonly route: RouteDefinition; readonly params: Record<string, string> }
  | { readonly ok: false; readonly allowed: readonly string[] };

/**
 * Match a request against the route table.
 *
 * When the path is known but the method is not, the allowed methods are returned so that the
 * server can answer 405 with an `Allow` header (chapter 08 §8.3).
 */
export function matchRoute(method: string, path: string): RouteMatch {
  const segments = segmentsOf(path);
  const allowed = new Set<string>();
  for (const route of ROUTES) {
    const pattern = segmentsOf(route.path);
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let index = 0; index < pattern.length; index += 1) {
      const expected = pattern[index] as string;
      const actual = segments[index] as string;
      if (expected.startsWith('{') && expected.endsWith('}')) {
        let decoded: string;
        try {
          decoded = decodeURIComponent(actual);
        } catch {
          matched = false;
          break;
        }
        params[expected.slice(1, -1)] = decoded;
        continue;
      }
      if (expected !== actual) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    if (route.method === method) return { ok: true, route, params };
    allowed.add(route.method);
  }
  if (allowed.size > 0) return { ok: false, allowed: [...allowed].sort() };
  return { ok: false, allowed: [] };
}
