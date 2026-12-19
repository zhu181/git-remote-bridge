/**
 * Entry point of the Gitea/Forgejo adapter slice.
 *
 * Importing this module has no side effect: it never registers anything in the global
 * `ADAPTERS` table, so `gitea`/`forgejo` stay absent until the S10 integration registers the
 * exported factories explicitly. Tests pass a factory through the harness `adapter` option.
 */

export {
  FORGEJO_RAW_SOURCE,
  GITEA_RAW_SOURCE,
  GiteaAdapter,
  forgejoAdapterFactory,
  giteaAdapterFactory,
} from './gitea-adapter.js';
