import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  gitcodeLabelUid,
  mapLabel,
  normalizeGitCodeColor,
  resolveGitCodeLabels,
  synthesizeGitCodeLabel,
  type GitCodeLabelDto,
} from '../../../../src/mapping/gitcode/map-label.js';

test('mapLabel maps GitCode labels with null description/false default and bare color', () => {
  assert.deepEqual(mapLabel({ id: 701, name: 'bug', color: '#ff0000' }, 'octo-org/demo-project'), {
    id: '701',
    uid: 'octo-org/demo-project#labels/bug',
    name: 'bug',
    color: 'FF0000',
    description: null,
    default: false,
  });
});

test('mapLabel normalizes short colors, strips leading hashes and encodes names', () => {
  assert.deepEqual(
    mapLabel({ id: null, name: '#good first issue', color: 'f0a' }, 'octo-org/demo-project'),
    {
      id: 'good first issue',
      uid: 'octo-org/demo-project#labels/good%20first%20issue',
      name: 'good first issue',
      color: 'FF00AA',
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

test('mapLabel ignores non-canonical description/default fields and expires host-only fields', () => {
  const anomalous: GitCodeLabelDto = {
    id: 0,
    name: 'enterprise-label',
    color: ' #00a86b ',
    description: 'not representable',
    default: true,
    url: 'https://gitcode.example.invalid/api/v5/labels/enterprise-label',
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

test('normalizeGitCodeColor accepts only full hex colors', () => {
  assert.equal(normalizeGitCodeColor('#ff0000'), 'FF0000');
  assert.equal(normalizeGitCodeColor('0f0'), '00FF00');
  assert.equal(normalizeGitCodeColor(' #00a86b '), '00A86B');
  assert.equal(normalizeGitCodeColor(null), null);
  assert.equal(normalizeGitCodeColor(undefined), null);
  assert.equal(normalizeGitCodeColor(''), null);
  assert.equal(normalizeGitCodeColor('red'), null);
  assert.equal(normalizeGitCodeColor('12345'), null);
  assert.equal(normalizeGitCodeColor('#1234567'), null);
});

test('label helpers synthesize names and resolve mixed label payloads', () => {
  assert.equal(gitcodeLabelUid('a/b', 'needs triage'), 'a/b#labels/needs%20triage');
  assert.deepEqual(synthesizeGitCodeLabel('a/b', '#bug'), {
    id: 'bug',
    uid: 'a/b#labels/bug',
    name: 'bug',
    color: null,
    description: null,
    default: false,
  });
  assert.deepEqual(
    resolveGitCodeLabels(['bug', { id: 702, name: 'docs', color: '00A86B' }], 'a/b').map(
      (label) => [label.name, label.id, label.color],
    ),
    [
      ['bug', 'bug', null],
      ['docs', '702', '00A86B'],
    ],
  );
  assert.deepEqual(resolveGitCodeLabels(null, 'a/b'), []);
});
