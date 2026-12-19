/**
 * CNB adapter — spec chapter 04 §5, chapter 06 §6.5, host-expansion ADR 0015.
 *
 * Registers the CNB adapter factory under the `cnb` host id. The factory is also imported
 * directly by host-specific tests.
 */

import { registerAdapter } from '../../provider/registry.js';
import { CnbAdapter, cnbAdapterFactory } from './cnb-adapter.js';

registerAdapter('cnb', cnbAdapterFactory);

export { CnbAdapter, cnbAdapterFactory };
export type { CnbRequest } from './cnb-adapter.js';
