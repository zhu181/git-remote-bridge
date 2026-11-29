// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  createFakeClock,
  createHttpResponse,
  GITHUB_PROFILE,
  GITLAB_PROFILE,
  parseRateLimit,
  RateLimitTracker,
} from '../../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the GitHub rate-limit headers are parsed — spec chapter 05 §6.2', () => {
  const parsed = parseRateLimit(
    {
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4999',
      'x-ratelimit-reset': '1700000000',
      'x-ratelimit-used': '1',
      'x-ratelimit-resource': 'core',
    },
    GITHUB_PROFILE,
  );
  assert.equal(parsed?.limit, 5000);
  assert.equal(parsed?.remaining, 4999);
  assert.equal(parsed?.used, 1);
  assert.equal(parsed?.resource, 'core');
  // The reset header is epoch seconds; the parser reports milliseconds.
  assert.equal(parsed?.resetAt, 1_700_000_000_000);
  assert.equal(parsed?.exhausted, false);
});

test('the GitLab rate-limit headers are parsed — spec chapter 05 §6.2', () => {
  const parsed = parseRateLimit(
    {
      'ratelimit-limit': '600',
      'ratelimit-remaining': '0',
      'ratelimit-reset': '1700000000',
      'ratelimit-reset-time': '2023-11-14T22:13:20Z',
      'ratelimit-observed': '2023-11-14T22:03:20Z',
      'ratelimit-resource': 'projects',
    },
    GITLAB_PROFILE,
  );
  assert.equal(parsed?.limit, 600);
  assert.equal(parsed?.remaining, 0);
  assert.equal(parsed?.resource, 'projects');
  assert.equal(parsed?.resetAt, 1_700_000_000_000);
  assert.equal(parsed?.exhausted, true);
});

test('the GitLab reset-time header is the fallback of the reset header', () => {
  const parsed = parseRateLimit({ 'ratelimit-reset-time': '2023-11-14T22:13:20Z' }, GITLAB_PROFILE);
  assert.equal(parsed?.resetAt, Date.parse('2023-11-14T22:13:20Z'));
});

test('the header names are matched case-insensitively — spec chapter 05 §6.2', () => {
  const parsed = parseRateLimit(
    { 'X-RateLimit-Remaining': '10', 'X-RateLimit-Limit': '100' },
    GITHUB_PROFILE,
  );
  assert.equal(parsed?.limit, 100);
  assert.equal(parsed?.remaining, 10);
});

test('a response without rate-limit headers reports nothing — spec chapter 05 §6.2', () => {
  assert.equal(parseRateLimit({ 'content-type': 'application/json' }, GITHUB_PROFILE), undefined);
});

test('the tracker folds the headers of every response into one state', () => {
  const clock = createFakeClock(1_000);
  const tracker = new RateLimitTracker(GITHUB_PROFILE, clock);
  tracker.observe(
    createHttpResponse({
      status: 200,
      headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '59' },
    }),
  );
  assert.equal(tracker.state.limit, 60);
  assert.equal(tracker.state.remaining, 59);
  assert.equal(tracker.state.exhausted, false);
  assert.equal(tracker.state.host, 'github');
});

test('the tracker leaves the state untouched when no header is present — spec chapter 05 §6.1', () => {
  const clock = createFakeClock(1_000);
  const tracker = new RateLimitTracker(GITHUB_PROFILE, clock);
  tracker.observe(
    createHttpResponse({
      status: 200,
      headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '10' },
    }),
  );
  clock.advance(5_000);
  tracker.observe(createHttpResponse({ status: 200, headers: {} }));
  assert.equal(tracker.state.limit, 60);
  assert.equal(tracker.state.remaining, 10);
  assert.equal(tracker.state.observedAt, 6_000);
});

test('an exhausted quota reports the time until the window resets — spec chapter 05 §6.1', () => {
  const clock = createFakeClock(1_000);
  const tracker = new RateLimitTracker(GITHUB_PROFILE, clock);
  tracker.observe(
    createHttpResponse({
      status: 429,
      headers: {
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '60',
      },
    }),
  );
  assert.equal(tracker.state.exhausted, true);
  assert.equal(tracker.msUntilReset(), 59_000);
});

test('an exhausted quota without a reset header never waits — spec chapter 05 §6.1', () => {
  const clock = createFakeClock(1_000);
  const tracker = new RateLimitTracker(GITHUB_PROFILE, clock);
  tracker.observe(
    createHttpResponse({
      status: 200,
      headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0' },
    }),
  );
  assert.equal(tracker.state.exhausted, true);
  assert.equal(tracker.msUntilReset(), 0);
});
