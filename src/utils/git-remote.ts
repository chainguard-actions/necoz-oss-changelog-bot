import {
  GITHUB_API_BASE_DEFAULT,
  GITHUB_GIT_HOSTS,
} from '@/constants/github.js';

/** Repository named by a GitHub remote URL. */
export type GitHubRemoteRepository = {
  /** Lowercased host name the URL points to. */
  host: string;
  /** Repository owner or organization. */
  owner: string;
  /** Repository name without the `.git` suffix. */
  repo: string;
};

/** Outcome of reading one Git remote URL as a GitHub repository. */
export type GitHubRemoteParseResult =
  | { status: 'github'; repository: GitHubRemoteRepository }
  | { status: 'unsupported-host'; host: string }
  | { status: 'unrecognized' };

const UNRECOGNIZED_REMOTE: GitHubRemoteParseResult = { status: 'unrecognized' };
const URL_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const SUPPORTED_URL_PROTOCOLS: ReadonlySet<string> = new Set([
  'https:',
  'http:',
  'ssh:',
]);
const REPOSITORY_NAME_PART_PATTERN = /^[A-Za-z0-9_.-]+$/;
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]$/;
const REPOSITORY_PATH_SEGMENTS = 2;
const GIT_SUFFIX = '.git';
const API_SUBDOMAIN_PREFIX = 'api.';
const API_PATH_PREFIX = '/api/';

/**
 * Read a Git remote URL as a GitHub repository on one of the allowed hosts.
 * WHY: Only the host and the `owner/repo` path are read. User info, such as a
 * token embedded in an HTTPS remote, is ignored and never returned.
 * @param remoteUrl URL as printed by `git remote get-url`.
 * @param allowedHosts Lowercased Git hosts of the configured GitHub API.
 * @returns The repository, the unsupported host, or `unrecognized`.
 */
export function parseGitHubRemoteUrl(
  remoteUrl: string,
  allowedHosts: readonly string[],
): GitHubRemoteParseResult {
  return URL_SCHEME_PATTERN.test(remoteUrl)
    ? parseUrlRemote(remoteUrl, allowedHosts)
    : parseScpLikeRemote(remoteUrl, allowedHosts);
}

/**
 * List the Git hosts whose remotes belong to a GitHub API base.
 * WHY: GitHub.com serves its API on `api.github.com`, GitHub Enterprise Server
 * under `/api/v3` on the Git host itself, and GHE.com on an `api.` subdomain of
 * the Git host. A remote on any other host is never treated as GitHub.
 * @param apiBase Configured GitHub REST API base URL.
 * @returns Lowercased Git hosts, or an empty list when the base is not a URL.
 */
export function gitHostsForApiBase(apiBase: string): string[] {
  let apiUrl: URL;
  try {
    apiUrl = new URL(apiBase);
  } catch {
    return [];
  }
  const apiHost = apiUrl.hostname.toLowerCase();
  if (apiHost === new URL(GITHUB_API_BASE_DEFAULT).hostname) {
    return [...GITHUB_GIT_HOSTS];
  }
  if (
    apiHost.startsWith(API_SUBDOMAIN_PREFIX) &&
    !apiUrl.pathname.startsWith(API_PATH_PREFIX)
  ) {
    return [apiHost.slice(API_SUBDOMAIN_PREFIX.length)];
  }
  return [apiHost];
}

function parseUrlRemote(
  remoteUrl: string,
  allowedHosts: readonly string[],
): GitHubRemoteParseResult {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(remoteUrl);
  } catch {
    return UNRECOGNIZED_REMOTE;
  }
  if (!SUPPORTED_URL_PROTOCOLS.has(parsedUrl.protocol)) {
    return UNRECOGNIZED_REMOTE;
  }
  if (parsedUrl.search || parsedUrl.hash) return UNRECOGNIZED_REMOTE;
  return matchRepository(parsedUrl.hostname, parsedUrl.pathname, allowedHosts);
}

// WHY: Git reads `[user@]host:path` as an SSH remote only when no slash comes
// before the first colon; anything else is a local path. A one-letter host is
// a Windows drive such as `C:/repo`, which Git also treats as a local path. An
// `@` after the colon means the colon sat inside user info (`user:token@host`),
// so the text before it is not a host and none of it is returned.
function parseScpLikeRemote(
  remoteUrl: string,
  allowedHosts: readonly string[],
): GitHubRemoteParseResult {
  const colonIndex = remoteUrl.indexOf(':');
  const slashIndex = remoteUrl.indexOf('/');
  if (colonIndex <= 0 || (slashIndex !== -1 && slashIndex < colonIndex)) {
    return UNRECOGNIZED_REMOTE;
  }
  const authority = remoteUrl.slice(0, colonIndex);
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  const path = remoteUrl.slice(colonIndex + 1);
  if (!host || WINDOWS_DRIVE_PATTERN.test(authority) || path.includes('@')) {
    return UNRECOGNIZED_REMOTE;
  }
  return matchRepository(host, path, allowedHosts);
}

function matchRepository(
  rawHost: string,
  path: string,
  allowedHosts: readonly string[],
): GitHubRemoteParseResult {
  const host = rawHost.toLowerCase();
  if (!allowedHosts.includes(host)) return { status: 'unsupported-host', host };
  const repositoryPath = parseRepositoryPath(path);
  return repositoryPath
    ? { status: 'github', repository: { host, ...repositoryPath } }
    : UNRECOGNIZED_REMOTE;
}

function parseRepositoryPath(
  path: string,
): Pick<GitHubRemoteRepository, 'owner' | 'repo'> | null {
  const segments = path.replace(/^\//, '').replace(/\/$/, '').split('/');
  if (segments.length !== REPOSITORY_PATH_SEGMENTS) return null;
  const [owner, repoSegment] = segments;
  const repo = repoSegment.endsWith(GIT_SUFFIX)
    ? repoSegment.slice(0, -GIT_SUFFIX.length)
    : repoSegment;
  return isRepositoryNamePart(owner) && isRepositoryNamePart(repo)
    ? { owner, repo }
    : null;
}

function isRepositoryNamePart(namePart: string): boolean {
  return (
    REPOSITORY_NAME_PART_PATTERN.test(namePart) &&
    namePart !== '.' &&
    namePart !== '..'
  );
}
