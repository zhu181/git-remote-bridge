/**
 * The README of a repository, as a read result — spec chapter 02 §2.12 and chapter 04 §4.1.
 *
 * A README is not a resource: it has no uid, no `raw` envelope and no write direction. It is a
 * file the bridge hands back verbatim, so the shape stays as close to the host's file object as
 * the facade needs and no closer.
 */
export interface RepoReadme {
  /** File content, base64-encoded when `encoding` is `'base64'`, empty otherwise. */
  content: string;
  /**
   * Encoding of `content`, as the host reports it. `'none'` means the host returned the file
   * object without the bytes — GitHub does that above its 1 MB contents-API limit.
   */
  encoding: 'base64' | 'none';
  /** Host page that renders the file. */
  htmlUrl: string;
  /** File name, e.g. `README.md`. */
  name: string;
  /** Path inside the repository, e.g. `README.md` or `docs/README.md`. */
  path: string;
  /** Host blob sha. */
  sha: string;
}
