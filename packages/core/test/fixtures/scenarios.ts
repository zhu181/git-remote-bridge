/**
 * The scenario catalogue of the fixture corpus — spec chapter 06 §5.
 *
 * Every scenario names one concrete request per host. The corpus records the same scenario id
 * for both hosts so that the contract suite can run the identical expectations against them.
 */
// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { HostId } from '../../src/index.js';
import type { FixtureResource } from '../support/fixture-loader.js';

export interface ScenarioRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
}

export interface ScenarioDefinition {
  id: string;
  host: HostId;
  resource: FixtureResource;
  request: ScenarioRequest;
}

export const SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'repository.get.ok',
    host: 'github',
    resource: 'repository',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'repository.get.not-found',
    host: 'github',
    resource: 'repository',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'repository.get.issues-disabled',
    host: 'github',
    resource: 'repository',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'pull-request.list.page1',
    host: 'github',
    resource: 'pull-request',
    request: {
      method: 'GET',
      path: '/repos/octo-org/demo-project/pulls',
      query: { state: 'open', per_page: '2' },
    },
  },
  {
    id: 'pull-request.list.page2',
    host: 'github',
    resource: 'pull-request',
    request: {
      method: 'GET',
      path: '/repos/octo-org/demo-project/pulls',
      query: { state: 'open', per_page: '2' },
    },
  },
  {
    id: 'pull-request.get.ok',
    host: 'github',
    resource: 'pull-request',
    request: { method: 'GET', path: '/repos/octo-org/demo-project/pulls/41' },
  },
  {
    id: 'pull-request.merge.ok',
    host: 'github',
    resource: 'pull-request',
    request: { method: 'PUT', path: '/repos/octo-org/demo-project/pulls/41/merge' },
  },
  {
    id: 'issue.get.ok',
    host: 'github',
    resource: 'issue',
    request: { method: 'GET', path: '/repos/octo-org/demo-project/issues/42' },
  },
  {
    id: 'issue.list.page1',
    host: 'github',
    resource: 'issue',
    request: {
      method: 'GET',
      path: '/repos/octo-org/demo-project/issues',
      query: { per_page: '2' },
    },
  },
  {
    id: 'issue.create.ok',
    host: 'github',
    resource: 'issue',
    request: { method: 'POST', path: '/repos/octo-org/demo-project/issues' },
  },
  {
    id: 'comment.list.page1',
    host: 'github',
    resource: 'comment',
    request: {
      method: 'GET',
      path: '/repos/octo-org/demo-project/issues/42/comments',
      query: { per_page: '2' },
    },
  },
  {
    id: 'comment.create.ok',
    host: 'github',
    resource: 'comment',
    request: { method: 'POST', path: '/repos/octo-org/demo-project/issues/42/comments' },
  },
  {
    id: 'label.list.ok',
    host: 'github',
    resource: 'label',
    request: {
      method: 'GET',
      path: '/repos/octo-org/demo-project/labels',
      query: { per_page: '30' },
    },
  },
  {
    id: 'label.create.ok',
    host: 'github',
    resource: 'label',
    request: { method: 'POST', path: '/repos/octo-org/demo-project/labels' },
  },
  {
    id: 'errors.404',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.401',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.403',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.403-rate-limit',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.409',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.418',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.422',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.500',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.network',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'errors.timeout',
    host: 'github',
    resource: 'error',
    request: { method: 'GET', path: '/repos/octo-org/demo-project' },
  },
  {
    id: 'repository.get.ok',
    host: 'gitlab',
    resource: 'repository',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'repository.get.not-found',
    host: 'gitlab',
    resource: 'repository',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'repository.get.issues-disabled',
    host: 'gitlab',
    resource: 'repository',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'pull-request.list.page1',
    host: 'gitlab',
    resource: 'pull-request',
    request: {
      method: 'GET',
      path: '/projects/octo-org%2Fdemo-project/merge_requests',
      query: { per_page: '2' },
    },
  },
  {
    id: 'pull-request.list.page2',
    host: 'gitlab',
    resource: 'pull-request',
    request: {
      method: 'GET',
      path: '/projects/octo-org%2Fdemo-project/merge_requests',
      query: { per_page: '2' },
    },
  },
  {
    id: 'pull-request.get.ok',
    host: 'gitlab',
    resource: 'pull-request',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project/merge_requests/41' },
  },
  {
    id: 'pull-request.merge.ok',
    host: 'gitlab',
    resource: 'pull-request',
    request: { method: 'PUT', path: '/projects/octo-org%2Fdemo-project/merge_requests/41/merge' },
  },
  {
    id: 'issue.get.ok',
    host: 'gitlab',
    resource: 'issue',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project/issues/42' },
  },
  {
    id: 'issue.list.page1',
    host: 'gitlab',
    resource: 'issue',
    request: {
      method: 'GET',
      path: '/projects/octo-org%2Fdemo-project/issues',
      query: { per_page: '2' },
    },
  },
  {
    id: 'issue.create.ok',
    host: 'gitlab',
    resource: 'issue',
    request: { method: 'POST', path: '/projects/octo-org%2Fdemo-project/issues' },
  },
  {
    id: 'comment.list.page1',
    host: 'gitlab',
    resource: 'comment',
    request: {
      method: 'GET',
      path: '/projects/octo-org%2Fdemo-project/issues/42/notes',
      query: { per_page: '30' },
    },
  },
  {
    id: 'comment.create.ok',
    host: 'gitlab',
    resource: 'comment',
    request: { method: 'POST', path: '/projects/octo-org%2Fdemo-project/issues/42/notes' },
  },
  {
    id: 'label.list.ok',
    host: 'gitlab',
    resource: 'label',
    request: {
      method: 'GET',
      path: '/projects/octo-org%2Fdemo-project/labels',
      query: { per_page: '100' },
    },
  },
  {
    id: 'label.create.ok',
    host: 'gitlab',
    resource: 'label',
    request: { method: 'POST', path: '/projects/octo-org%2Fdemo-project/labels' },
  },
  {
    id: 'errors.404',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.401',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.403',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.403-rate-limit',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.409',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.418',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.422',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.500',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.network',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
  {
    id: 'errors.timeout',
    host: 'gitlab',
    resource: 'error',
    request: { method: 'GET', path: '/projects/octo-org%2Fdemo-project' },
  },
];

/** Every scenario id of the corpus — the same ids exist for both hosts. */
export const SCENARIO_IDS: string[] = [
  'repository.get.ok',
  'repository.get.not-found',
  'repository.get.issues-disabled',
  'pull-request.list.page1',
  'pull-request.list.page2',
  'pull-request.get.ok',
  'pull-request.merge.ok',
  'issue.get.ok',
  'issue.list.page1',
  'issue.create.ok',
  'comment.list.page1',
  'comment.create.ok',
  'label.list.ok',
  'label.create.ok',
  'errors.404',
  'errors.401',
  'errors.403',
  'errors.403-rate-limit',
  'errors.409',
  'errors.418',
  'errors.422',
  'errors.500',
  'errors.network',
  'errors.timeout',
];
