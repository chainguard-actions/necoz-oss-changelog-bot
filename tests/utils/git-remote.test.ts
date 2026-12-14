import { describe, expect, test } from '@jest/globals';
import {
  gitHostsForApiBase,
  parseGitHubRemoteUrl,
} from '@/utils/git-remote.js';

const GITHUB_HOSTS = gitHostsForApiBase('https://api.github.com');

describe('utils/git-remote.parseGitHubRemoteUrl', () => {
  test.each([
    ['https://github.com/octo/demo', 'github.com', 'octo', 'demo'],
    ['https://github.com/octo/demo.git', 'github.com', 'octo', 'demo'],
    ['https://github.com/octo/demo/', 'github.com', 'octo', 'demo'],
    ['https://github.com/octo/demo.git/', 'github.com', 'octo', 'demo'],
    ['http://github.com/octo/demo.git', 'github.com', 'octo', 'demo'],
    ['https://github.com:443/octo/demo.git', 'github.com', 'octo', 'demo'],
    ['https://GitHub.com/Octo/Demo.git', 'github.com', 'Octo', 'Demo'],
    ['ssh://git@github.com/octo/demo.git', 'github.com', 'octo', 'demo'],
    ['ssh://git@github.com:22/octo/demo', 'github.com', 'octo', 'demo'],
    ['ssh://git@GitHub.COM/octo/demo', 'github.com', 'octo', 'demo'],
    [
      'ssh://git@ssh.github.com:443/octo/demo.git',
      'ssh.github.com',
      'octo',
      'demo',
    ],
    ['git@github.com:octo/demo.git', 'github.com', 'octo', 'demo'],
    ['git@github.com:octo/demo', 'github.com', 'octo', 'demo'],
    ['git@github.com:/octo/demo.git', 'github.com', 'octo', 'demo'],
    ['github.com:octo/demo.git', 'github.com', 'octo', 'demo'],
    ['org-1234@github.com:octo/demo.git', 'github.com', 'octo', 'demo'],
    [
      'git@github.com:my-org/my_repo.js.git',
      'github.com',
      'my-org',
      'my_repo.js',
    ],
  ])('reads %s', (remoteUrl, host, owner, repo) => {
    expect(parseGitHubRemoteUrl(remoteUrl, GITHUB_HOSTS)).toEqual({
      status: 'github',
      repository: { host, owner, repo },
    });
  });

  test.each([
    'https://x-access-token:s3cr3t@github.com/octo/demo.git',
    'https://octocat:s3cr3t@github.com/octo/demo',
    'ssh://s3cr3t@github.com/octo/demo.git',
  ])('drops the credentials in %s', (remoteUrl) => {
    const parsedRemote = parseGitHubRemoteUrl(remoteUrl, GITHUB_HOSTS);

    expect(parsedRemote).toEqual({
      status: 'github',
      repository: { host: 'github.com', owner: 'octo', repo: 'demo' },
    });
    expect(JSON.stringify(parsedRemote)).not.toContain('s3cr3t');
  });

  test.each([
    ['https://gitlab.com/octo/demo.git', 'gitlab.com'],
    ['git@gitlab.com:octo/demo.git', 'gitlab.com'],
    ['https://user:s3cr3t@bitbucket.org/octo/demo.git', 'bitbucket.org'],
    ['https://github.com.example.net/octo/demo', 'github.com.example.net'],
    ['https://notgithub.com/octo/demo', 'notgithub.com'],
    ['git@gh:octo/demo.git', 'gh'],
  ])('reports %s as an unsupported host', (remoteUrl, host) => {
    expect(parseGitHubRemoteUrl(remoteUrl, GITHUB_HOSTS)).toEqual({
      status: 'unsupported-host',
      host,
    });
  });

  test.each([
    '',
    'origin',
    'https://github.com/octo',
    'https://github.com/octo/demo/tree/main',
    'https://github.com/octo/demo.git?ref=main',
    'https://github.com/octo/demo#readme',
    'https://github.com//octo/demo',
    'https://github.com/octo/.git',
    'https://github.com/octo/demo%20app',
    'git@github.com:octo',
    'git@github.com:octo/demo/extra.git',
    'git@github.com:../demo',
    'git@github.com:octo/..',
    'git://github.com/octo/demo.git',
    'file:///srv/git/demo.git',
    '/srv/git/demo.git',
    '../demo',
    './mirrors/git@github.com:octo/demo.git',
    'my.s3cr3t.token:pwvalue@github.com:octo/demo.git',
    'ghp_s3cr3tvalue:x-oauth-basic@github.com:octo/demo.git',
    'C:/repos/demo',
    String.raw`C:\repos\demo`,
    String.raw`\\server\share\demo.git`,
  ])('does not read %j as a GitHub repository', (remoteUrl) => {
    expect(parseGitHubRemoteUrl(remoteUrl, GITHUB_HOSTS)).toEqual({
      status: 'unrecognized',
    });
  });

  test('reads a GitHub Enterprise Server remote only on its own host', () => {
    const enterpriseHosts = gitHostsForApiBase(
      'https://ghe.example.com/api/v3',
    );

    expect(
      parseGitHubRemoteUrl(
        'git@ghe.example.com:octo/demo.git',
        enterpriseHosts,
      ),
    ).toEqual({
      status: 'github',
      repository: { host: 'ghe.example.com', owner: 'octo', repo: 'demo' },
    });
    expect(
      parseGitHubRemoteUrl('https://github.com/octo/demo.git', enterpriseHosts),
    ).toEqual({ status: 'unsupported-host', host: 'github.com' });
  });
});

describe('utils/git-remote.gitHostsForApiBase', () => {
  test.each([
    ['https://api.github.com', ['github.com', 'ssh.github.com']],
    ['https://api.github.com/', ['github.com', 'ssh.github.com']],
    ['https://ghe.example.com/api/v3', ['ghe.example.com']],
    ['https://GHE.Example.com/api/v3/', ['ghe.example.com']],
    ['https://api.example.com/api/v3', ['api.example.com']],
    ['https://api.acme.ghe.com', ['acme.ghe.com']],
    ['ghe.example.com', []],
  ])('maps %s to %j', (apiBase, hosts) => {
    expect(gitHostsForApiBase(apiBase)).toEqual(hosts);
  });
});
