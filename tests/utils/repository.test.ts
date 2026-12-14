import { describe, test, expect, jest } from '@jest/globals';
import { EXIT_USAGE } from '@/constants/errors.js';
import { loadAppConfig } from '@/lib/app-config.js';
import { ConfigError } from '@/lib/errors.js';
import type { GitRemoteSnapshot } from '@/lib/git.js';
import { escapeRegExp } from '@/utils/escape.js';
import { getRepoFullName, type GitRemoteReader } from '@/utils/repository.js';

describe('utils/repository.getRepoFullName', () => {
  test('returns REPO_FULL_NAME when set', () => {
    const config = loadAppConfig({ REPO_FULL_NAME: 'owner/repo' });

    const name = getRepoFullName(config);

    expect(name).toBe('owner/repo');
  });

  test('falls back to GITHUB_REPOSITORY when REPO_FULL_NAME is missing', () => {
    const config = loadAppConfig({ GITHUB_REPOSITORY: 'acme/tools' });

    const name = getRepoFullName(config);

    expect(name).toBe('acme/tools');
  });

  describe.each(['REPO_FULL_NAME', 'GITHUB_REPOSITORY'] as const)(
    '%s',
    (envName) => {
      test.each(['Owner-Name/repo_name.js', 'acme/repo.git'])(
        'preserves valid repository name %j',
        (repoFullName) => {
          const config = loadAppConfig({ [envName]: repoFullName });

          expect(getRepoFullName(config)).toBe(repoFullName);
        },
      );

      test.each([
        '',
        'owner',
        '/repo',
        'owner/',
        '/',
        '//',
        'owner/repo/extra',
        'owner//repo',
        ' /repo',
        'owner/ \t',
        ' owner/repo',
        'owner/repo\n',
      ])('rejects malformed repository name %j', (repoFullName) => {
        const config = loadAppConfig({ [envName]: repoFullName });

        expect(() => getRepoFullName(config)).toThrow(ConfigError);
        expect(() => getRepoFullName(config)).toThrow(
          'REPO_FULL_NAME or GITHUB_REPOSITORY is required (owner/repo).',
        );
      });
    },
  );

  test('throws usage error when neither env is set or invalid', () => {
    expect(() => getRepoFullName(loadAppConfig({}))).toThrow(ConfigError);

    try {
      getRepoFullName(loadAppConfig({}));
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).exitCode).toBe(EXIT_USAGE);
    }
  });

  test('throws usage error when value does not include a slash', () => {
    expect(() =>
      getRepoFullName(loadAppConfig({ REPO_FULL_NAME: 'invalid' })),
    ).toThrow(ConfigError);

    try {
      getRepoFullName(loadAppConfig({ REPO_FULL_NAME: 'invalid' }));
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).exitCode).toBe(EXIT_USAGE);
    }
  });
});

