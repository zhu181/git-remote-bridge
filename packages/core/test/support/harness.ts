/**
 * Test support for the adapter and contract suites — spec chapter 06 §9.
 *
 * Every test in this corpus replays a recorded exchange through `RecordedTransport`; the
 * harness never opens a socket. `installNoNetworkGuard()` makes that guarantee explicit by
 * replacing `globalThis.fetch` with a throwing stub.
 */
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  ADAPTERS,
  AuthTransport,
  HOST_PROFILES,
  PolicyTransport,
  RecordedTransport,
  TransportError,
  createFakeClock,
  profileFor,
  type AdapterFactory,
  type FakeClock,
  type HostId,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type Provider,
  type RateLimitState,
  type RecordedExchange,
  type ResolvedRemote,
} from '../../src/index.js';

import { loadExchanges } from './fixture-loader.js';
import { OWNER, REPO, USER } from './identities.js';

/**
 * The adapter fixture corpus records one host response per exchange. A lone 429 replay has no
 * second exchange to answer the bounded backoff retry required by spec chapter 05 §5, so the
 * adapter harness keeps 429 single-shot; `PolicyTransport` unit tests cover the retry itself.
 */
const RECORDED_RETRY = {
  maxAttempts: 4,
  retryStatusCodes: [408, 425, 500, 502, 503, 504],
};

/** The repository every fixture of the corpus records. */
export const REPOSITORY = `${OWNER}/${REPO}`;

/** The issue and pull-request numbers the fixtures record. */
export const ISSUE_NUMBER = 42;
export const PULL_REQUEST_NUMBER = 41;

export interface HarnessOptions {
  /** Allow the destructive operations (merge, delete) — spec chapter 06 §10. */
  allowDestructive?: boolean;
  /** Ask the adapter to attach the raw host payload — spec chapter 06 §9.1. */
  includeRaw?: boolean;
  /** Override the registered adapter factory (mapping-unit-test escape hatch). */
  adapter?: AdapterFactory;
}

/**
 * The remote every adapter is built with. The token is synthetic and never leaves the process.
 */
export function remoteFor(host: HostId): ResolvedRemote {
  return {
    name: `${host}-main`,
    host,
    account: OWNER,
    credential: { host, token: 'synthetic-token', kind: 'pat' },
    apiBaseUrl: HOST_PROFILES[host].apiBaseUrl,
    apiVersion: host === 'github' ? '' : HOST_PROFILES[host].apiVersion,
  };
}

/** The adapter factory registered for a host, if an adapter slice has installed one. */
export function adapterFactoryFor(host: HostId): AdapterFactory | undefined {
  return ADAPTERS[host];
}

/** Whether the host's real adapter has been registered (S5–S9 install them). */
export function isHostAdapterAvailable(host: HostId): boolean {
  return ADAPTERS[host] !== undefined;
}

/**
 * Translate the socket errors the recorder produced into the transport error kinds of the error
 * taxonomy: a recorded `ETIMEDOUT` is a timeout, everything else stays a network error.
 */
class ErrorKindTransport implements HttpTransport {
  constructor(private readonly inner: HttpTransport) {}

  async request(request: HttpRequest): Promise<HttpResponse> {
    try {
      return await this.inner.request(request);
    } catch (error) {
      if (error instanceof TransportError && error.socketCode === 'ETIMEDOUT') {
        throw new TransportError({
          kind: 'timeout',
          host: error.host,
          message: error.message,
          code: error.code,
          socketCode: error.socketCode,
          method: error.method,
          url: error.url,
          attempts: error.attempts,
          timeoutMs: 30_000,
        });
      }
      throw error;
    }
  }

