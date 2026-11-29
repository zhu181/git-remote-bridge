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
  AmbiguousRemoteError,
  CapabilityUnsupportedError,
  loadConfig,
  PermissionError,
  providerFor,
  RemoteNotFoundError,
  resolveRemote,
  type BridgeConfig,
  type HostId,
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
import { renderError, serverErrors } from './errors.js';
import { matchRoute } from './routes/index.js';
import type { RequestContext, RouteResult, ServerSettings } from './routes/types.js';
import { JSON_CONTENT_TYPE, serializeBody } from './serialize.js';

/** The default bind address — chapter 08 §2. */
export const DEFAULT_HOST = '127.0.0.1';
/** The default port — chapter 08 §2. */
export const DEFAULT_PORT = 8787;
/** The API version the server speaks — chapter 08 §2. */
export const API_VERSION = '1';
/** The maximum body the server accepts — chapter 08 §8.3 (1 MiB). */
export const MAX_BODY_BYTES = 1024 * 1024;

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
}

/** A running server. */
export interface BridgeServer {
  readonly host: string;
  readonly port: number;
  /** The address the server listens on. */
  readonly url: string;
  listen(): Promise<void>;
  close(): Promise<void>;
}

/** The state the request handler works on. */
interface ServerState {
  readonly settings: ServerSettings;
  readonly auth: CallerAuth;
  readonly env: Record<string, string | undefined>;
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

/**
 * Select the remote of a request — chapter 08 §4.1.
 *
 * The order is: the `remote` query parameter, the `X-GitRemote-Remote` header, `GRB_REMOTE`,
 * the `defaultRemote` of the configuration and finally the single configured remote.
 */
function selectRemoteName(
  settings: ServerSettings,
  env: Record<string, string | undefined>,
  requested: string | undefined,
): string {
  const names = settings.remoteNames;
  const fromEnv = envValue(env, 'GRB_REMOTE');
  const wanted = requested ?? fromEnv;
  if (wanted !== undefined) {
    if (!names.includes(wanted)) {
      throw new RemoteNotFoundError(`remote not found: ${wanted}`, {
        details: { requested: wanted, configured: [...names] },
      });
    }
    return wanted;
  }
  if (settings.defaultRemote !== undefined) return settings.defaultRemote;
  if (names.length === 1) return names[0] as string;
  throw new AmbiguousRemoteError(
    `ambiguous remote: ${names.length > 0 ? names.join(', ') : 'no remote configured'}`,
    {
      details: {
        candidates: names.map((name) => {
          const entry = settings.config.remotes[name];
          const candidate: { name: string; host: HostId; account?: string } = {
            name,
            host: entry?.host ?? 'github',
          };
          if (entry?.account !== undefined) candidate.account = entry.account;
          return candidate;
        }),
      },
    },
  );
}

/** The remote of a request, with the allow-list of chapter 08 §6.4 applied. */
function resolveRequestRemote(state: ServerState, requested: string | undefined): ResolvedRemote {
  const name = selectRemoteName(state.settings, state.env, requested);
  const remote = resolveRemote(state.settings.config, { remote: name }, state.env);
  const allowList = state.settings.allowedRemotes;
  if (allowList.length > 0 && !allowList.includes(remote.name)) {
    throw new PermissionError(`remote not allowed: ${remote.name}`, {
      remote: remote.name,
      details: { requiredPermission: 'grb.server.remotes' },
    });
  }
  return remote;
}

/** The body of the request, parsed as JSON — chapter 08 §3 and §8.3. */
async function readBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw serverErrors.payloadTooLarge();
    chunks.push(buffer);
  }
  if (size === 0) return undefined;
  const contentType = req.headers['content-type'];
  if (contentType !== undefined && !/^application\/json\b/i.test(contentType)) {
    throw serverErrors.invalidJsonBody();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw serverErrors.invalidJsonBody();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw serverErrors.invalidJsonBody();
  }
  return parsed as Record<string, unknown>;
}

/** True when the request asks for the raw host payloads — chapter 08 §3.2. */
function includeRawOf(query: URLSearchParams, body: Record<string, unknown> | undefined): boolean {
  if (query.get('includeRaw') === 'true') return true;
  return body?.['includeRaw'] === true;
}

/** True when the request allows the destructive operations — chapter 08 §6.3. */
function allowsDestructive(headers: IncomingMessage['headers']): boolean {
  const value = headers['x-gitremote-allow-destructive'];
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

/** The gate of the destructive operations — chapter 08 §6.3. */
function destructiveGateError(
  route: { operation?: string },
  remote: ResolvedRemote,
): CapabilityUnsupportedError {
  const operation = route.operation ?? 'unknown';
  const capability = operation;
  return new CapabilityUnsupportedError(
    `${operation} is destructive; send X-GitRemote-Allow-Destructive: true to enable it`,
    {
      host: remote.host,
      capability,
      reason: 'disabled',
      scope: 'host',
      remote: remote.name,
      operation,
      note: 'destructive operations need the X-GitRemote-Allow-Destructive header',
    },
  );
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

/** Handle one request — chapter 08 §4–§8. */
async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  state: ServerState,
): Promise<void> {
  const requestId = randomUUID();
  try {
    const authError = authenticate(req.headers['authorization'], state.auth);
    if (authError !== undefined) {
      respondError(res, requestId, authError, { 'WWW-Authenticate': WWW_AUTHENTICATE });
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? DEFAULT_HOST}`);
    const method = (req.method ?? 'GET').toUpperCase();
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
      remote = resolveRequestRemote(state, requested);
      const options: {
        includeRaw: boolean;
        allowDestructive: boolean;
        timeoutMs?: number;
      } = { includeRaw, allowDestructive };
      if (state.settings.timeoutMs !== undefined) options.timeoutMs = state.settings.timeoutMs;
      provider = providerFor(remote, options);
      if (match.route.destructive === true && allowDestructive !== true) {
        throw destructiveGateError(match.route, remote);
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
    respond(res, requestId, result.status, result.body, { ...(result.headers ?? {}) });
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
  const state: ServerState = { settings, auth: { tokens }, env };
  const server = createHttpServer((req, res) => {
    void handle(req, res, state);
  });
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
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve();
        });
      }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error !== undefined && error !== null) reject(error);
          else resolve();
        });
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
      process.stderr.write(`git-remote-bridge server listening on ${bridge.url}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
