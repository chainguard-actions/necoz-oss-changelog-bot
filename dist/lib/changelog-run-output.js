import { formatChangelogConflict } from './changelog-compute.js';
import { ChangelogConflictError } from './errors.js';
/**
 * Finalize generated output and re-finalize only when WHY enrichment changes it.
 * WHY: WHY notes alter section markdown after normal post-processing. Running
 * finalization again preserves compare links and PR references without doing
 * duplicate work when enrichment is disabled or produces no change.
 * @param params Generated output, release context, and workflow adapters.
 * @returns Final LLM payload, full changelog content, and WHY diagnostics.
 */
export async function finalizeChangelogRunOutput(params) {
    if (params.outcome?.kind === 'no-changes') {
        return {
            llm: params.llm,
            updatedChangelog: params.existingChangelog,
            whyDiagnostics: {
                enabled: false,
                engine: params.cli.whyEngine,
                selectionDiagnostics: [],
                aiUsed: false,
                targetsFound: 0,
                prBodiesFetched: 0,
                skippedBeforeFetch: 0,
                skippedLowTrust: 0,
                notesRendered: 0,
                fallbackReasons: [],
            },
            outcome: params.outcome,
        };
    }
    const finalize = (llm) => params.deps.finalizeChangelogUpdate({
        owner: params.owner,
        repo: params.repo,
        version: params.version,
        prevRef: params.prevRef,
        releaseRef: params.releaseRef,
        existing: params.existingChangelog,
        llm,
        titleToPr: params.titleToPr,
        presentation: {
            headingLinkStyle: params.cli.headingLinkStyle,
            fullChangelog: params.cli.fullChangelog,
        },
    });
    let finalized = finalize(params.llm);
    const whyOutput = await params.deps.runWhyExtraction({
        cli: params.cli,
        llm: finalized.llm,
        draft: params.draft,
        changes: params.draft?.changes,
        assignments: params.draft?.assignments,
        changelogAiUsed: params.changelogAiUsed,
        provider: params.provider,
        hasProviderKey: params.hasProviderKey,
        whyExtractor: params.whyExtractor,
        hasWhyExtractorKey: params.hasWhyExtractorKey,
        owner: params.owner,
        repo: params.repo,
        token: params.token,
        githubApiBase: params.githubApiBase,
        fetchPRDetails: params.deps.fetchPRDetails,
        fetchIssueDetails: params.deps.fetchIssueDetails,
    });
    if (whyOutput.llm !== finalized.llm) {
        finalized = finalize(whyOutput.llm);
    }
    // WHY: Fail before --check compares, a dry run prints, or delivery writes,
    // so an unsafe regeneration never reaches the file. `--output stdout` only
    // prints the release section and never writes the changelog, so it still
    // succeeds (the Action's `release-notes` output relies on it).
    if (finalized.status === 'conflict' && params.cli.output !== 'stdout') {
        throw new ChangelogConflictError(formatChangelogConflict(params.version));
    }
    return {
        llm: finalized.llm,
        updatedChangelog: finalized.updated,
        whyDiagnostics: whyOutput.diagnostics,
        outcome: params.outcome,
        metadataDiagnostics: whyOutput.metadataDiagnostics,
    };
}
