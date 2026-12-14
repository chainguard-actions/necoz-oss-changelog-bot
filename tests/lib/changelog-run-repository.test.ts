import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { EXIT_USAGE } from '@/constants/errors.js';
import { loadAppConfig } from '@/lib/app-config.js';
import {
  executeChangelogRun,
  type ChangelogRunDependencies,
} from '@/lib/changelog-run.js';
import { parseCliArgs } from '@/lib/cli-args.js';
import { ConfigError, mapErrorToExitCode } from '@/lib/errors.js';
import { createMetadataDiagnostics } from '@/utils/metadata-diagnostics.js';

const ORIGIN_COMPARE_LINK = 'https://github.com/octo/demo/compare/';
const REQUIRED_MESSAGE =
  'REPO_FULL_NAME or GITHUB_REPOSITORY is required (owner/repo).';
const URL_SECRET = 'ghs_s3cr3tvalue';
const temporaryPaths: string[] = [];

function executeGit(repositoryPath: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repositoryPath,
    encoding: 'utf8',
  }).trim();
}

function createDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryPaths.push(directory);
  return directory;
}

function createRepository(remotes: Record<string, string> = {}): string {
  const repositoryPath = createDirectory('changelog-bot-identity-');
  executeGit(repositoryPath, ['init', '--initial-branch=main']);
  executeGit(repositoryPath, ['config', 'user.name', 'Changelog Bot Test']);
  executeGit(repositoryPath, [
    'config',
    'user.email',
    'changelog-bot@example.com',
  ]);
  executeGit(repositoryPath, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(
    join(repositoryPath, 'CHANGELOG.md'),
    '# Changelog\n\n## [Unreleased]\n',
    'utf8',
  );
  executeGit(repositoryPath, ['add', 'CHANGELOG.md']);
  executeGit(repositoryPath, ['commit', '-m', 'chore: initial commit']);
  executeGit(repositoryPath, [
    'commit',
    '--allow-empty',
    '-m',
    'feat: add export command',
  ]);
  for (const [remoteName, remoteUrl] of Object.entries(remotes)) {
    executeGit(repositoryPath, ['remote', 'add', remoteName, remoteUrl]);
  }
  return repositoryPath;
}

/**
 * Run the CLI on a repository with real Git and stubbed GitHub lookups.
 * WHY: The process stays in this checkout and every path is absolute, so each
 * run shows the repository comes from `--repo-path`, not from the directory
 * the CLI was started in.
 */
async function runCli(
  repositoryPath: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
) {
  const logs: string[] = [];
  const stdout: string[] = [];
  const lookupTokens: Array<string | undefined> = [];
  const createPR = jest.fn<ChangelogRunDependencies['createPR']>(async () => 1);
  const deps: Partial<ChangelogRunDependencies> = {
    fetchPullRequestsForBranchResult: async (owner, repo, branch, token) => {
      lookupTokens.push(token);
      return { status: 'success', data: [] };
    },
    mapCommitsToPrsWithDiagnostics: async (owner, repo, commitShas, token) => {
      lookupTokens.push(token);
      return {
        pullRequestsBySha: {},
        diagnostics: createMetadataDiagnostics(),
      };
    },
    fetchReleaseBodyResult: async (owner, repo, tag, token) => {
      lookupTokens.push(token);
      return { status: 'success', data: '' };
    },
    tryFindPullRequestNumberForBranch: () => null,
    createPR,
    writeStdout: (content) => {
      stdout.push(content);
    },
  };

  let error: unknown;
  try {
    const cli = await parseCliArgs(
      [
        'node',
        'changelog-bot',
        '--repo-path',
        repositoryPath,
        '--changelog-path',
        join(repositoryPath, 'CHANGELOG.md'),
        '--release-tag',
        'HEAD',
        '--release-name',
        '1.2.0',
        '--no-ai',
        ...args,
      ],
      { cwd: createDirectory('changelog-bot-config-') },
    );
    await executeChangelogRun({
      cli,
      appConfig: loadAppConfig(env),
      log: (message) => {
        logs.push(message);
      },
      deps,
    });
  } catch (caughtError) {
    error = caughtError;
  }

  return {
    error,
    logs: logs.join('\n'),
    stdout: stdout.join(''),
    lookupTokens,
    createPR,
    changelog: readFileSync(join(repositoryPath, 'CHANGELOG.md'), 'utf8'),
  };
}

describe('CLI repository identity from the Git remote', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    for (const temporaryPath of temporaryPaths.splice(0)) {
      rmSync(temporaryPath, { recursive: true, force: true });
    }
  });

  test('writes --output file for the origin repository without REPO_FULL_NAME', async () => {
    const repositoryPath = createRepository({
      origin: 'git@github.com:octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--output', 'file']);

    expect(result.error).toBeUndefined();
    expect(result.changelog).toContain('## [v1.2.0]');
    expect(result.changelog).toContain(ORIGIN_COMPARE_LINK);
  });

  test('prints --output stdout for the origin repository', async () => {
    const repositoryPath = createRepository({
      origin: 'https://github.com/octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--output', 'stdout']);

    expect(result.error).toBeUndefined();
    expect(result.stdout).toContain(ORIGIN_COMPARE_LINK);
    expect(result.changelog).not.toContain('## [v1.2.0]');
  });

  test('previews --dry-run for the origin repository', async () => {
    const repositoryPath = createRepository({
      origin: 'ssh://git@github.com/octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--dry-run']);

    expect(result.error).toBeUndefined();
    expect(result.logs).toContain(ORIGIN_COMPARE_LINK);
    expect(result.createPR).not.toHaveBeenCalled();
  });

  test('keeps origin in a fork clone and prints no notice about other remotes', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    const repositoryPath = createRepository({
      origin: 'https://github.com/me/demo.git',
      upstream: 'https://github.com/octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--dry-run']);

    expect(result.error).toBeUndefined();
    expect(result.logs).toContain('https://github.com/me/demo/compare/');
    expect(result.logs).not.toContain('octo/demo');
    expect(result.logs).not.toContain('upstream');
    expect(warn).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  test('uses REPO_FULL_NAME instead of origin when it is set', async () => {
    const repositoryPath = createRepository({
      origin: 'https://github.com/octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--output', 'file'], {
      REPO_FULL_NAME: 'acme/tools',
    });

    expect(result.error).toBeUndefined();
    expect(result.changelog).toContain(
      'https://github.com/acme/tools/compare/',
    );
    expect(result.changelog).not.toContain(ORIGIN_COMPARE_LINK);
  });

  test('keeps CI runs on GITHUB_REPOSITORY in a checkout without remotes', async () => {
    const repositoryPath = createRepository();

    const result = await runCli(repositoryPath, ['--output', 'stdout'], {
      GITHUB_REPOSITORY: 'acme/tools',
    });

    expect(result.error).toBeUndefined();
    expect(result.stdout).toContain('https://github.com/acme/tools/compare/');
  });

  test('fails on an invalid REPO_FULL_NAME instead of falling back to origin', async () => {
    const repositoryPath = createRepository({
      origin: 'https://github.com/octo/demo.git',
    });

    const result = await runCli(repositoryPath, ['--output', 'file'], {
      REPO_FULL_NAME: 'invalid',
    });

    expect(result.error).toBeInstanceOf(ConfigError);
    expect((result.error as ConfigError).message).toBe(REQUIRED_MESSAGE);
    expect(mapErrorToExitCode(result.error)).toBe(EXIT_USAGE);
    expect(result.changelog).not.toContain('## [v1.2.0]');
  });

  test('explains a --repo-path that is not a Git repository', async () => {
    const directoryPath = createDirectory('changelog-bot-plain-');
    writeFileSync(join(directoryPath, 'CHANGELOG.md'), '# Changelog\n', 'utf8');

    const result = await runCli(directoryPath, ['--output', 'file']);

    expect(result.error).toBeInstanceOf(ConfigError);
    expect(mapErrorToExitCode(result.error)).toBe(EXIT_USAGE);
    const { message } = result.error as ConfigError;
    expect(message).toContain(
      `${REQUIRED_MESSAGE} It could not be inferred from Git: Git could not read a repository at "`,
    );
    expect(message).toContain('$env:REPO_FULL_NAME = "owner/repo"');
  });

  test('never uses or prints the credentials in an origin URL', async () => {
    const repositoryPath = createRepository({
      origin: `https://x-access-token:${URL_SECRET}@github.com/octo/demo.git`,
    });

    const result = await runCli(repositoryPath, ['--output', 'stdout']);

    expect(result.error).toBeUndefined();
    expect(result.stdout).toContain(ORIGIN_COMPARE_LINK);
    expect(result.lookupTokens.length).toBeGreaterThan(0);
    expect(result.lookupTokens.every((token) => token === undefined)).toBe(
      true,
    );
    expect(`${result.logs}\n${result.stdout}`).not.toContain(URL_SECRET);
  });

  test('does not count origin credentials as authentication for a pull request', async () => {
    const repositoryPath = createRepository({
      origin: `https://x-access-token:${URL_SECRET}@github.com/octo/demo.git`,
    });

    const result = await runCli(repositoryPath, []);

    expect(result.error).toBeInstanceOf(ConfigError);
    expect((result.error as ConfigError).message).toBe(
      'GitHub authentication is required to create PR. Set GITHUB_TOKEN or GitHub App credentials.',
    );
    expect(result.createPR).not.toHaveBeenCalled();
  });
});
