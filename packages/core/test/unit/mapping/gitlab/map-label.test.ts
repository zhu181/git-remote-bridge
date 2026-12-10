import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapLabel,
  resolveGitLabLabels,
  stripHash,
  synthesizeLabel,
  type GitLabLabelDto,
} from '../../../../src/mapping/gitlab/map-label.js';

test('mapLabel strips the leading # of the color (spec 02 §5.5)', () => {
  const dto: GitLabLabelDto = {
    id: 11,
    name: 'bug',
    color: '#D73A4A',
    description: 'Something is broken',
  };
  assert.deepEqual(mapLabel(dto, 'acme/platform'), {
    id: '11',
    uid: 'acme/platform#labels/bug',
    name: 'bug',
    color: 'D73A4A',
    description: 'Something is broken',
    default: false,
  });
});

test('mapLabel URL-encodes the name in the uid and nulls empty fields', () => {
  const label = mapLabel(
    { id: 12, name: 'needs triage', color: null, description: '' },
    'acme/platform',
  );
  assert.equal(label.uid, 'acme/platform#labels/needs%20triage');
  assert.equal(label.color, null);
  assert.equal(label.description, null);
});

test('mapLabel uses the name as id when the host id is absent', () => {
  const label = mapLabel({ name: 'bug' }, 'acme/platform');
  assert.equal(label.id, 'bug');
});

test('mapLabel strips a leading # of the name', () => {
  assert.equal(mapLabel({ id: 1, name: '#bug' }, 'a/b').name, 'bug');
});

test('stripHash keeps bare colors and nulls empty ones', () => {
  assert.equal(stripHash('#aabbcc'), 'aabbcc');
  assert.equal(stripHash('aabbcc'), 'aabbcc');
  assert.equal(stripHash(null), null);
  assert.equal(stripHash(''), null);
});

test('synthesizeLabel yields a partial label (spec 02 §5.6)', () => {
  assert.deepEqual(synthesizeLabel('acme/platform', 'unlisted'), {
    id: 'unlisted',
    uid: 'acme/platform#labels/unlisted',
    name: 'unlisted',
    color: null,
    description: null,
    default: false,
  });
});

test('resolveGitLabLabels matches case-sensitively and synthesizes the rest', () => {
  const bug = mapLabel({ id: 11, name: 'bug', color: '#D73A4A' }, 'acme/platform');
  const index = new Map([['bug', bug]]);
  assert.deepEqual(resolveGitLabLabels(['bug', 'BUG', 'feature'], 'acme/platform', index), [
    bug,
    synthesizeLabel('acme/platform', 'BUG'),
    synthesizeLabel('acme/platform', 'feature'),
  ]);
});
