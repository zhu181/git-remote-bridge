/**
 * The SDK's entry point shape — spec chapter 03 §8.3.
 *
 * `createBridge` itself is exported by the SDK package (`@git-remote-bridge/sdk`); the core
 * declares the shape that the SDK builds: one resolved remote bound to one Provider.
 */

import type { ResolvedRemote } from '../config/index.js';
import type { Provider } from './provider.js';

/**
 * The SDK's entry point: one resolved Remote bound to one Provider — spec chapter 03 §8.3.
 */
export interface Bridge {
  /** The resolved remote this bridge is bound to. */
  readonly remote: ResolvedRemote;
  /** The provider for that remote's host and credentials. */
  readonly provider: Provider;
}