  rateLimit(): RateLimitState {
    return this.inner.rateLimit();
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}

export interface ScenarioHarness {
  /** The provider under test. */
  provider: Provider;
  /** The requests the provider issued, one entry per attempt. */
  calls: HttpRequest[];
  /** The recorded exchanges the transport replays. */
  exchanges: RecordedExchange[];
  /** The fake clock the transport uses for its backoff. */
  clock: FakeClock;
}

interface TransportStack {
  remote: ResolvedRemote;
  clock: FakeClock;
  recorded: RecordedTransport;
  transport: PolicyTransport;
  adapterFactory: AdapterFactory;
}

function buildTransportStack(
  host: HostId,
  exchanges: RecordedExchange[],
  options: HarnessOptions,
): TransportStack {
  const adapterFactory = options.adapter ?? ADAPTERS[host];
  if (adapterFactory === undefined) {
    throw new Error(
      `the ${host} adapter is not registered yet; register it with registerAdapter()`,
    );
  }
  const remote = remoteFor(host);
  const profile = profileFor(remote);
  const recorded = new RecordedTransport(exchanges, { host });
  const clock = createFakeClock();
  const auth = new AuthTransport(recorded, { profile, credential: remote.credential });
  const transport = new PolicyTransport(new ErrorKindTransport(auth), {
    profile,
    credential: remote.credential,
    clock,
    retry: RECORDED_RETRY,
  });
  return { remote, clock, recorded, transport, adapterFactory };
}

function buildProvider(
  host: HostId,
  exchanges: RecordedExchange[],
  options: HarnessOptions,
): ScenarioHarness {
  const stack = buildTransportStack(host, exchanges, options);
  const adapterOptions = {
    ...(options.allowDestructive === undefined
      ? {}
      : { allowDestructive: options.allowDestructive }),
    ...(options.includeRaw === undefined ? {} : { includeRaw: options.includeRaw }),
  };
  const provider = stack.adapterFactory.create(stack.remote, stack.transport, adapterOptions);
  return {
    provider,
    calls: stack.recorded.calls,
    exchanges,
    clock: stack.clock,
  };
}

/**
 * Build the provider of a host for one recorded scenario.
 *
 * The transport stack is `RecordedTransport` → `ErrorKindTransport` → `PolicyTransport`: the
 * recorded exchanges answer every request, the policy layer applies the retry budget of the
 * transport (spec chapter 05 §8) without waiting in real time.
 */
export function buildScenarioHarness(
  host: HostId,
  scenario: string,
  options: HarnessOptions = {},
): ScenarioHarness {
  const exchanges = loadExchanges(host, scenario);
  return buildProvider(host, exchanges, options);
}

/** The provider of a host for one recorded scenario. */
export function providerFor(
  host: HostId,
  scenario: string,
  options: HarnessOptions = {},
): Provider {
  return buildScenarioHarness(host, scenario, options).provider;
}

/**
 * Build the provider of a host for a hand-written list of exchanges.
 *
 * The empty list is the interesting one: a request without a recorded exchange must fail with
 * ENOMATCH instead of passing silently (spec chapter 06 §7.6).
 */
export function buildHarnessWithExchanges(
  host: HostId,
  exchanges: RecordedExchange[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildProvider(host, exchanges, options);
}

/**
 * Build the provider of a host for the exchanges of several scenarios, in order.
 *
 * Pagination tests replay page 1 and page 2 through one transport: the first exchange answers
 * the first request, the second one the cursor request that follows it.
 */
export function buildScenarioChain(
  host: HostId,
  scenarios: string[],
  options: HarnessOptions = {},
): ScenarioHarness {
  return buildHarnessWithExchanges(
    host,
    scenarios.flatMap((scenario) => exchangesFor(host, scenario)),
    options,
  );
}

/**
 * The recorded exchanges of a scenario — used by the tests that assert the request shape.
 */
export function exchangesFor(host: HostId, scenario: string): RecordedExchange[] {
  return loadExchanges(host, scenario);
}

/** The synthetic user the fixtures record. */
export const FIXTURE_USER = USER;

/**
 * The already-serialized body of a recorded request, decoded — spec chapter 06 §9.1 asserts the
 * request shape, which includes the body the adapter sent.
 */
export function bodyOf(call: { body?: string | Uint8Array } | undefined): unknown {
  if (call?.body === undefined) return undefined;
  const text = typeof call.body === 'string' ? call.body : new TextDecoder().decode(call.body);
  if (text === '') return undefined;
  return JSON.parse(text);
}
