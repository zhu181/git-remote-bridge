/**
 * The types of the route table — spec chapter 08 §7.
 */

import type { BridgeConfig, Provider, ResolvedRemote } from '@git-remote-bridge/core';

/** The settings a request is executed against. */
export interface ServerSettings {
  /** The loaded configuration file (chapter 03). */
  readonly config: BridgeConfig;
  /** The names of the configured remotes. */
  readonly remoteNames: readonly string[];
  /** The remote used when the caller names none (chapter 08 §4.1). */
  readonly defaultRemote: string | undefined;
  /** The allow-list of `GRB_SERVER_REMOTES`; empty ⇒ every configured remote is allowed. */
  readonly allowedRemotes: readonly string[];
  /** The transport timeout of `GRB_SERVER_TIMEOUT_MS`. */
  readonly timeoutMs: number | undefined;
}

/**
 * The page options of `comments.list` — spec chapter 02 §4.4 (`CommentListOptions`).
 *
 * The name is core's, but core does not re-export the interface, so the shape is taken from the
 * method it is handed to; the two can never drift apart.
 */
export type CommentListOptions = NonNullable<Parameters<Provider['comments']['list']>[2]>;

/** The page options of `labels.list` — spec chapter 02 §4.5 (`LabelListOptions`). */
export type LabelListOptions = NonNullable<Parameters<Provider['labels']['list']>[1]>;

/** Everything a route handler needs. */
export interface RequestContext {
  /** The id of the request, echoed in the `X-GitRemote-Request-Id` header. */
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  /** The path parameters, already URL-decoded. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  /** The parsed JSON body, or undefined when the request carries none. */
  readonly body: Record<string, unknown> | undefined;
  readonly settings: ServerSettings;
  /** The remote the request selected; undefined on the routes that need none. */
  readonly remote: ResolvedRemote | undefined;
  /** The Provider of that remote; undefined on the routes that need none. */
  readonly provider: Provider | undefined;
}

/** What a route answers. */
export interface RouteResult {
  readonly status: number;
  /** The response body; omitted for an empty body (204). */
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/** One row of the route table. */
export interface RouteDefinition {
  /** The HTTP method. */
  readonly method: string;
  /** The path, with `{name}` placeholders for the path parameters. */
  readonly path: string;
  /** The Provider operation the route maps to (chapter 08 §8.4). */
  readonly operation?: string;
  /** True for the routes that require `X-GitRemote-Allow-Destructive: true` (chapter 08 §6.3). */
  readonly destructive?: boolean;
  /** False for the routes that need no remote (the health route). */
  readonly needsRemote?: boolean;
  readonly handler: (ctx: RequestContext) => Promise<RouteResult> | RouteResult;
}
