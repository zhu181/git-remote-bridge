/**
 * Gitee adapter entry point. The factory is exported for registration by the package
 * entry point / host contract test; importing this module does not mutate global adapter state.
 */

export { GiteeAdapter, giteeAdapterFactory, GITEE_RAW_SOURCE } from './gitee-adapter.js';
