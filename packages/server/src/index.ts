/**
 * The HTTP server of the bridge — spec chapter 08.
 *
 * The server holds no domain logic: it authenticates the caller, selects the remote, gates the
 * destructive operations, serialises the canonical model and delegates to the Provider.
 */

import { randomUUID } from 'node:crypto';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { fileURLToPath } from 'node:url';

import {
  discoverConfigPath,
  loadConfig,
  providerFor,
  type BridgeConfig,
  type Provider,
  type ResolvedRemote,
} from '@git-remote-bridge/core';

import {
  authenticate,
  isLoopback,
  parseTokens,
  WWW_AUTHENTICATE,
  type CallerAuth,
} from './auth.js';
import { handleCompatRequest, isCompatRequest } from './compat/index.js';
import {
  compatPortOf,
  createCompatTlsServer,
  loadCompatCerts,
  type CompatCertEntry,
} from './compat/tls.js';
import { renderError, serverErrors } from './errors.js';
import { allowsDestructive, destructiveGateError } from './destructive-policy.js';
import { matchRoute } from './routes/index.js';
import type { RequestContext, RouteResult, ServerSettings } from './routes/types.js';
import { JSON_CONTENT_TYPE, serializeBody } from './serialize.js';
import { readBody } from './request-body.js';
import { resolveRequestRemote } from './remote-selection.js';

/** The default bind address — chapter 08 §2. */
export const DEFAULT_HOST = '127.0.0.1';
/** The default port — chapter 08 §2. */
export const DEFAULT_PORT = 8787;
/** The API version the server speaks — chapter 08 §2. */
export const API_VERSION = '1';

/** The options of the server. */
export interface ServerOptions {
  /** The bind address; `GRB_SERVER_HOST`. */
  readonly host?: string;
  /** The port; `GRB_SERVER_PORT`. */
  readonly port?: number;
  /** The path of the configuration file; `GRB_CONFIG`. */
  readonly configPath?: string;
  /** A configuration given by the caller; overrides the file. */
  readonly config?: BridgeConfig;
  /** The environment the server reads; defaults to `process.env`. */
  readonly env?: Record<string, string | undefined>;
  /** The accepted caller tokens; `GRB_SERVER_TOKENS`. */
  readonly tokens?: readonly string[];
  /** The allow-list of remotes; `GRB_SERVER_REMOTES`. */
  readonly allowedRemotes?: readonly string[];
  /** The transport timeout; `GRB_SERVER_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
  /** The TLS port of the compat facade; `GRB_COMPAT_PORT` (default 443) — chapter 11 §3. */
  readonly compatPort?: number;
}

/** A running server. */
export interface BridgeServer {
  readonly host: string;
  readonly port: number;
  /** The address the server listens on. */
  readonly url: string;
  /** The TLS facade bind, when compat certificates are provisioned — chapter 11 §3. */
  readonly compat?: {
    readonly host: string;
    readonly port: number;
    readonly url: string;
  };
  listen(): Promise<void>;
  close(): Promise<void>;
}

/** The state the request handler works on. */
interface ServerState {
  readonly settings: ServerSettings;
  readonly auth: CallerAuth;
  readonly env: Record<string, string | undefined>;
  /** True when the compat dispatch may also answer on the `/v1` port (`GRB_COMPAT_INSECURE=1`). */
  readonly compatInsecure: boolean;
}

/** The value of an environment variable, when it is set and not empty. */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name];
  if (value === undefined || value.length === 0) return undefined;
  return value;
}

/** The settings of the server, built from the options and the environment. */
function buildSettings(options: ServerOptions): {
  settings: ServerSettings;
  env: Record<string, string | undefined>;
} {
  const env = options.env ?? process.env;
  const config =
    options.config ??
    loadConfig({
      ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
      env,
    });
  const remoteNames = Object.keys(config.remotes);
  const allowList = options.allowedRemotes ?? parseTokens(envValue(env, 'GRB_SERVER_REMOTES'));
  const timeout = options.timeoutMs ?? numberEnv(env, 'GRB_SERVER_TIMEOUT_MS');
  const settings: ServerSettings = {
    config,
    remoteNames,
    defaultRemote: config.defaultRemote,
    allowedRemotes: allowList,
    timeoutMs: timeout,
  };
  return { settings, env };
}

