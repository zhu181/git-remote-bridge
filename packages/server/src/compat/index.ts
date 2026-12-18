/**
 * The dispatch of the compatibility facade — spec chapter 11 §1 (C3), §3, and §6.
 *
 * The facade runs in the same server process as `/v1`, behind the same bootstrap, config
 * discovery, and credential chain. It serves `POST /api/graphql` (chapter 11 §2) and the REST
 * shim of §4; unknown paths answer the host-native 404 of §6.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  isBridgeError,
  PermissionError,
  providerFor,
  resolveRemote,
} from '@git-remote-bridge/core';

import { readBody } from '../request-body.js';
import type { ServerSettings } from '../routes/types.js';
import { JSON_CONTENT_TYPE } from '../serialize.js';
import { selectRemoteName } from '../remote-selection.js';
import { restErrorOf } from './errors.js';
import { selectCompatRemoteName } from './host-selection.js';
import { executeCompatGraphql } from './schema.js';
import {
  createLabel,
  isCompatRestPath,
  labelInputOf,
  labelUpdateInputOf,
  matchRestRoute,
  readReadme,
  readRepo,
  updateLabel,
} from './rest.js';

/** The API version the facade echoes — chapter 11 C10. */
export const GITHUB_API_VERSION = '2022-11-28';

/** The server state the facade works on — the same state `/v1` uses. */
export interface CompatServerState {
  readonly settings: ServerSettings;
  readonly env: Record<string, string | undefined>;
}

/** The per-request inputs the dispatcher receives from the server entry point. */
export interface CompatRequestOptions {
  readonly state: CompatServerState;
  readonly requestId: string;
  /** True when the request carries `X-GitRemote-Allow-Destructive: true` (chapter 08 §6.3). */
  readonly allowDestructive: boolean;
}

/** True when the request belongs to the facade's territory. */
export function isCompatRequest(pathname: string): boolean {
  return pathname === '/api/graphql' || isCompatRestPath(pathname);
}

/** The auth failure of the facade — GitHub-shaped 401 (chapter 11 §6, C6). */
export interface CompatAuthFailure {
  readonly status: 401;
  readonly message: string;
  readonly documentationUrl: string;
}

/**
 * The facade's auth — chapter 11 §6 and C6.
 *
 * Any non-empty `Authorization: token …`/`Bearer …` is accepted; the presented token is never
 * validated against a Remote's credential. A missing or empty credential is a 401.
 */
export function compatAuthOf(headers: IncomingMessage['headers']): CompatAuthFailure | undefined {
  const raw = headers['authorization'];
  if (raw === undefined || Array.isArray(raw)) {
    return {
      status: 401,
      message: 'Requires authentication',
      documentationUrl: 'https://docs.github.com/graphql',
    };
  }
  const match = /^(?:token|bearer)[ \t]+(\S+)$/i.exec(raw.trim());
  if (match === null || match[1] === undefined || match[1].length === 0) {
    return {
      status: 401,
      message: 'Bad credentials',
      documentationUrl: 'https://docs.github.com/graphql',
    };
  }
  return undefined;
}

/** The headers of the request, with the first value of the repeated ones. */
function headerOf(headers: IncomingMessage['headers'], name: string): string | undefined {
  const value = headers[name];
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value[0];
  return value;
}

/** Write a facade response — GitHub headers, JSON body. */
function respond(
  res: ServerResponse,
  status: number,
  body: unknown,
  options: { requestId: string; apiVersion?: string; status?: number },
): void {
  const text = JSON.stringify(body) ?? '';
  res.writeHead(status, {
    'Content-Type': JSON_CONTENT_TYPE,
    'X-GitHub-Api-Version': options.apiVersion ?? GITHUB_API_VERSION,
    'X-GitHub-Request-Id': options.requestId,
  });
  res.end(text);
}

