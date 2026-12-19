/**
 * Capability-aware scenario applicability — spec chapter 07 §7.1 / §7.3.
 *
 * The fixture catalogue names the full scenario vocabulary once; a host only owes fixtures
 * for the scenarios its capabilities can perform. Error scenarios are universal because
 * every adapter must normalize transport and host failures.
 */

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  REPOSITORY_FEATURE_SPECS,
  capabilitiesFor,
  type CapabilityId,
  type HostId,
} from '../../src/index.js';

const SCENARIO_CAPABILITIES: Readonly<Record<string, CapabilityId>> = {
  'repository.get.ok': 'repos.get',
  'repository.get.not-found': 'repos.get',
  'pull-request.list.page1': 'pullRequests.list',
  'pull-request.list.page2': 'pullRequests.list',
  'pull-request.get.ok': 'pullRequests.get',
  'pull-request.merge.ok': 'pullRequests.merge',
  'issue.get.ok': 'issues.get',
  'issue.list.page1': 'issues.list',
  'issue.create.ok': 'issues.create',
  'comment.list.page1': 'comments.list',
  'comment.create.ok': 'comments.create',
  'label.list.ok': 'labels.list',
  'label.create.ok': 'labels.create',
};

/** Why a scenario is not owed by a host — useful in skip/error messages. */
export type ScenarioInapplicability =
  | 'unsupported-capability'
  | 'repository-feature-disabled'
  | 'unknown';

/**
 * Whether a host can run a scenario and therefore owes a fixture for it.
 *
 * P·e rows with a supported portion (Bitbucket PR comments, GitCode issue comments) and
 * P·d degrade rows still owe the scenario: the supported portion is exercised against a
 * fixture while the unsupported parent/shape is a zero-request preflight test.
 */
export function scenarioAppliesToHost(host: HostId, scenarioId: string): boolean {
  if (scenarioId.startsWith('errors.')) return true;
  if (scenarioId === 'repository.get.issues-disabled') {
    const feature = REPOSITORY_FEATURE_SPECS[host].features.issues;
    return (
      feature.kind === 'flag' &&
      capabilitiesFor(host).features['issues.list'].support !== 'unsupported'
    );
  }
  const capability = SCENARIO_CAPABILITIES[scenarioId];
  if (capability === undefined) return false;
  return capabilitiesFor(host).features[capability].support !== 'unsupported';
}

/** Why a scenario does not apply to a host, or undefined when it applies. */
export function scenarioInapplicability(
  host: HostId,
  scenarioId: string,
): ScenarioInapplicability | undefined {
  if (scenarioId.startsWith('errors.')) return undefined;
  if (scenarioId === 'repository.get.issues-disabled') {
    const feature = REPOSITORY_FEATURE_SPECS[host].features.issues;
    if (feature.kind !== 'flag') return 'repository-feature-disabled';
    if (capabilitiesFor(host).features['issues.list'].support === 'unsupported') {
      return 'unsupported-capability';
    }
    return undefined;
  }
  const capability = SCENARIO_CAPABILITIES[scenarioId];
  if (capability === undefined) return 'unknown';
  if (capabilitiesFor(host).features[capability].support === 'unsupported') {
    return 'unsupported-capability';
  }
  return undefined;
}

/** Filter a scenario catalogue to the scenarios a host owes fixtures for. */
export function requiredScenariosForHost(host: HostId, scenarioIds: readonly string[]): string[] {
  return scenarioIds.filter((scenarioId) => scenarioAppliesToHost(host, scenarioId));
}

/**
 * The scenarios a host directory must contain, read from the corpus catalogue.
 *
 * `scenarioIds` is passed in by the caller so this test-support module never imports the
 * fixture directory's generated catalogue.
 */
export function requiredScenariosForHostFrom(
  host: HostId,
  allScenarioIds: readonly string[],
): string[] {
  return requiredScenariosForHost(host, allScenarioIds);
}
