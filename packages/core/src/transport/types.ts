/**
 * The wire-level types of the transport — spec chapter 05 §5.
 *
 * The transport knows bytes and headers only: it never sees a `Repo`, a `PullRequest` or an
 * `Issue` (spec chapter 05 §1, invariant I1).
 */

/** The HTTP methods a canonical request may use — spec chapter 05 §5. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

/** The query values a canonical request may carry — spec chapter 05 §5. */
export type QueryValue = string | number | boolean | undefined | null;

/** The explicit body encoding of a request — spec chapter 05 §5.2. */
export type RequestEncoding = 'json' | 'form';

/**
 * A canonical request — spec chapter 05 §5.
 *
 * `path` is relative to the host profile's `apiBaseUrl`, e.g. `/repos/o/r/pulls`.
 */
export interface HttpRequest {
  method: HttpMethod;
  /** Path relative to `profile.apiBaseUrl`, e.g. '/repos/o/r/pulls'. */
  path: string;
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  /** Already-serialized body. */
  body?: string | Uint8Array;
  /**
   * Explicit encoding of the request body. Defaults to `json` for existing callers; `form`
   * serializes {@link form} with `URLSearchParams` and sends `application/x-www-form-urlencoded`.
   */
  encoding?: RequestEncoding;
  /** Form fields for a form-encoded request. */
  form?: Record<string, QueryValue>;
  /** Per-request override of the host default. */
  timeoutMs?: number;
  /** Set to make a non-idempotent method safe to retry. */
  idempotencyKey?: string;
  /** Advisory label used in logs and error messages. */
  operation?: string;
}

/**
 * A host response — spec chapter 05 §5.
 *
 * `headers` carries lower-cased names and joined values.
 */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  /** Host request id, when the host sent one. */
  requestId?: string;
  /** Number of attempts that produced this response (1 = no retry). */
  attempts: number;
  /** Parse the body as JSON; throws `TransportError{kind:'malformed'}` on failure. */
  json<T = unknown>(): T;
}

/**
 * The injected clock — spec chapter 05 §5 and §11.5.
 *
 * Time and randomness are injected so that every retry decision is deterministic in tests.
 */
export interface Clock {
  /** Epoch milliseconds. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

/**
 * The logger contract — spec chapter 05 §5 and §9.
 */
export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/**
 * A fake clock for tests — spec chapter 05 §11.5.
 *
 * `sleep` resolves immediately and moves `now()` forward; the sleep durations are recorded in
 * `sleeps` so a test can assert the exact backoff sequence.
 */
export interface FakeClock extends Clock {
  /** Every sleep duration, in call order. */
  readonly sleeps: number[];
  /** Move the clock forward without sleeping. */
  advance(ms: number): void;
}

/**
 * Create a fake clock — spec chapter 05 §11.5.
 */
export function createFakeClock(startMs = 0): FakeClock {
  let current = startMs;
  const sleeps: number[] = [];
  return {
    sleeps,
    now(): number {
      return current;
    },
    async sleep(ms: number): Promise<void> {
      sleeps.push(ms);
      current += ms;
      return Promise.resolve();
    },
    advance(ms: number): void {
      current += ms;
    },
  };
}

/**
 * Create a seeded RNG (mulberry32) — spec chapter 05 §11.5.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The system clock — the default of every transport that is not given one. */
export const systemClock: Clock = {
  now(): number {
    return Date.now();
  },
  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  },
};
