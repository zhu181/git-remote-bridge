/**
 * GitCode adapter entry point. The factory is exported for registration by the package
 * entry point / host contract test; importing this module does not mutate global adapter state.
 */

export { GitCodeAdapter, gitcodeAdapterFactory, GITCODE_RAW_SOURCE } from './gitcode-adapter.js';
