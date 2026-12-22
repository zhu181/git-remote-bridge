import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  giteaLabelUid,
  mapLabel,
  normalizeGiteaColor,
  resolveGiteaLabels,
  synthesizeGiteaLabel,
  type GiteaLabelDto,
} from '../../../../src/mapping/gitea/map-label.js';

const LABEL: GiteaLabelDto = {
  id: 101,
  name: 'bug',
  color: '#D73A4A',
  description: 'something is broken',
};

test('mapLabel maps Gitea/Forgejo labels with a bare uppercase colour and no default flag', () => {
  assert.deepEqual(mapLabel(LABEL, 'octo-org/demo-project'), {
    id: '101',
    uid: 'octo-org/demo-project#labels/bug',
    name: 'bug',
    color: 'D73A4A',
    description: 'something is broken',
    default: false,
  });
});

test('mapLabel tolerates null/missing fields and encodes names in uids', () => {
  assert.deepEqual(
    mapLabel({ id: null, name: '#good first issue', color: null }, 'octo-org/demo-project'),
    {
      id: 'good first issue',
      uid: 'octo-org/demo-project#labels/good%20first%20issue',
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
  assert.deepEqual(mapLabel({ id: 0, name: 'zero', color: '' }, 'a/b'), {
    id: '0',
    uid: 'a/b#labels/zero',
    name: 'zero',
    color: null,
    description: null,
    default: false,
  });
});

test('mapLabel ignores host-only label metadata (exclusive/is_archived/url)', () => {
  assert.deepEqual(
    mapLabel(
      {
        id: 103,
        name: 'good first issue',
        color: '#7057ff',
        description: '',
        exclusive: true,
        is_archived: true,
        url: 'https://gitea.example.invalid/api/v1/repos/octo-org/demo-project/labels/103',
      },
      'octo-org/demo-project',
    ),
    {
      id: '103',
      uid: 'octo-org/demo-project#labels/good%20first%20issue',
      name: 'good first issue',
      color: '7057FF',
      description: null,
      default: false,
    },
  );
});

test('normalizeGiteaColor and the label helpers normalize and synthesize labels', () => {
  assert.equal(normalizeGiteaColor('#D73A4A'), 'D73A4A');
  assert.equal(normalizeGiteaColor('d73a4a'), 'D73A4A');
  assert.equal(normalizeGiteaColor('##A2EEEF'), '#A2EEEF');
  assert.equal(normalizeGiteaColor(null), null);
  assert.equal(normalizeGiteaColor(undefined), null);
  assert.equal(normalizeGiteaColor(''), null);
  assert.equal(giteaLabelUid('a/b', 'needs triage'), 'a/b#labels/needs%20triage');
  assert.deepEqual(synthesizeGiteaLabel('a/b', '#bug'), {
    id: 'bug',
    uid: 'a/b#labels/bug',
    name: 'bug',
    color: null,
    description: null,
    default: false,
  });
  assert.deepEqual(
    resolveGiteaLabels(['bug', { id: 102, name: 'enhancement', color: 'A2EEEF' }], 'a/b').map(
      (label) => [label.name, label.id, label.color],
    ),
    [
      ['bug', 'bug', null],
      ['enhancement', '102', 'A2EEEF'],
    ],
  );
  assert.deepEqual(resolveGiteaLabels(null, 'a/b'), []);
  assert.deepEqual(resolveGiteaLabels(undefined, 'a/b'), []);
});
