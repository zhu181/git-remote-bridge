/**
 * Repository-scoped feature resolution — host-expansion spec chapter 4.1.
 *
 * Every adapter receives one repository payload and derives the six canonical feature flags
 * plus the `unavailable` reasons. The rules are pure data so adapters can share the same
 * resolution and caching shape while keeping their host-specific fetch and DTO types.
 */

import type { HostId } from '../model/index.js';
import type { RepositoryCapabilities, RepositoryFeatureId } from './capabilities.js';

export type RepositoryFeatureRule =
  | { readonly kind: 'flag'; readonly key: string; readonly enabled: 'true' | 'not-false' }
  | { readonly kind: 'always'; readonly value: boolean };

export interface HostRepositoryFeatureSpec {
  readonly host: HostId;
  readonly features: Readonly<Record<RepositoryFeatureId, RepositoryFeatureRule>>;
  /** Reasons reported in `unavailable` when a feature resolves to false. */
  readonly reasons: Readonly<Record<RepositoryFeatureId, string>>;
}

const flag = (key: string, enabled: 'true' | 'not-false' = 'true'): RepositoryFeatureRule => ({
  kind: 'flag',
  key,
  enabled,
});

const always = (value: boolean): RepositoryFeatureRule => ({ kind: 'always', value });

const flagReasons = (
  host: HostId,
  overrides: Partial<Record<RepositoryFeatureId, string>> = {},
): Record<RepositoryFeatureId, string> => ({
  issues: `the repository has issues disabled on ${host}`,
  pullRequests: `the repository has pull requests disabled on ${host}`,
  labels: `labels are unavailable on ${host}`,
  milestones: `milestones are unavailable on ${host}`,
  discussions: `discussions are unavailable on ${host}`,
  wiki: `the repository has the wiki disabled on ${host}`,
  ...overrides,
});

/** Per-host repository feature rules from chapter 4.1. */
export const REPOSITORY_FEATURE_SPECS: Readonly<Record<HostId, HostRepositoryFeatureSpec>> = {
  github: {
    host: 'github',
    features: {
      issues: flag('has_issues'),
      pullRequests: always(true),
      labels: always(true),
      milestones: always(true),
      discussions: flag('has_discussions'),
      wiki: flag('has_wiki'),
    },
    reasons: flagReasons('github', {
      issues: 'the repository has issues disabled',
      discussions: 'the repository has discussions disabled',
      wiki: 'the repository has the wiki disabled',
    }),
  },
  gitlab: {
    host: 'gitlab',
    features: {
      issues: flag('issues_enabled', 'not-false'),
      pullRequests: flag('merge_requests_enabled', 'not-false'),
      labels: always(true),
      milestones: always(true),
      discussions: always(true),
      wiki: flag('wiki_enabled', 'not-false'),
    },
    reasons: flagReasons('gitlab', {
      issues: 'disabled in the GitLab project settings',
      pullRequests: 'disabled in the GitLab project settings',
      wiki: 'disabled in the GitLab project settings',
    }),
  },
  gitea: {
    host: 'gitea',
    features: {
      issues: flag('has_issues', 'not-false'),
      pullRequests: flag('has_pull_requests', 'not-false'),
      labels: always(true),
      milestones: always(true),
      discussions: always(false),
      wiki: flag('has_wiki', 'not-false'),
    },
    reasons: flagReasons('gitea', {
      issues: 'the repository has issues disabled',
      pullRequests: 'the repository has pull requests disabled',
      discussions: 'the host has no discussions API',
      wiki: 'the repository has the wiki disabled',
    }),
  },
  forgejo: {
    host: 'forgejo',
    features: {
      issues: flag('has_issues', 'not-false'),
      pullRequests: flag('has_pull_requests', 'not-false'),
      labels: always(true),
      milestones: always(true),
      discussions: always(false),
      wiki: flag('has_wiki', 'not-false'),
    },
    reasons: flagReasons('forgejo', {
      issues: 'the repository has issues disabled',
      pullRequests: 'the repository has pull requests disabled',
      discussions: 'the host has no discussions API',
      wiki: 'the repository has the wiki disabled',
    }),
  },
  bitbucket: {
    host: 'bitbucket',
    features: {
      issues: always(false),
      pullRequests: always(true),
      labels: always(false),
      milestones: always(false),
      discussions: always(false),
      wiki: always(false),
    },
    reasons: flagReasons('bitbucket', {
      issues: 'Bitbucket Issue Tracker was removed (CHANGE-3401)',
      labels: 'Bitbucket has no labels API',
      milestones: 'Bitbucket has no milestones API',
      discussions: 'Bitbucket has no discussions API',
      wiki: 'Bitbucket Wiki API was removed (CHANGE-3401)',
    }),
  },
  gitee: {
    host: 'gitee',
    features: {
      issues: flag('has_issues', 'not-false'),
      pullRequests: flag('pull_requests_enabled', 'not-false'),
      labels: always(true),
      milestones: always(true),
      discussions: always(false),
      wiki: flag('has_wiki', 'not-false'),
    },
    reasons: flagReasons('gitee', {
      issues: 'the repository has issues disabled',
      pullRequests: 'the repository has pull requests disabled',
      discussions: 'Gitee has no v5 discussions concept',
      wiki: 'the repository has the wiki disabled',
    }),
  },
  gitcode: {
    host: 'gitcode',
    features: {
      issues: always(true),
      pullRequests: always(true),
      labels: always(true),
      milestones: always(true),
      discussions: always(false),
      wiki: always(false),
    },
    reasons: flagReasons('gitcode', {
      discussions: 'GitCode PR threads are review data; there is no repository discussions feature',
      wiki: 'GitCode has no documented wiki feature',
    }),
  },
  cnb: {
    host: 'cnb',
    features: {
      issues: always(true),
      pullRequests: always(true),
      labels: always(true),
      milestones: always(false),
      discussions: always(false),
      wiki: always(false),
    },
    reasons: flagReasons('cnb', {
      milestones: 'milestones are unsupported on CNB',
      discussions: 'CNB has no discussions API',
      wiki: 'CNB wiki support is unverified',
    }),
  },
};

