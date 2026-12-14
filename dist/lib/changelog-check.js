import { diffChangelogLines } from './changelog-diff.js';
const MAX_REPORTED_DIFF_LINES = 40;
/**
 * Compare generated changelog content with the committed file.
 * @param params Changelog path, existence flag, and both content snapshots.
 * @returns Whether the file is in sync, out of date, or missing.
 */
export function evaluateChangelogCheck(params) {
    const { changelogPath, fileExists, actualChangelog, generatedChangelog } = params;
    if (!fileExists) {
        return { status: 'missing', changelogPath };
    }
    if (actualChangelog === generatedChangelog) {
        return { status: 'in-sync', changelogPath };
    }
    return {
        status: 'out-of-date',
        changelogPath,
        diffLines: diffChangelogLines(actualChangelog, generatedChangelog),
    };
}
/**
 * Format a failed check as an actionable error message with a diff preview.
 * WHY: CI logs must identify the stale file and the generated lines that differ
 * without requiring a separate dry-run invocation.
 * @param result Failed changelog check result.
 * @returns Error message suitable for stderr and exit-code handling.
 */
export function formatChangelogCheckFailure(result) {
    if (result.status === 'missing') {
        return `Changelog check failed: ${result.changelogPath} does not exist.`;
    }
    // WHY: The diff carries every unchanged line as context, so a preview cut
    // from the top can be all context when the drift sits deep in the file.
    // Only added and removed lines tell CI which lines to fix.
    const changedLines = result.diffLines.filter((line) => line.startsWith('+') || line.startsWith('-'));
    const displayedLines = changedLines.slice(0, MAX_REPORTED_DIFF_LINES);
    const remainingCount = changedLines.length - displayedLines.length;
    const preview = displayedLines.join('\n');
    const overflowNotice = remainingCount > 0
        ? `\n... (${remainingCount} more changed lines omitted)`
        : '';
    return [
        `Changelog check failed: ${result.changelogPath} is out of date.`,
        'Generated changelog differs from the committed file:',
        `${preview}${overflowNotice}`,
    ].join('\n');
}