/** The resolved remote of a compat request, with `/v1`'s allow-list applied (chapter 11 §3). */
function resolveCompatRemote(
  state: CompatServerState,
  headers: IncomingMessage['headers'],
  hostHeader: string | undefined,
) {
  const headerRemote = headerOf(headers, 'x-gitremote-remote');
  const name = selectCompatRemoteName(state.settings, headerRemote, hostHeader, () =>
    selectRemoteName(state.settings, state.env, undefined),
  );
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

/** Build the provider exactly as `/v1` does — same Provider calls, same gating inputs. */
function providerOf(remote: ReturnType<typeof resolveCompatRemote>, options: CompatRequestOptions) {
  const providerOptions: { includeRaw: false; allowDestructive: boolean; timeoutMs?: number } = {
    includeRaw: false,
    allowDestructive: options.allowDestructive,
  };
  if (options.state.settings.timeoutMs !== undefined) {
    providerOptions.timeoutMs = options.state.settings.timeoutMs;
  }
  return providerFor(remote, providerOptions);
}

/** The REST failure of a ServerError (invalid/p oversized body) — GitHub-shaped. */
function serverErrorStatus(error: unknown): number | undefined {
  if (error instanceof Error && 'serverError' in error) {
    const status = (error as { status?: number }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

/** Render any throwable as the GitHub REST error body — chapter 11 §6. */
function restErrorOfThrown(error: unknown, requestId: string, documentationUrl: string) {
  // chapter 11 §6: the host's own request id, when the error carries one, rides in the REST body
  // as `request_id`; the bridge's own id is the fallback.
  const requestIdOfBody = hostRequestIdOf(error) ?? requestId;
  const fromServerError = serverErrorStatus(error);
  if (fromServerError !== undefined) {
    return {
      status: fromServerError,
      body: {
        message: error instanceof Error ? error.message : String(error),
        documentation_url: documentationUrl,
        request_id: requestIdOfBody,
      },
    };
  }
  return restErrorOf(error, requestIdOfBody, documentationUrl);
}

/** Handle one compatibility-facade request — chapter 11 §3–§6. */
export async function handleCompatRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: CompatRequestOptions,
): Promise<void> {
  const { requestId } = options;
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'grb.test'}`);
  const method = (req.method ?? 'GET').toUpperCase();
  const isGraphql = url.pathname === '/api/graphql';
  const documentationUrl = isGraphql
    ? 'https://docs.github.com/graphql'
    : 'https://docs.github.com/rest';
  try {
    // Auth first — the facade accepts any non-empty token (chapter 11 C6).
    const authFailure = compatAuthOf(req.headers);
    if (authFailure !== undefined) {
      respond(
        res,
        authFailure.status,
        {
          message: authFailure.message,
          documentation_url: authFailure.documentationUrl,
          request_id: requestId,
        },
        { requestId },
      );
      return;
    }

    // Unknown paths answer the host-native 404 of chapter 11 §6 — never a partial implementation.
    if (!isGraphql) {
      const route = matchRestRoute(method, url.pathname, url.searchParams);
      if (route === undefined) {
        respond(
          res,
          404,
          {
            message: 'Not Found',
            documentation_url: documentationUrl,
            request_id: requestId,
          },
          { requestId },
        );
        return;
      }

      // Remote selection — header, Host header, then the `/v1` fallback (chapter 11 §3).
      const remote = resolveCompatRemote(options.state, req.headers, req.headers.host);
      const provider = providerOf(remote, options);
      const apiVersion = headerOf(req.headers, 'x-github-api-version') ?? GITHUB_API_VERSION;

      // The REST shim — chapter 11 §4, as scoped by S16.
      switch (route.kind) {
        case 'label-create': {
          const body = await readBody(req);
          const input = labelInputOf(body);
          const label = await createLabel(provider, route, input, remote.host, req.headers.host);
          respond(res, 201, label, { requestId, apiVersion });
          return;
        }
        case 'label-update': {
          const body = await readBody(req);
          const input = labelUpdateInputOf(body);
          const label = await updateLabel(provider, route, input, remote.host, req.headers.host);
          respond(res, 200, label, { requestId, apiVersion });
          return;
        }
        case 'readme': {
          const readme = await readReadme(provider, route);
          respond(res, 200, readme, { requestId, apiVersion });
          return;
        }
        case 'repo': {
          const repo = await readRepo(provider, route);
          respond(res, 200, repo, { requestId, apiVersion });
          return;
        }
      }
      // The switch covers every `CompatRestRoute` — an unknown route answered above.
      return;
    }

    // Remote selection — header, Host header, then the `/v1` fallback (chapter 11 §3).
    const remote = resolveCompatRemote(options.state, req.headers, req.headers.host);
    const provider = providerOf(remote, options);
    const apiVersion = headerOf(req.headers, 'x-github-api-version') ?? GITHUB_API_VERSION;

    const body = await readBody(req);
    const source = body?.['query'];
    if (typeof source !== 'string' || source.length === 0) {
      respond(
        res,
        200,
        {
          data: null,
          errors: [
            {
              message: 'A query attribute must be specified and must be a string.',
              type: 'UNPROCESSABLE',
            },
          ],
        },
        { requestId, apiVersion },
      );
      return;
    }
    const variables = body?.['variables'];
    const operationName = body?.['operationName'];
    const variablesArePlainObject =
      variables === undefined ||
      variables === null ||
      (typeof variables === 'object' && !Array.isArray(variables));
    if (!variablesArePlainObject) {
      // A non-object `variables` is a malformed request, not a resolvable operation.
      respond(
        res,
        200,
        {
          data: null,
          errors: [
            {
              message: 'Variables must be an object.',
              type: 'UNPROCESSABLE',
            },
          ],
        },
        { requestId, apiVersion },
      );
      return;
    }
    const result = await executeCompatGraphql({
      source,
      ...(variables === undefined || variables === null
        ? {}
        : { variables: variables as Record<string, unknown> }),
      ...(typeof operationName === 'string' ? { operationName } : {}),
      context: { provider, remote, allowDestructive: options.allowDestructive },
    });
    respond(res, 200, result, { requestId, apiVersion });
  } catch (error) {
    const rendered = restErrorOfThrown(error, requestId, documentationUrl);
    respond(res, rendered.status, rendered.body, { requestId });
  }
}

/** True when the throwable is a bridge error carrying a host request id. */
export function hostRequestIdOf(error: unknown): string | undefined {
  if (!isBridgeError(error)) return undefined;
  const details = error.details as { hostRequestId?: unknown } | undefined;
  const value = details?.hostRequestId;
  return typeof value === 'string' ? value : undefined;
}
