import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBridge } from '@git-remote-bridge/sdk';

import { withExampleEnvironment } from './support/example-env.js';

test('the example of spec chapter 03 §9.2 runs verbatim against the recorded fixture', async () => {
  await withExampleEnvironment(async () => {
    // ---------------------------------------------------------------------
    // spec chapter 03 §9.2, verbatim
    // ---------------------------------------------------------------------
    const bridge = createBridge({ remote: 'gh-main' });

    const repo = await bridge.provider.repos.get('zhu181/git-remote-bridge');
    // repo.host === 'github', repo.owner.login === 'zhu181', repo.name === 'git-remote-bridge'

    const gl = createBridge({ remote: 'gl-main' });
    const prs = await gl.provider.pullRequests.list('acme/platform/web');
    // ---------------------------------------------------------------------

    assert.equal(repo.host, 'github');
    assert.equal(repo.owner.login, 'zhu181');
    assert.equal(repo.name, 'git-remote-bridge');
    assert.equal(repo.fullName, 'zhu181/git-remote-bridge');

    assert.equal(gl.remote.name, 'gl-main');
    assert.equal(prs.items.length, 2);
    assert.equal(prs.items[0]?.number, 7);
    assert.equal(prs.items[0]?.host, 'gitlab');
    assert.equal(prs.items[0]?.title, 'Canonical model: field-level mapping');
    assert.equal(prs.items[1]?.number, 8);
    assert.equal(prs.items[1]?.state, 'merged');
  });
});
