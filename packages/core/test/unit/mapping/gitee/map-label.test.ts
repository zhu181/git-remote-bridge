import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  giteeLabelUid,
  mapLabel,
  normalizeGiteeColor,
  resolveGiteeLabels,
  synthesizeGiteeLabel,
  type GiteeLabelDto,
} from '../../../../src/mapping/gitee/map-label.js';

const LABEL: GiteeLabelDto = {
  id: 701,
  name: 'bug',
  color: '#ff0000',
};

test('mapLabel maps Gitee labels with null description/false default and normalized color', () => {
  assert.deepEqual(mapLabel(LABEL, 'gitee-org/demo-project'), {
    id: '701',
    uid: 'gitee-org/demo-project#labels/bug',
    name: 'bug',
    color: 'FF0000',
    description: null,
    default: false,
  });
});

test('mapLabel tolerates null/missing fields and encodes names in uids', () => {
  assert.deepEqual(
    mapLabel({ id: null, name: '#good first issue', color: null }, 'gitee-org/demo-project'),
    {
      id: 'good first issue',
      uid: 'gitee-org/demo-project#labels/good%20first%20issue',
      name: 'good first issue',
      color: null,
      description: null,
      default: false,
    },
  );
  assert.deepEqual(mapLabel({}, 'a/b'), {
    id: '',
    uid: 'a/b#labels/',
    name: '',
    color: null,
    description: null,
    default: false,
  });
});

test('mapLabel ignores extra enterprise label fields (url/repository_id) and non-host metadata', () => {
  const anomalous: GiteeLabelDto = {
    id: 0,
    name: 'enterprise-label',
    color: '00a86b',
    description: 'not provided by Gitee',
    default: true,
    url: 'https://tenant.example.invalid/api/v5/enterprise/labels/enterprise-label',
    repository_id: 99,
  };
  assert.deepEqual(mapLabel(anomalous, 'team/project'), {
    id: '0',
    uid: 'team/project#labels/enterprise-label',
    name: 'enterprise-label',
    color: '00A86B',
    description: null,
    default: false,
  });
});

test('normalizeGiteeColor and label helpers normalize and synthesize labels', () => {
  assert.equal(normalizeGiteeColor('#ff0000'), 'FF0000');
  assert.equal(normalizeGiteeColor(' 00A86B'), ' 00A86B');
  assert.equal(normalizeGiteeColor(null), null);
  assert.equal(normalizeGiteeColor(''), null);
  assert.equal(giteeLabelUid('a/b', 'needs triage'), 'a/b#labels/needs%20triage');
  assert.deepEqual(synthesizeGiteeLabel('a/b', '#bug'), {
    id: 'bug',
    uid: 'a/b#labels/bug',
    name: 'bug',
    color: null,
    description: null,
    default: false,
  });
  assert.deepEqual(
    resolveGiteeLabels(['bug', { id: 702, name: 'docs', color: '00A86B' }], 'a/b').map((label) => [
      label.name,
      label.id,
      label.color,
    ]),
    [
      ['bug', 'bug', null],
      ['docs', '702', '00A86B'],
    ],
  );
  assert.deepEqual(resolveGiteeLabels(null, 'a/b'), []);
});
