/**
 * The canonical identities of the fixture corpus — spec chapter 06 §6.2.
 *
 * Every fixture body uses these names, so a sanitizer run over a committed
 * fixture is a no-op (the sanitizer is idempotent, spec chapter 06 §7.4).
 */

/** The owner of the fixture repository. */
export const OWNER = 'octo-org';

/** The name of the fixture repository. */
export const REPO = 'demo-project';

/** The canonical `owner/repo` path. */
export const PROJECT_PATH = `${OWNER}/${REPO}`;

/** The URL-encoded project path — GitLab addresses a project by its encoded path. */
export const PROJECT_ID_ENCODED = 'octo-org%2Fdemo-project';

/** The login of the fixture user. */
export const USER = 'octo-user';

/** The e-mail address of the fixture user — the only e-mail domain the corpus may use. */
export const USER_EMAIL = 'octo-user@example.invalid';

/** The API base URL of the GitHub profile. */
export const GITHUB_API_BASE_URL = 'https://api.github.com';

/** The API base URL of the GitLab profile. */
export const GITLAB_API_BASE_URL = 'https://gitlab.com/api/v4';

/** The repository identifier both hosts accept. */
export const REPOSITORY = PROJECT_PATH;