describe('utils/repository.getRepoFullName from the origin remote', () => {
  const REPO_PATH = 'workspace/project';
  const REQUIRED_MESSAGE =
    'REPO_FULL_NAME or GITHUB_REPOSITORY is required (owner/repo).';

  function createRemoteReader(remote: GitRemoteSnapshot | null) {
    return jest.fn<GitRemoteReader>(() => remote);
  }

  function originWith(...urls: string[]): GitRemoteSnapshot {
    return { remoteNames: ['origin'], urls };
  }

  function catchInferenceError(
    env: NodeJS.ProcessEnv,
    remote: GitRemoteSnapshot | null,
  ): ConfigError {
    try {
      getRepoFullName(
        loadAppConfig(env),
        REPO_PATH,
        createRemoteReader(remote),
      );
    } catch (error) {
      if (error instanceof ConfigError) return error;
      throw error;
    }
    throw new Error('Expected getRepoFullName to throw.');
  }

  test.each([
    { REPO_FULL_NAME: 'acme/tools' },
    { GITHUB_REPOSITORY: 'acme/tools' },
    { REPO_FULL_NAME: 'acme/tools', GITHUB_REPOSITORY: 'other/repo' },
  ])('keeps a set variable and never reads the remote: %j', (env) => {
    const readRemote = createRemoteReader(
      originWith('https://github.com/octo/demo.git'),
    );

    expect(getRepoFullName(loadAppConfig(env), REPO_PATH, readRemote)).toBe(
      'acme/tools',
    );
    expect(readRemote).not.toHaveBeenCalled();
  });

  test.each(['REPO_FULL_NAME', 'GITHUB_REPOSITORY'] as const)(
    'rejects an invalid %s instead of replacing it with the remote',
    (envName) => {
      const readRemote = createRemoteReader(
        originWith('https://github.com/octo/demo.git'),
      );
      const config = loadAppConfig({ [envName]: 'invalid' });

      expect(() => getRepoFullName(config, REPO_PATH, readRemote)).toThrow(
        new ConfigError(REQUIRED_MESSAGE),
      );
      expect(readRemote).not.toHaveBeenCalled();
    },
  );

  test('reads no remote when the caller passes no repository path', () => {
    const readRemote = createRemoteReader(
      originWith('https://github.com/octo/demo.git'),
    );

    expect(() =>
      getRepoFullName(loadAppConfig({}), undefined, readRemote),
    ).toThrow(new ConfigError(REQUIRED_MESSAGE));
    expect(readRemote).not.toHaveBeenCalled();
  });

  test('reads origin in the repository path when neither variable is set', () => {
    const readRemote = createRemoteReader({
      remoteNames: ['origin', 'upstream'],
      urls: ['git@github.com:octo/demo.git'],
    });

    expect(getRepoFullName(loadAppConfig({}), REPO_PATH, readRemote)).toBe(
      'octo/demo',
    );
    expect(readRemote).toHaveBeenCalledWith('origin', REPO_PATH);
  });

  test.each([
    { REPO_FULL_NAME: '' },
    { GITHUB_REPOSITORY: '' },
    { REPO_FULL_NAME: '', GITHUB_REPOSITORY: '' },
  ])('treats an empty variable as unset: %j', (env) => {
    const readRemote = createRemoteReader(
      originWith('https://github.com/octo/demo'),
    );

    expect(getRepoFullName(loadAppConfig(env), REPO_PATH, readRemote)).toBe(
      'octo/demo',
    );
  });

  test('explains an empty --repo-path without reading a remote', () => {
    const readRemote = createRemoteReader(null);

    expect(() => getRepoFullName(loadAppConfig({}), '', readRemote)).toThrow(
      `${REQUIRED_MESSAGE} It could not be inferred from Git: --repo-path is empty.`,
    );
    expect(readRemote).not.toHaveBeenCalled();
  });

  test('returns only owner/repo from a credential-bearing URL', () => {
    const readRemote = createRemoteReader(
      originWith(
        'https://x-access-token:ghs_s3cr3tvalue@github.com/octo/demo.git',
      ),
    );

    expect(getRepoFullName(loadAppConfig({}), REPO_PATH, readRemote)).toBe(
      'octo/demo',
    );
  });

  test('accepts several origin URLs that name the same repository', () => {
    const readRemote = createRemoteReader(
      originWith(
        'https://github.com/octo/demo.git',
        'git@github.com:Octo/Demo.git',
      ),
    );

    expect(getRepoFullName(loadAppConfig({}), REPO_PATH, readRemote)).toBe(
      'octo/demo',
    );
  });

  test.each([
    [null, 'check that it is a Git repository and that git is on PATH.'],
    [{ remoteNames: [], urls: [] }, 'has no "origin" remote (no remotes)'],
    [
      { remoteNames: ['fork', 'upstream'], urls: [] },
      'has no "origin" remote (remotes: fork, upstream)',
    ],
    [originWith(), 'Git could not read the URL of the "origin" remote'],
    [
      originWith('git@gitlab.com:octo/demo.git'),
      'the "origin" remote points to gitlab.com, not github.com (for GitHub Enterprise, set CHANGELOG_BOT_API_BASE).',
    ],
    [
      originWith('/srv/git/demo.git'),
      'the "origin" remote is not a GitHub repository URL such as https://github.com/OWNER/REPO or git@github.com:OWNER/REPO.git.',
    ],
    [
      originWith(
        'https://github.com/octo/demo.git',
        'https://github.com/acme/tools.git',
      ),
      'the "origin" remote has URLs for different repositories (octo/demo, acme/tools).',
    ],
  ])('explains why %j cannot name the repository', (remote, reason) => {
    const error = catchInferenceError({}, remote);

    expect(error.message).toMatch(
      new RegExp(
        `^${escapeRegExp(REQUIRED_MESSAGE)} It could not be inferred from Git: `,
      ),
    );
    expect(error.message).toContain(reason);
    expect(error.exitCode).toBe(EXIT_USAGE);
  });

  test('shows how to set REPO_FULL_NAME in bash, PowerShell and cmd', () => {
    const error = catchInferenceError({}, { remoteNames: [], urls: [] });

    expect(error.message).toContain('export REPO_FULL_NAME=owner/repo');
    expect(error.message).toContain('$env:REPO_FULL_NAME = "owner/repo"');
    expect(error.message).toContain('set REPO_FULL_NAME=owner/repo');
  });

  test.each([
    'https://x-access-token:ghs_s3cr3tvalue@gitlab.com/octo/demo.git',
    'ghp_s3cr3tvalue:x-oauth-basic@github.com:octo/demo.git',
    'my.s3cr3tvalue.token:pwvalue@github.com:octo/demo.git',
    'ghp_s3cr3tvalue:octo/demo.git',
    'https://x-access-token:ghs_s3cr3tvalue@github.com/octo',
  ])('never prints the remote URL or its credentials: %s', (remoteUrl) => {
    const error = catchInferenceError({}, originWith(remoteUrl));

    expect(error.message.toLowerCase()).not.toContain('s3cr3tvalue');
    expect(error.message).not.toContain(remoteUrl);
  });

  test.each(['CHANGELOG_BOT_API_BASE', 'GITHUB_API_BASE'] as const)(
    'reads a GitHub Enterprise Server remote when %s points to it',
    (envName) => {
      const readRemote = createRemoteReader(
        originWith('git@ghe.example.com:octo/demo.git'),
      );
      const config = loadAppConfig({
        [envName]: 'https://ghe.example.com/api/v3',
      });

      expect(getRepoFullName(config, REPO_PATH, readRemote)).toBe('octo/demo');
    },
  );

  test('reads a GHE.com remote through its api. subdomain', () => {
    const readRemote = createRemoteReader(
      originWith('https://acme.ghe.com/octo/demo.git'),
    );
    const config = loadAppConfig({
      CHANGELOG_BOT_API_BASE: 'https://api.acme.ghe.com',
    });

    expect(getRepoFullName(config, REPO_PATH, readRemote)).toBe('octo/demo');
  });

  test('refuses a github.com remote when the API base is GitHub Enterprise', () => {
    const error = catchInferenceError(
      { CHANGELOG_BOT_API_BASE: 'https://ghe.example.com/api/v3' },
      originWith('https://github.com/octo/demo.git'),
    );

    expect(error.message).toContain(
      'the "origin" remote points to github.com, not ghe.example.com.',
    );
  });

  test('explains an API base that is not a URL', () => {
    const error = catchInferenceError(
      { CHANGELOG_BOT_API_BASE: 'ghe.example.com' },
      originWith('https://github.com/octo/demo.git'),
    );

    expect(error.message).toContain(
      'CHANGELOG_BOT_API_BASE or GITHUB_API_BASE is not a valid URL, so the "origin" host cannot be checked.',
    );
  });
});
