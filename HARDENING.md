<!-- markdownlint-disable -->

# Hardening Report: necoz-oss--changelog-bot/v0.13.0

> This file was generated automatically by the hardening agent.

**Policy SHA:** `374911c4be584df24e6da57af2d990570ef0f859`

**Test Policy SHA:** `843adf9e4b8f85d0c08b27b9d0b09dd094b54702`

**Harden Agent Version:** `2`

Action **necoz-oss--changelog-bot/v0.13.0** was hardened automatically. 1 finding(s) were identified and resolved across 1 iteration(s).

## Findings Fixed

### unpinned-uses (severity: high)

action.yml composite step references an action by a mutable tag rather than a full 40-character commit SHA: 'uses: actions/setup-node@v7'. Pin it to a commit SHA, for example 'actions/setup-node@<sha> # v7'.

Locations:

- `action.yml:107`

## Iteration Notes

### Iteration 1

**Fixes applied:** unpinned-uses

**Notes:**

Pinned actions/setup-node@v7 in action.yml to full SHA 949feb2413d6458794dcd2491c4babbbce0c15c1 (# v7), resolved with lookup_action_sha. There are no other uses: references in the action.

