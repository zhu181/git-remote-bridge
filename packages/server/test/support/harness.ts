/**
 * The test harness of the server: it starts the server on the loopback interface with a
 * configuration built in the test and talks to it with the real `fetch`.
 */

// oxlint-disable-next-line no-restricted-imports -- the test drives the package under test.
import { startServer, type BridgeServer } from '../../src/index.js';
import type { BridgeConfig } from '@git-remote-bridge/core';

/** The real `fetch`, captured before any test replaces it with the recorded stub. */
const client = globalThis.fetch;

/** The caller token of the tests. */
export const TEST_TOKEN = 'test-token';

/** The GitHub token of the tests — it never leaves the process. */
export const HOST_TOKEN = 'test-token';

/** The configuration of the tests: two GitHub remotes. */
export function testConfig(): BridgeConfig {
  return {
    version: 1,
    defaultRemote: 'gh-main',
    remotes: {
      'gh-main': { host: 'github', account: 'octo', tokenEnv: 'GITHUB_TOKEN', tokenKind: 'pat' },
      'gh-alt': { host: 'github', account: 'alt', tokenEnv: 'GITHUB_TOKEN', tokenKind: 'pat' },
    },
  };
}

/** A running test server. */
export interface TestServer {
  readonly server: BridgeServer;
  readonly baseUrl: string;
  request(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      headers?: Record<string, string>;
      token?: string | null;
    },
  ): Promise<TestResponse>;
  close(): Promise<void>;
}

/** The response of a test request. */
export interface TestResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  json(): unknown;
}

/** Start the server on an ephemeral loopback port. */
export async function startTestServer(
  options: {
    config?: BridgeConfig;
    env?: Record<string, string | undefined>;
    tokens?: string[];
  } = {},
): Promise<TestServer> {
  const env: Record<string, string | undefined> = {
    GITHUB_TOKEN: HOST_TOKEN,
    // The compat facade answers on the `/v1` port in tests too — the dev fallback gate.
    GRB_COMPAT_INSECURE: '1',
    ...options.env,
  };
  const server = await startServer({
    host: '127.0.0.1',
    port: 0,
    config: options.config ?? testConfig(),
    env,
    ...(options.tokens === undefined ? { tokens: [TEST_TOKEN] } : { tokens: options.tokens }),
  });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  return {
    server,
    baseUrl,
    async request(method, path, requestOptions = {}) {
      const headers: Record<string, string> = { ...requestOptions.headers };
      const token = requestOptions.token === undefined ? TEST_TOKEN : requestOptions.token;
      if (token !== null) headers['Authorization'] = `Bearer ${token}`;
      let body: string | undefined;
      if (requestOptions.body !== undefined) {
        body =
          typeof requestOptions.body === 'string'
            ? requestOptions.body
            : JSON.stringify(requestOptions.body);
        headers['Content-Type'] = 'application/json';
      }
      const response = await client(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
      });
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        text,
        json(): unknown {
          return text.length === 0 ? undefined : JSON.parse(text);
        },
      };
    },
    close: () => server.close(),
  };
}
