import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapReadme, type GiteeReadmeDto } from '../../../../src/mapping/gitee/map-readme.js';

test('mapReadme maps the Gitee readme content object', () => {
  const dto: GiteeReadmeDto = {
    content: 'IyBEZW1vCg==',
    encoding: 'base64',
    html_url: 'https://gitee.com/gitee-org/demo-project/blob/main/README.md',
    name: 'README.md',
    path: 'README.md',
    sha: 'abc123',
  };
  assert.deepEqual(mapReadme(dto), {
    content: 'IyBEZW1vCg==',
    encoding: 'base64',
    htmlUrl: 'https://gitee.com/gitee-org/demo-project/blob/main/README.md',
    name: 'README.md',
    path: 'README.md',
    sha: 'abc123',
  });
});

test('mapReadme handles missing/null fields and unknown encodings without fabricating values', () => {
  assert.deepEqual(mapReadme({}), {
    content: '',
    encoding: 'base64',
    htmlUrl: '',
    name: '',
    path: '',
    sha: '',
  });
  assert.equal(mapReadme({ content: null, encoding: 'none' }).encoding, 'none');
  assert.equal(mapReadme({ content: null, encoding: 'weird' }).encoding, 'base64');
});
