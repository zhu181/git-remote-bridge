import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  githubLabelUid,
  mapLabel,
  type GithubLabelDto,
  type GithubRepoContext,
} from '../../../../src/index.js';

const ctx: GithubRepoContext = { owner: 'zhu181', name: 'git-remote-bridge' };

describe('mapLabel — chapter 02 §5.5', () => {
  it('maps a full label DTO to the canonical resource', () => {
    const dto: GithubLabelDto = {
      id: 501,
      name: 'wayfinder:task',
      color: '0e8a16',
      description: 'Picked up by an implementation slice',
      default: false,
    };
    assert.deepStrictEqual(mapLabel(dto, ctx), {
      id: '501',
      uid: 'zhu181/git-remote-bridge#labels/wayfinder%3Atask',
      name: 'wayfinder:task',
      color: '0e8a16',
      description: 'Picked up by an implementation slice',
      default: false,
    });
  });

  it('strips a leading # from the name and urlencodes the uid', () => {
    const label = mapLabel({ name: '#urgent' }, ctx);
    assert.equal(label.name, 'urgent');
    assert.equal(label.uid, 'zhu181/git-remote-bridge#labels/urgent');
  });

  it('maps the absent optionals to null and false', () => {
    assert.deepStrictEqual(mapLabel({ name: 'bug' }, ctx), {
      id: 'bug',
      uid: 'zhu181/git-remote-bridge#labels/bug',
      name: 'bug',
      color: null,
      description: null,
      default: false,
    });
  });

  it('keeps the bare colour string as-is (chapter 02 §2.6)', () => {
    assert.equal(mapLabel({ name: 'x', color: 'ff0000' }, ctx).color, 'ff0000');
  });

  it('builds the uid the chapter 02 §5.5 way', () => {
    assert.equal(githubLabelUid('a', 'b', 'wayfinder:task'), 'a/b#labels/wayfinder%3Atask');
  });
});