function readFlag(payload: unknown, key: string): unknown {
  if (payload === null || typeof payload !== 'object') return undefined;
  return (payload as Record<string, unknown>)[key];
}

function evaluate(rule: RepositoryFeatureRule, payload: unknown): boolean {
  if (rule.kind === 'always') return rule.value;
  const value = readFlag(payload, rule.key);
  return rule.enabled === 'true' ? value === true : value !== false;
}

/**
 * Resolve a repository payload into the canonical {@link RepositoryCapabilities}.
 *
 * This is a pure function: the adapter fetches/caches the payload, then hands it here.
 */
export function resolveRepositoryCapabilities(
  host: HostId,
  repo: string,
  payload: unknown,
): RepositoryCapabilities {
  const spec = REPOSITORY_FEATURE_SPECS[host];
  const features = {} as Record<RepositoryFeatureId, boolean>;
  const unavailable: Array<{ feature: RepositoryFeatureId; reason: string }> = [];
  for (const feature of Object.keys(spec.features) as RepositoryFeatureId[]) {
    const enabled = evaluate(spec.features[feature], payload);
    features[feature] = enabled;
    if (!enabled) {
      unavailable.push({ feature, reason: spec.reasons[feature] });
    }
  }
  return { host, repo, features, unavailable };
}

/**
 * A small cache around an adapter's payload/capability fetch.
 *
 * Adapters may keep their own payload cache; this helper provides the same per-repository
 * memoization for capability resolution without changing the Provider interface.
 */
export interface RepositoryCapabilitiesCache {
  get(repo: string, load: () => Promise<RepositoryCapabilities>): Promise<RepositoryCapabilities>;
  clear(): void;
}

export function createRepositoryCapabilitiesCache(): RepositoryCapabilitiesCache {
  const entries = new Map<string, Promise<RepositoryCapabilities>>();
  return {
    get(repo, load) {
      const cached = entries.get(repo);
      if (cached !== undefined) return cached;
      const pending = load().catch((error: unknown) => {
        entries.delete(repo);
        throw error;
      });
      entries.set(repo, pending);
      return pending;
    },
    clear() {
      entries.clear();
    },
  };
}
