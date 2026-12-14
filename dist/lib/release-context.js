import { tryDetectLatestTag, tryDetectPrevTag, firstCommit, dateForRef, run, tryRun, } from './git.js';
import { readChangelog } from './changelog.js';
import { getProviderRuntimeConfig } from './app-config.js';
import { resolveGitHubAuth } from '../utils/github-auth.js';
import { normalizeReleaseName, versionFromRef } from '../utils/version.js';
import { releaseCompareUrlPattern, stripReleaseCompareReferences, usesReleaseReference, } from './changelog-links.js';
import { HEAD_REF } from '../constants/git.js';
import { DATE_YYYY_MM_DD_LEN } from '../constants/time.js';
/**
 * Resolve release refs, version, and date from CLI options and repository state.
 * @param cli Validated CLI options.
 * @param repoFullName Repository identifier in `owner/repo` format.
 * @returns Normalized release metadata used by the CLI workflow.
 */
export function resolveReleasePlan(cli, repoFullName) {
    const [owner, repo] = repoFullName.split('/');
    const releaseRef = cli.releaseTag || tryDetectLatestTag(cli.repoPath) || HEAD_REF;
    const version = cli.releaseName
        ? normalizeReleaseName(cli.releaseName)
        : versionFromRef(releaseRef);
    let compareRef;
    if (releaseRef === HEAD_REF) {
        const commitSha = run(['rev-parse', '--verify', 'HEAD^{commit}'], cli.repoPath);
        // WHY: Only use a version tag when it resolves to the exact selected commit.
        compareRef =
            [`v${version}`, version].find((versionTag) => {
                const tagSha = tryRun([
                    'rev-parse',
                    '--verify',
                    '--quiet',
                    `refs/tags/${versionTag}^{commit}`,
                ], cli.repoPath);
                return tagSha === commitSha;
            }) ?? commitSha;
    }
    const prevRef = tryDetectPrevTag(compareRef ?? releaseRef, cli.repoPath, version) ||
        firstCommit(cli.repoPath);
    const date = dateForRef(compareRef ?? releaseRef, cli.repoPath) ||
        new Date().toISOString().slice(0, DATE_YYYY_MM_DD_LEN);
    return {
        owner,
        repo,
        repoPath: cli.repoPath,
        changelogPath: cli.changelogPath,
        releaseRef,
        ...(compareRef ? { compareRef } : {}),
        version,
        prevRef,
        date,
    };
}
/**
 * Read the changelog and omit unused generated definitions for the target version.
 * @param changelogPath Path to the changelog file on disk.
 * @param version Release version without the leading `v`.
 * @param repository Current GitHub repository.
 * @param release Refs selected for the target release, when known.
 * @returns Existing changelog context with definitions still needed by prose.
 */
export function prepareExistingChangelog(changelogPath, version, repository, release) {
    const existing = readChangelog(changelogPath);
    if (usesReleaseReference(existing, version))
        return existing;
    return stripReleaseCompareReferences(existing, version, releaseCompareUrlPattern(repository, release && { ...release, version }));
}
/**
 * Resolve GitHub auth and provider API-key availability for the current run.
 * @param providerName Selected provider identifier.
 * @param owner Repository owner or org.
 * @param repo Repository name.
 * @param env Environment variables to inspect for provider credentials.
 * @returns Token and provider-key availability for the workflow.
 */
export async function resolveRunCredentials(providerName, owner, repo, appConfig) {
    const gitHubAuth = await resolveGitHubAuth(owner, repo, appConfig.github);
    return {
        token: gitHubAuth?.token,
        hasProviderKey: Boolean(getProviderRuntimeConfig(appConfig, providerName).apiKey),
    };
}
