/**
 * Message templates — spec chapter 09 §3.
 *
 * The messages are fixed by the catalogue; the examples under each class are the canonical
 * wording. Every builder returns the message only, so that a caller can compose a class with the
 * message and the context it already has.
 */

/** §3.1 — `repository "zhu181/nope" not found`. */
export function notFoundMessage(resource: string, ref: string): string {
  return `${resource} "${ref}" not found`;
}

/** §3.2 — `authentication failed for host "github" (credential source: env:GITHUB_TOKEN)`. */
export function authMessage(host: string, credentialSource?: string): string {
  const source = credentialSource !== undefined ? ` (credential source: ${credentialSource})` : '';
  return `authentication failed for host "${host}"${source}`;
}

/**
 * §3.3 — `permission denied by github on "zhu181/git-remote-bridge" (operation
 * pullRequests.merge)`.
 */
export function permissionMessage(host: string, target?: string, operation?: string): string {
  const on = target !== undefined ? ` on "${target}"` : '';
  const op = operation !== undefined ? ` (operation ${operation})` : '';
  return `permission denied by ${host}${on}${op}`;
}

/** §3.4 — `rate limit exceeded on github (retry after 42s)`. */
export function rateLimitMessage(host: string, retryAfterMs?: number): string {
  if (retryAfterMs === undefined) {
    return `rate limit exceeded on ${host}`;
  }
  return `rate limit exceeded on ${host} (retry after ${Math.ceil(retryAfterMs / 1000)}s)`;
}

/** §3.5 — `invalid input for pullRequests.create: title must not be empty`. */
export function validationMessage(operation?: string, reason?: string): string {
  const op = operation !== undefined ? ` for ${operation}` : '';
  const why = reason !== undefined ? `: ${reason}` : '';
  return `invalid input${op}${why}`;
}

/**
 * §3.6 — `github does not support capability "issues.internal" (reason: field, field:
 * isInternal)`.
 */
export function capabilityUnsupportedMessage(
  host: string,
  capability: string,
  reason: string,
  field?: string,
): string {
  const parts = [`reason: ${reason}`];
  if (field !== undefined) parts.push(`field: ${field}`);
  return `${host} does not support capability "${capability}" (${parts.join(', ')})`;
}

/** §3.7 — `github is unavailable (status 503, 4 attempts)`. */
export function hostUnavailableMessage(host: string, status?: number, attempts?: number): string {
  const parts: string[] = [];
  if (status !== undefined) parts.push(`status ${status}`);
  if (attempts !== undefined) parts.push(`${attempts} attempts`);
  if (parts.length === 0) {
    return `${host} is unavailable`;
  }
  return `${host} is unavailable (${parts.join(', ')})`;
}

/** §3.8 — `network failure talking to gitlab: ECONNRESET`. */
export function networkMessage(host: string, socketCode?: string): string {
  const code = socketCode !== undefined ? `: ${socketCode}` : '';
  return `network failure talking to ${host}${code}`;
}

/** §3.9 — `request to github timed out after 30000ms`. */
export function timeoutMessage(host: string, timeoutMs: number): string {
  return `request to ${host} timed out after ${timeoutMs}ms`;
}

/** §3.10 — `conflict on "zhu181/git-remote-bridge" (label_exists)`. */
export function conflictMessage(target?: string, reason?: string): string {
  const on = target !== undefined ? ` on "${target}"` : '';
  const why = reason !== undefined ? ` (${reason})` : '';
  return `conflict${on}${why}`;
}

/** §3.11 — `unexpected response from gitlab (status 418)`. */
export function upstreamMessage(host: string, status?: number): string {
  const st = status !== undefined ? ` (status ${status})` : '';
  return `unexpected response from ${host}${st}`;
}

/** §3.12 — `internal error in pullRequests.list`. */
export function internalMessage(operation?: string): string {
  return operation !== undefined ? `internal error in ${operation}` : 'internal error';
}

/** §3.13 — `config file not found: /etc/grb/config.json`. */
export function configNotFoundMessage(path: string): string {
  return `config file not found: ${path}`;
}

/**
 * §3.14 — `invalid config at remotes.gh-main.tokenKind: expected one of pat, fine-grained, oauth,
 * job, installation`.
 */
export function configInvalidMessage(path?: string, field?: string, reason?: string): string {
  const where = field !== undefined ? field : path;
  const at = where !== undefined ? ` at ${where}` : '';
  const why = reason !== undefined ? `: ${reason}` : '';
  return `invalid config${at}${why}`;
}

/** §3.15 — `remote "gh-main" not found (configured: gl-main)`. */
export function remoteNotFoundMessage(requested?: string, configured: string[] = []): string {
  const name = requested !== undefined ? ` "${requested}"` : '';
  const list = configured.length > 0 ? ` (configured: ${configured.join(', ')})` : '';
  return `remote${name} not found${list}`;
}

/** §3.16 — `multiple remotes match; specify one with --remote: gh-main, gl-main`. */
export function ambiguousRemoteMessage(candidates: Array<{ name: string }>): string {
  return `multiple remotes match; specify one with --remote: ${candidates
    .map((candidate) => candidate.name)
    .join(', ')}`;
}

/**
 * §3.17 — `no credential for remote "gh-main": set GITHUB_TOKEN or add tokenEnv/tokenFile/token to
 * the config`.
 */
export function credentialNotFoundMessage(remote: string, sources: string[] = []): string {
  const tried = sources.length > 0 ? ` (tried: ${sources.join(', ')})` : '';
  return `no credential for remote "${remote}": set the credential environment variable or add tokenEnv/tokenFile/token to the config${tried}`;
}

/**
 * §3.18 — `credential host "gitlab" does not match remote host "github" for remote "gh-main"`.
 */
export function credentialHostMismatchMessage(
  remote: string,
  remoteHost: string,
  credentialHost: string,
): string {
  return `credential host "${credentialHost}" does not match remote host "${remoteHost}" for remote "${remote}"`;
}

/** §3.19 — `invalid repository reference "owner//repo": expected "owner/repo"`. */
export function repoRefInvalidMessage(ref: string, reason: string): string {
  return `invalid repository reference "${ref}": ${reason}`;
}

/**
 * §3.20 — `reference host "gitlab" does not match remote host "github" (hint: run with --remote
 * gl-main)`.
 */
export function repoHostMismatchMessage(ref: string, refHost: string, remoteHost: string): string {
  return `reference host "${refHost}" does not match remote host "${remoteHost}" (ref: ${ref})`;
}