/** The value of an environment variable as a number, when it is a number. */
function numberEnv(env: Record<string, string | undefined>, name: string): number | undefined {
  const raw = envValue(env, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

/** True when the request asks for the raw host payloads — chapter 08 §3.2. */
function includeRawOf(query: URLSearchParams, body: Record<string, unknown> | undefined): boolean {
  if (query.get('includeRaw') === 'true') return true;
  return body?.['includeRaw'] === true;
}

/** Write a response — chapter 08 §6.1. */
function respond(
  res: ServerResponse,
  requestId: string,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const common: Record<string, string> = {
    'X-GitRemote-Request-Id': requestId,
    'X-GitRemote-Api-Version': API_VERSION,
  };
  if (status === 204 || body === undefined) {
    res.writeHead(status, { ...common, ...headers });
    res.end();
    return;
  }
  const text = serializeBody(body);
  res.writeHead(status, { ...common, 'Content-Type': JSON_CONTENT_TYPE, ...headers });
  res.end(text);
}

/** Write an error response — chapter 08 §8. */
function respondError(
  res: ServerResponse,
  requestId: string,
  error: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const rendered = renderError(error, requestId, extraHeaders);
  respond(res, requestId, rendered.status, rendered.body, { ...rendered.headers });
}

/** Handle one request — chapter 08 §4–§8, plus the facade of chapter 11. */
async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  state: ServerState,
): Promise<void> {
  const requestId = randomUUID();
  try {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host ?? DEFAULT_HOST}`);
    } catch (error) {
      // Restore the prior `/v1` behavior — an unparseable URL is answered by the auth check
      // first: no credentials ⇒ 401, credentials ⇒ 500 (the request is genuinely malformed).
      const authError = authenticate(req.headers['authorization'], state.auth);
      if (authError !== undefined) {
        respondError(res, requestId, authError, { 'WWW-Authenticate': WWW_AUTHENTICATE });
        return;
      }
      throw error;
    }
    const method = (req.method ?? 'GET').toUpperCase();

    // The compatibility facade of chapter 11 lives on its own loopback TLS bind (chapter 11
    // §3). On the `/v1` port it answers only as the explicitly gated dev fallback
    // (`GRB_COMPAT_INSECURE=1`) — never by default.
    if (isCompatRequest(url.pathname)) {
      if (!state.compatInsecure) {
        throw serverErrors.noSuchRoute();
      }
      await handleCompatRequest(req, res, {
        state,
        requestId,
        allowDestructive: allowsDestructive(req.headers),
      });
      return;
    }

    const authError = authenticate(req.headers['authorization'], state.auth);
    if (authError !== undefined) {
      respondError(res, requestId, authError, { 'WWW-Authenticate': WWW_AUTHENTICATE });
      return;
    }

    const match = matchRoute(method, url.pathname);
    if (!match.ok) {
      if (match.allowed.length > 0) {
        respondError(res, requestId, serverErrors.methodNotAllowed(match.allowed.join(', ')));
      } else {
        respondError(res, requestId, serverErrors.noSuchRoute());
      }
      return;
    }

    const body = await readBody(req);

    const includeRaw = includeRawOf(url.searchParams, body);
    const allowDestructive = allowsDestructive(req.headers);

    let remote: ResolvedRemote | undefined;
    let provider: Provider | undefined;
    if (match.route.needsRemote !== false) {
      const requested =
        url.searchParams.get('remote') ?? headerValue(req.headers['x-gitremote-remote']);
      remote = resolveRequestRemote(state.settings, state.env, requested);
      const options: {
        includeRaw: boolean;
        allowDestructive: boolean;
        timeoutMs?: number;
      } = { includeRaw, allowDestructive };
      if (state.settings.timeoutMs !== undefined) options.timeoutMs = state.settings.timeoutMs;
      provider = providerFor(remote, options);
      if (match.route.destructive === true && allowDestructive !== true) {
        throw destructiveGateError(match.route.operation ?? 'unknown', remote);
      }
    }

    const ctx: RequestContext = {
      requestId,
      method,
      path: url.pathname,
      params: match.params,
      query: url.searchParams,
      headers: normalizeHeaders(req.headers),
      body,
      settings: state.settings,
      remote,
      provider,
    };
    const result: RouteResult = await match.route.handler(ctx);
    respond(res, requestId, result.status, result.body, { ...result.headers });
  } catch (error) {
    respondError(res, requestId, error);
  }
}

/** The value of a header that may repeat. */
function headerValue(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value[0];
  return value;
}

/** The headers of the request, with the first value of the repeated ones. */
function normalizeHeaders(headers: IncomingMessage['headers']): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(headers)) {
    normalized[name.toLowerCase()] = headerValue(value);
  }
  return normalized;
}

/**
 * Create the HTTP server — chapter 08 §2.
 *
 * The server refuses to start when it is bound to a non-loopback address without
 * `GRB_SERVER_TOKENS` (chapter 08 §5.2).
 */
export function createServer(options: ServerOptions = {}): BridgeServer {
  const { settings, env } = buildSettings(options);
  const host = options.host ?? envValue(env, 'GRB_SERVER_HOST') ?? DEFAULT_HOST;
  const port = options.port ?? numberEnv(env, 'GRB_SERVER_PORT') ?? DEFAULT_PORT;
  const tokens = options.tokens ?? parseTokens(envValue(env, 'GRB_SERVER_TOKENS'));
  if (tokens.length === 0 && !isLoopback(host)) {
    throw new Error(
      `refusing to start on ${host}: GRB_SERVER_TOKENS must be set on a non-loopback bind`,
    );
  }
  const state: ServerState = {
    settings,
    auth: { tokens },
    env,
    compatInsecure: env['GRB_COMPAT_INSECURE'] === '1',
  };
  const server = createHttpServer((req, res) => {
    void handle(req, res, state);
  });

  // The TLS facade bind — chapter 11 §3. It only starts when compat certificates exist; the
  // bind is always loopback (`127.0.0.1`) and `GRB_COMPAT_PORT` overrides the default 443.
  const configPath = options.configPath ?? env['GRB_CONFIG'] ?? discoverConfigPath(env);
  let compatCerts: readonly CompatCertEntry[] = [];
  try {
    compatCerts = loadCompatCerts(env, configPath);
  } catch (error) {
    throw new Error(
      `GRB_COMPAT_CERT could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const compatPort = compatPortOf(env, options.compatPort);
  const compatTls = compatCerts.length > 0 ? createCompatTlsServer(state, compatCerts) : undefined;

  const bridge: BridgeServer = {
    host,
    get port(): number {
      const address = server.address();
      if (address !== null && typeof address === 'object') return address.port;
      return port;
    },
    get url(): string {
      return `http://${host}:${bridge.port}`;
    },
    ...(compatTls === undefined
      ? {}
      : {
          compat: {
            host: '127.0.0.1',
            get port(): number {
              const address = compatTls.address();
              if (address !== null && typeof address === 'object') return address.port;
              return compatPort;
            },
            get url(): string {
              return `https://127.0.0.1:${bridge.compat?.port ?? compatPort}`;
            },
          },
        }),
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          if (compatTls === undefined) {
            resolve();
            return;
          }
          compatTls.once('error', reject);
          compatTls.listen(compatPort, '127.0.0.1', () => {
            compatTls.removeListener('error', reject);
            resolve();
          });
        });
      }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        let pending = compatTls === undefined ? 1 : 2;
        const done = (error: Error | null | undefined): void => {
          if (error !== undefined && error !== null) reject(error);
          else if ((pending -= 1) === 0) resolve();
        };
        if (compatTls !== undefined) compatTls.close(done);
        server.close(done);
      }),
  };
  return bridge;
}

