// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  MAX_BODY_CHARS,
  REDACTED,
  redactBody,
  redactHeaders,
  redactQueryString,
  redactUrl,
  truncate,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the auth headers are redacted — spec chapter 05 §9.3', () => {
  const headers = redactHeaders({
    authorization: 'Bearer ghs_secret',
    'private-token': 'glpat-secret',
    'job-token': 'gljob-secret',
    'x-api-key': 'key-secret',
    cookie: 'session=secret',
    accept: 'application/json',
  });
  assert.equal(headers['authorization'], REDACTED);
  assert.equal(headers['private-token'], REDACTED);
  assert.equal(headers['job-token'], REDACTED);
  assert.equal(headers['x-api-key'], REDACTED);
  assert.equal(headers['cookie'], REDACTED);
  assert.equal(headers['accept'], 'application/json');
});

test('the secret query parameters are redacted — spec chapter 05 §9.3', () => {
  assert.equal(
    redactQueryString('access_token=secret&state=ok'),
    `access_token=${REDACTED}&state=ok`,
  );
  assert.equal(redactQueryString('client_secret=secret'), `client_secret=${REDACTED}`);
  assert.equal(redactQueryString('per_page=10'), 'per_page=10');
});

test('the URL of an error carries a redacted query — spec chapter 05 §9.3', () => {
  const url = redactUrl('https://api.github.com/repos/o/r?access_token=secret&page=2&page=2');
  assert.equal(url.includes('secret&page=2&page=2'), false);
  assert.equal(url.includes(`access_token=${REDACTED}`), true);
  assert.equal(url.includes('page=2'), true);
});

test('the secret body fields are redacted — spec chapter 05 §9.3', () => {
  const body = redactBody({
    token: 'secret',
    name: 'issue',
    nested: { password: 'secret', title: 'keep' },
    items: [{ client_secret: 'secret', id: 1 }],
  }) as Record<string, unknown>;
  assert.equal(body['token'], REDACTED);
  assert.equal(body['name'], 'issue');
  const nested = body['nested'] as Record<string, unknown>;
  assert.equal(nested['password'], REDACTED);
  assert.equal(nested['title'], 'keep');
  const items = body['items'] as Array<Record<string, unknown>>;
  assert.equal(items[0]?.['client_secret'], REDACTED);
  assert.equal(items[0]?.['id'], 1);
});

test('a body that is not an object is left alone — spec chapter 05 §9.3', () => {
  assert.equal(redactBody('plain text'), 'plain text');
});

test('a long body is truncated to 2048 characters — spec chapter 05 §8.4', () => {
  const text = 'x'.repeat(5000);
  assert.equal(truncate(text).length, MAX_BODY_CHARS);
  assert.equal(truncate('short').length, 5);
});
