import { resolve } from 'node:path';
import { GIT_REMOTE } from '@/constants/git.js';
import { GITHUB_GIT_HOSTS } from '@/constants/github.js';
import { ConfigError } from '@/lib/errors.js';
import { tryReadRemote, type GitRemoteSnapshot } from '@/lib/git.js';
import type { AppConfig } from '@/types/config.js';
import {
  gitHostsForApiBase,
  parseGitHubRemoteUrl,
  type GitHubRemoteRepository,
} from '@/utils/git-remote.js';

const REPOSITORY_PARTS_COUNT = 2;
const REPOSITORY_REQUIRED_MESSAGE =
  'REPO_FULL_NAME or GITHUB_REPOSITORY is required (owner/repo).';
const MAX_HOST_NAME_LENGTH = 253;
const PRINTABLE_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const OVERRIDE_GUIDANCE = [
  'Set REPO_FULL_NAME before running changelog-bot (npm and pnpm scripts inherit it):',
  '  bash/zsh:   export REPO_FULL_NAME=owner/repo',
  '  PowerShell: $env:REPO_FULL_NAME = "owner/repo"',
  '  cmd:        set REPO_FULL_NAME=owner/repo',
].join('\n');

/** Reads a repository's remote names and the URLs of one remote. */
export type GitRemoteReader = (
  remoteName: string,
  cwd: string,
) => GitRemoteSnapshot | null;

/**
 * Resolve the GitHub repo full name (owner/repo) from runtime config, or from
 * the `origin` remote when neither variable is set.
 * WHY: The CLI relies on a concrete repo to build compare links and PR URLs; we fail fast here.
 * A set value always wins and is validated as written, so a typo fails instead
 * of being replaced by the remote. An empty value counts as unset.
 * @param appConfig Runtime configuration for the current invocation.
 * @param repoPath Repository whose `origin` remote is read when neither
 *   variable is set; omit it to require explicit configuration.
 * @param readRemote Reads Git remotes; replaceable in tests.
 * @returns Repository slug in the form `owner/repo`.
 */
export function getRepoFullName(
  appConfig: AppConfig,
  repoPath?: string,
  readRemote: GitRemoteReader = tryReadRemote,
): string {
  const repoFull = appConfig.github.repoFullName;
  if (!repoFull && repoPath !== undefined) {
    return inferRepoFullName(repoPath, appConfig.github.apiBase, readRemote);
  }
  const repositoryParts = repoFull?.split('/') ?? [];
  if (
    !repoFull ||
    repositoryParts.length !== REPOSITORY_PARTS_COUNT ||
    repositoryParts.some((component) => !component || /\s/.test(component))
  ) {
    throw new ConfigError(REPOSITORY_REQUIRED_MESSAGE);
  }
  return repoFull;
}

/**
 * Read `owner/repo` from the `origin` remote of a repository.
 * WHY: `origin` is also the remote `--output pull-request` pushes to, so it is
 * the deterministic choice in a fork clone too, and `REPO_FULL_NAME` overrides
 * it without a notice on every run. Every URL of `origin` must name the same
 * repository, so a remote with several URLs is never resolved by guessing.
 * @param repoPath Repository directory.
 * @param apiBase Configured GitHub REST API base URL.
 * @param readRemote Reads Git remotes.
 * @returns Repository slug in the form `owner/repo`.
 */
function inferRepoFullName(
  repoPath: string,
  apiBase: string,
  readRemote: GitRemoteReader,
): string {
  if (!repoPath) throw createInferenceError('--repo-path is empty');
  const remote = readRemote(GIT_REMOTE, repoPath);
  if (!remote) {
    throw createInferenceError(
      `Git could not read a repository at "${resolve(repoPath)}"; check that it is a Git repository and that git is on PATH`,
    );
  }
  if (!remote.remoteNames.includes(GIT_REMOTE)) {
    const configuredRemotes = remote.remoteNames.length
      ? `remotes: ${remote.remoteNames.join(', ')}`
      : 'no remotes';
    throw createInferenceError(
      `"${resolve(repoPath)}" has no "${GIT_REMOTE}" remote (${configuredRemotes})`,
    );
  }
  if (!remote.urls.length) {
    throw createInferenceError(
      `Git could not read the URL of the "${GIT_REMOTE}" remote`,
    );
  }
  const allowedHosts = gitHostsForApiBase(apiBase);
  if (!allowedHosts.length) {
    throw createInferenceError(
      `CHANGELOG_BOT_API_BASE or GITHUB_API_BASE is not a valid URL, so the "${GIT_REMOTE}" host cannot be checked`,
    );
  }
  const repositories = remote.urls.map((remoteUrl) =>
    readRemoteRepository(remoteUrl, allowedHosts),
  );
  const repositoryNames = [
    ...new Set(repositories.map(({ owner, repo }) => `${owner}/${repo}`)),
  ];
  const distinctNames = new Set(
    repositoryNames.map((repositoryName) => repositoryName.toLowerCase()),
  );
  if (distinctNames.size > 1) {
    throw createInferenceError(
      `the "${GIT_REMOTE}" remote has URLs for different repositories (${repositoryNames.join(', ')})`,
    );
  }
  const [{ owner, repo }] = repositories;
  return `${owner}/${repo}`;
}

function readRemoteRepository(
  remoteUrl: string,
  allowedHosts: readonly string[],
): GitHubRemoteRepository {
  const parsedRemote = parseGitHubRemoteUrl(remoteUrl, allowedHosts);
  if (parsedRemote.status === 'github') return parsedRemote.repository;
  if (parsedRemote.status === 'unsupported-host') {
    throw createInferenceError(
      describeUnsupportedHost(parsedRemote.host, allowedHosts),
    );
  }
  const [expectedHost] = allowedHosts;
  throw createInferenceError(
    `the "${GIT_REMOTE}" remote is not a GitHub repository URL such as https://${expectedHost}/OWNER/REPO or git@${expectedHost}:OWNER/REPO.git`,
  );
}

// WHY: The parser already refuses `user:token@host:path`, where Git would read
// the user as the host. Printing only hosts that read as DNS names keeps any
// other text from the URL out of the message as well.
function describeUnsupportedHost(
  host: string,
  allowedHosts: readonly string[],
): string {
  const [expectedHost] = allowedHosts;
  const target = isPrintableHost(host)
    ? `points to ${host}, not ${expectedHost}`
    : `does not point to ${expectedHost}`;
  const enterpriseHint = allowedHosts.includes(GITHUB_GIT_HOSTS[0])
    ? ' (for GitHub Enterprise, set CHANGELOG_BOT_API_BASE)'
    : '';
  return `the "${GIT_REMOTE}" remote ${target}${enterpriseHint}`;
}

function isPrintableHost(host: string): boolean {
  return (
    host.length <= MAX_HOST_NAME_LENGTH && PRINTABLE_HOST_PATTERN.test(host)
  );
}

function createInferenceError(reason: string): ConfigError {
  return new ConfigError(
    `${REPOSITORY_REQUIRED_MESSAGE} It could not be inferred from Git: ${reason}.\n${OVERRIDE_GUIDANCE}`,
  );
}
