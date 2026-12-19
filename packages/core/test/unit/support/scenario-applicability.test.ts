import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { HOST_IDS } from '../../../src/index.js';
import {
  requiredScenariosForHost,
  scenarioAppliesToHost,
  scenarioInapplicability,
} from '../../support/scenario-applicability.js';
import { SCENARIO_IDS } from '../../fixtures/scenarios.js';

describe('per-host scenario applicability — chapter 07 §7.1', () => {
  it('treats error scenarios as universal for all eight hosts', () => {
    for (const host of HOST_IDS) {
      for (const scenario of SCENARIO_IDS.filter((id) => id.startsWith('errors.'))) {
        assert.equal(scenarioAppliesToHost(host, scenario), true, `${host}:${scenario}`);
      }
    }
  });

  it('excludes Bitbucket issue and label scenarios because those capabilities are unsupported', () => {
    assert.equal(scenarioAppliesToHost('bitbucket', 'issue.get.ok'), false);
    assert.equal(scenarioAppliesToHost('bitbucket', 'label.list.ok'), false);
    assert.equal(scenarioAppliesToHost('bitbucket', 'pull-request.get.ok'), true);
    assert.equal(scenarioAppliesToHost('bitbucket', 'comment.list.page1'), true);
    assert.equal(scenarioInapplicability('bitbucket', 'issue.get.ok'), 'unsupported-capability');
    const required = requiredScenariosForHost('bitbucket', SCENARIO_IDS);
    assert.ok(!required.includes('issue.get.ok'));
    assert.ok(required.includes('pull-request.get.ok'));
  });

  it('keeps P·d and P·e scenarios applicable because their supported portion is owed', () => {
    // Bitbucket comments are partial (PR comments only) with a P·e preflight for issue parents.
    assert.equal(scenarioAppliesToHost('bitbucket', 'comment.list.page1'), true);
    // CNB issues.create is partial/degrade and still has a positive create fixture.
    assert.equal(scenarioAppliesToHost('cnb', 'issue.create.ok'), true);
    assert.equal(scenarioAppliesToHost('gitcode', 'comment.list.page1'), true);
  });

  it('requires issues-disabled only where the repository feature is a flag and issues work', () => {
    for (const host of ['github', 'gitlab', 'gitea', 'forgejo', 'gitee'] as const) {
      assert.equal(scenarioAppliesToHost(host, 'repository.get.issues-disabled'), true, host);
    }
    for (const host of ['bitbucket', 'gitcode', 'cnb'] as const) {
      assert.equal(scenarioAppliesToHost(host, 'repository.get.issues-disabled'), false, host);
    }
  });

  it('reports unknown scenarios as inapplicable and keeps the required list stable', () => {
    assert.equal(scenarioAppliesToHost('github', 'not.a.scenario'), false);
    assert.match(scenarioInapplicability('github', 'not.a.scenario') ?? '', /unknown/);
    const required = requiredScenariosForHost('github', SCENARIO_IDS);
    assert.deepEqual(
      required,
      SCENARIO_IDS.filter((id) => scenarioAppliesToHost('github', id)),
    );
  });
});
