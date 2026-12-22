/**
 * The adapter registry — spec chapter 04 §4.6 and chapter 04 §2.
 *
 * `ADAPTERS` maps a host id to the factory that builds that host's Provider. The map is the
 * only place that knows which hosts exist; adding a host adds an adapter and a capability
 * descriptor, never a method to the Provider interface (chapter 04 §1, invariant I1).
 *
 * The adapter implementations themselves belong to the adapter slices (S6 for GitHub, S7 for
 * GitLab). To keep this module free of a load-time dependency on modules that do not exist yet,
 * the registry starts with a placeholder entry per host: it answers the capability questions
 * (the capability tables live here, in `capabilities.ts`) and refuses to build a Provider until
 * the adapter slice installs its factory with {@link registerAdapter}.
 */

import { InternalError } from '../errors/index.js';
import type { HostId } from '../model/index.js';
import type { ResolvedRemote } from '../config/index.js';
import {
  createHttpTransport,
  HOST_PROFILES,
  type HostProfile,
  type HttpTransport,
} from '../transport/index.js';
import { capabilitiesFor, type ProviderCapabilities } from './capabilities.js';
import type { AdapterFactory, Provider } from './provider.js';
import type { ProviderOptions } from './types.js';

/**
 * The host profile of a resolved remote — spec chapter 03 §3.1 and chapter 05 §3.
 *
 * The remote's `apiBaseUrl` replaces the profile's base URL; the remote's `apiVersion` is the
 * API path prefix, which GitLab carries as `/api/{version}` and GitHub does not use.
 */
export function profileFor(remote: ResolvedRemote): HostProfile {
  const profile = HOST_PROFILES[remote.host];
  const base = remote.apiBaseUrl.replace(/\/+$/, '');
  if (profile.apiPathTemplate === '') {
    return { ...profile, apiBaseUrl: base };
  }
  const version = remote.apiVersion.trim() || profile.apiVersion;
  const suffix = profile.apiPathTemplate.replace('{v}', version);
  // Be lenient when a caller passes a fully-qualified API root rather than a deployment base.
  const stripped = base.toLowerCase().endsWith(suffix.toLowerCase())
    ? base.slice(0, base.length - suffix.length).replace(/\/+$/, '')
    : base;
  return { ...profile, apiVersion: version, apiBaseUrl: `${stripped}${suffix}` };
}

/**
 * The transport of a resolved remote — spec chapter 05 §11.
 */
export function transportFor(remote: ResolvedRemote, options: ProviderOptions = {}): HttpTransport {
  const timeoutMs = options.timeoutMs;
  return createHttpTransport({
    profile: profileFor(remote),
    credential: remote.credential,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

/**
 * The placeholder factory of a host: it serves the static capability descriptor of that host
 * and refuses to build a Provider until the adapter slice registers the real factory.
 *
 * Exported so the refusal can be asserted without depending on the global registry: once
 * S6/S7 register a real adapter, this factory stays untouched.
 */
export function placeholderFactory(host: HostId): AdapterFactory {
  return {
    host,
    capabilities(): ProviderCapabilities {
      return capabilitiesFor(host);
    },
    create(): Provider {
      throw new InternalError(
        `the ${host} adapter is not implemented yet; register it with registerAdapter()`,
      );
    },
  };
}

/**
 * The adapter registry, keyed by host id — spec chapter 04 §4.6.
 *
 * One entry per host. The entries are supplied by the adapter slices (S6/S7) with
 * {@link registerAdapter}.
 */
export const ADAPTERS: Partial<Record<HostId, AdapterFactory>> = {
  github: placeholderFactory('github'),
  gitlab: placeholderFactory('gitlab'),
};

/**
 * Install the adapter factory of a host — the extension point of the adapter slices.
 */
export function registerAdapter(host: HostId, factory: AdapterFactory): void {
  ADAPTERS[host] = factory;
}

/**
 * Build the Provider for an already-resolved remote — spec chapter 04 §4.6.
 */
export function providerFor(remote: ResolvedRemote, options: ProviderOptions = {}): Provider {
  const factory = ADAPTERS[remote.host];
  if (factory === undefined) {
    throw new InternalError(
      `the ${remote.host} adapter is not registered yet; register it with registerAdapter()`,
    );
  }
  return factory.create(remote, transportFor(remote, options), options);
}
