// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { GITHUB_PROFILE, GITLAB_PROFILE } from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the GitHub profile carries the values of spec chapter 05 §3.1', () => {
  assert.deepEqual(GITHUB_PROFILE, {
    id: 'github',
    apiBaseUrl: 'https://api.github.com',
    webBaseUrl: 'https://github.com',
    userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
    acceptHeader: 'application/vnd.github+json',
    apiVersionHeader: { name: 'X-GitHub-Api-Version', value: '2022-11-28' },
    apiPathTemplate: '',
    apiVersion: '',
    auth: {
      pat: { type: 'header', name: 'Authorization', format: 'token' },
      'fine-grained': { type: 'header', name: 'Authorization', format: 'bearer' },
      oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
      installation: { type: 'header', name: 'Authorization', format: 'bearer' },
    },
    rateLimitStrategy: 'flat',
    rateLimitHeaders: {
      limit: 'x-ratelimit-limit',
      remaining: 'x-ratelimit-remaining',
      reset: 'x-ratelimit-reset',
      used: 'x-ratelimit-used',
      resource: 'x-ratelimit-resource',
      retryAfter: 'retry-after',
    },
    requestIdHeaders: ['x-github-request-id'],
    idempotencyHeader: 'Idempotency-Key',
  });
});

test('the GitLab profile carries the values of spec chapter 05 §3.2', () => {
  assert.deepEqual(GITLAB_PROFILE, {
    id: 'gitlab',
    apiBaseUrl: 'https://gitlab.com/api/v4',
    webBaseUrl: 'https://gitlab.com',
    userAgent: 'git-remote-bridge/0.1 (+https://github.com/zhu181/git-remote-bridge)',
    acceptHeader: 'application/json',
    apiPathTemplate: '/api/{v}',
    apiVersion: 'v4',
    auth: {
      pat: { type: 'header', name: 'PRIVATE-TOKEN', format: 'raw' },
      oauth: { type: 'header', name: 'Authorization', format: 'bearer' },
      job: { type: 'header', name: 'job-token', format: 'raw' },
    },
    rateLimitStrategy: 'flat',
    rateLimitHeaders: {
      limit: 'ratelimit-limit',
      remaining: 'ratelimit-remaining',
      reset: 'ratelimit-reset',
      resetTime: 'ratelimit-reset-time',
      observed: 'ratelimit-observed',
      resource: 'ratelimit-resource',
      retryAfter: 'retry-after',
    },
    requestIdHeaders: ['x-request-id'],
    idempotencyHeader: 'Idempotency-Key',
  });
});

test('both hosts report their rate limits with one header per value', () => {
  assert.equal(GITHUB_PROFILE.rateLimitStrategy, 'flat');
  assert.equal(GITLAB_PROFILE.rateLimitStrategy, 'flat');
});

test('the base URLs carry no trailing slash', () => {
  assert.equal(GITHUB_PROFILE.apiBaseUrl.endsWith('/'), false);
  assert.equal(GITLAB_PROFILE.apiBaseUrl.endsWith('/'), false);
});
