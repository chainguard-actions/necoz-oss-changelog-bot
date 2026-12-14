import { DEFAULT_PR_LABELS, PR_BRANCH_PREFIX, PR_TITLE_PREFIX, } from '../constants/changelog.js';
import { DEFAULT_OUTPUT_DESTINATION } from '../constants/delivery.js';
import { resolveChangelogRunDependencies, } from './changelog-run-dependencies.js';
import { writeDryRunOutput, } from './changelog-dry-run.js';
import { resolveChangelogRunInput } from './changelog-run-input.js';
import { finalizeChangelogRunOutput } from './changelog-run-output.js';
import { readChangelogSnapshot } from './changelog-file.js';
import { evaluateChangelogCheck, formatChangelogCheckFailure, } from './changelog-check.js';
import { ChangelogDriftError } from './errors.js';
import { mergeMetadataDiagnostics } from '../utils/metadata-diagnostics.js';
/**
 * Execute the changelog generation workflow for already-parsed CLI options.
 * WHY: Keeping orchestration here makes `runCli` small and gives tests a seam
 * for replacing shell/network dependencies.
 * @param params CLI options, app config, optional logger, and optional dependency overrides.
 * @returns Promise that resolves after dry-run output or PR creation completes.
 */
export async function executeChangelogRun(params) {
    const destination = params.cli.output ?? DEFAULT_OUTPUT_DESTINATION;
    const defaultLog = destination === 'stdout' ? console.error : console.log;
    const { cli, appConfig, log = defaultLog } = params;
    const deps = resolveChangelogRunDependencies(params.deps);
    const { provider, releasePlan, mergedPullRequests, existingChangelog, commitList, token, hasProviderKey, whyExtractor, hasWhyExtractorKey, pullRequestsBySha, releaseBody, prNumbersBySha, titleToPr, customInstructionsResolution, providerConfig, metadataDiagnostics: inputMetadataDiagnostics, } = await resolveChangelogRunInput({
        cli,
        appConfig,
        deps,
    });
    const { owner, repo, changelogPath, releaseRef, version, prevRef, date } = releasePlan;
    const customInstructions = customInstructionsResolution.instructions;
    const llmOutput = await deps.buildChangelogLlmOutput({
        owner,
        repo,
        version,
        date,
        releaseRef,
        prevRef,
        releaseBody,
        language: cli.language,
        audience: cli.audience,
        customInstructions,
        existingChangelog,
        commitList,
        prs: mergedPullRequests,
        prMapBySha: prNumbersBySha,
        pullRequestsBySha,
        titleToPr,
        provider,
        providerConfig,
        hasProviderKey,
        token,
        githubApiBase: appConfig.github.apiBase,
        noAi: cli.noAi,
        requireProvider: cli.requireProvider,
        failOnLlmError: cli.failOnLlmError,
    });
    const finalizedOutput = await finalizeChangelogRunOutput({
        cli,
        llm: llmOutput.llm,
        draft: llmOutput.draft,
        changelogAiUsed: llmOutput.aiUsed,
        provider,
        hasProviderKey,
        whyExtractor,
        hasWhyExtractorKey,
        owner,
        repo,
        version,
        prevRef,
        releaseRef: releasePlan.compareRef ?? releaseRef,
        existingChangelog,
        titleToPr,
        token,
        githubApiBase: appConfig.github.apiBase,
        outcome: llmOutput.outcome,
        deps,
    });
    const { llm, updatedChangelog, whyDiagnostics } = finalizedOutput;
    const metadataDiagnostics = mergeMetadataDiagnostics(inputMetadataDiagnostics, finalizedOutput.metadataDiagnostics);
    if (cli.check) {
        const changelogSnapshot = readChangelogSnapshot(changelogPath);
        const checkResult = evaluateChangelogCheck({
            changelogPath,
            fileExists: changelogSnapshot.exists,
            actualChangelog: changelogSnapshot.content,
            generatedChangelog: updatedChangelog,
        });
        // WHY: A no-changes run would write nothing, so an existing file is already
        // current even when prepareExistingChangelog normalized its bottom link.
        if (checkResult.status !== 'in-sync' &&
            !(checkResult.status === 'out-of-date' &&
                llmOutput.outcome?.kind === 'no-changes')) {
            throw new ChangelogDriftError(formatChangelogCheckFailure(checkResult));
        }
        log(`${changelogPath} is up to date.`);
        return;
    }
    if (cli.dryRun) {
        writeDryRunOutput({
            cli,
            log,
            providerName: provider.name,
            modelName: providerConfig.model,
            changelogAiUsed: llmOutput.aiUsed,
            fallbackReasons: llmOutput.fallbackReasons,
            customInstructionsResolution,
            customInstructions,
            hasProviderKey,
            whyDiagnostics,
            updated: updatedChangelog,
            outcome: llmOutput.outcome,
            metadata: metadataDiagnostics,
        });
        return;
    }
    const branch = `${PR_BRANCH_PREFIX}${version}`;
    await deps.deliverChangelog({
        destination,
        releaseSectionMarkdown: finalizedOutput.llm.new_section_markdown,
        updatedChangelog,
        changelogPath,
        version,
        token,
        deliveryMetadata: {
            owner,
            repo,
            baseBranch: cli.baseBranch,
            branchName: branch,
            title: llm.pr_title || `${PR_TITLE_PREFIX}${version}`,
            body: llm.pr_body || '',
            labels: llm.labels ?? [...DEFAULT_PR_LABELS],
        },
        outcome: llmOutput.outcome,
    }, {
        ensureGithubTokenRequired: deps.ensureGithubTokenRequired,
        writeChangelog: deps.writeChangelog,
        createPR: deps.createPR,
        writeStdout: deps.writeStdout,
        log,
    });
}
