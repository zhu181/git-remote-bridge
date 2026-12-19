/**
 * Bitbucket Cloud adapter exports.
 *
 * Importing this module does not mutate the global adapter registry: host
 * contract tests and applications register the factory explicitly with
 * `registerAdapter('bitbucket', bitbucketAdapterFactory)`.
 */
export {
  BITBUCKET_RAW_SOURCE,
  BitbucketAdapter,
  bitbucketAdapterFactory,
} from './bitbucket-adapter.js';