/** Start the server on the configured address. */
export async function startServer(options: ServerOptions = {}): Promise<BridgeServer> {
  const bridge = createServer(options);
  await bridge.listen();
  return bridge;
}

export { ROUTES } from './routes/index.js';
export { MAX_BODY_BYTES } from './request-body.js';
export { GITHUB_API_VERSION } from './compat/index.js';
export {
  CA_CERT_FILE,
  CA_KEY_FILE,
  COMPAT_LOOPBACK,
  DEFAULT_COMPAT_PORT,
  GRB_TEST_SUFFIX,
  compatDirOf,
  compatHostOf,
  hostCertFile,
  hostKeyFile,
  hostsEntryOf,
  hostsFilePath,
  isDnsLabel,
  provisionCompatCerts,
  trustCommand,
  verifyCompatChain,
} from './compat/provision.js';
export type {
  ChainVerification,
  ProvisionOptions,
  ProvisionResult,
  ProvisionedHost,
} from './compat/provision.js';
export { compatPortOf, loadCompatCerts } from './compat/tls.js';
export type { CompatCertEntry } from './compat/tls.js';
export type {
  RequestContext,
  RouteDefinition,
  RouteResult,
  ServerSettings,
} from './routes/types.js';
export { renderError, serverErrors, ServerError } from './errors.js';
export { authenticate, parseTokens } from './auth.js';
export { JSON_CONTENT_TYPE, serializeBody, serializePage } from './serialize.js';

/** True when this module is the entry point of the process. */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return fileURLToPath(import.meta.url) === entry;
}

if (isMainModule()) {
  startServer()
    .then((bridge) => {
      const surfaces =
        bridge.compat === undefined
          ? `${bridge.url}`
          : `${bridge.url} and compat TLS on ${bridge.compat.url}`;
      process.stderr.write(`git-remote-bridge server listening on ${surfaces}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
