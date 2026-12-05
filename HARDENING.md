<!-- markdownlint-disable -->

# Hardening Report: necoz-oss--changelog-bot/v0.13.1

> This file was generated automatically by the hardening agent.

**Policy SHA:** `374911c4be584df24e6da57af2d990570ef0f859`

**Test Policy SHA:** `843adf9e4b8f85d0c08b27b9d0b09dd094b54702`

**Harden Agent Version:** `2`

Action **necoz-oss--changelog-bot/v0.13.1** was hardened automatically. 1 finding(s) were identified and resolved across 1 iteration(s).

## Findings Fixed

### unpinned-uses (severity: high)

action.yml has a composite step that uses a mutable tag instead of a full 40-character commit SHA: `uses: actions/setup-node@v7` (line 107). Pin it to a commit SHA, e.g. `actions/setup-node@<40-hex-sha> # v7`.

Locations:

- `action.yml:107`

## Iteration Notes

### Iteration 1

**Fixes applied:** unpinned-uses

**Notes:**

Pinned actions/setup-node@v7 to commit SHA 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce (# v7) in action.yml. It was the only uses: reference in the file.

