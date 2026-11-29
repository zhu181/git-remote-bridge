/**
 * The GitLab adapter module — registers the adapter factory in the registry
 * (spec chapter 04 §4.6). The registry itself imports no adapter module, so
 * this side effect is the only wiring.
 */

import { registerAdapter } from '../../provider/registry.js';
import { GitLabAdapter, gitlabAdapterFactory } from './gitlab-adapter.js';

registerAdapter('gitlab', gitlabAdapterFactory);

export { GitLabAdapter, gitlabAdapterFactory };
