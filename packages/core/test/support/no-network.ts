/**
 * The no-network guard — spec chapter 06 §9 (the adapter tests replay recorded
 * exchanges; they never reach a host).
 *
 * The guard replaces the global `fetch` with a stub that fails the test that
 * called it. A test that tries to reach the network therefore fails loudly
 * instead of hanging or silently succeeding.
 */

type FetchLike = typeof globalThis.fetch;

/** The message the guard reports when a test reaches for the network. */
export const NO_NETWORK_MESSAGE =
  'the test suite must not use the network — replay a recorded exchange instead';

/**
 * Install the guard; the returned function removes it again.
 */
export function installNoNetworkGuard(): () => void {
  const original: FetchLike = globalThis.fetch;
  const stub = ((): never => {
    throw new Error(NO_NETWORK_MESSAGE);
  }) as unknown as FetchLike;
  globalThis.fetch = stub;
  return () => {
    globalThis.fetch = original;
  };
}

/**
 * Assert that the guard is in place — the guard is installed once per test
 * file, so a test may check that it did not remove it by accident.
 */
export function assertNoNetworkGuard(): void {
  if (globalThis.fetch.name !== 'stub') {
    throw new Error('the no-network guard is not installed');
  }
}
