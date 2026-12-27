---
name: pre-changelog
description: Preview the CLI changelog from a release PR in memory. Never write preview files to the public repository.
---

# Pre-Changelog

Preview the user-facing changelog of an open release PR in chat before it is merged. A Chinese translation may be shown privately on request. This skill writes no files and commits nothing.

This skill reuses `sync-changelog`'s extraction and classification rules. Read `sync-changelog` first; only the data source (release PR diff instead of a published `CHANGELOG.md`) and the output (preview instead of docs files) differ.

## Workflow

### 1. Locate the release PR

```bash
gh pr list --state open --search "ci: release packages in:title" \
  --json number,title,url,headRefName,baseRefName
```

Pick the one with `headRefName: changeset-release/main`; record `number`, `url` as `<RELEASE>`. If none is open, nothing to preview — stop.

### 2. Read the pre-generated CLI changelog block

changesets already pre-generates `apps/wukong/CHANGELOG.md` inside the release PR. Extract the new version block from the diff:

```bash
gh api repos/wukong-code/wukong_cli/pulls/<RELEASE>/files \
  --jq '.[] | select(.filename=="apps/wukong/CHANGELOG.md") | .patch'
```

Take the added lines (`+`) from the top `## <version>` down to (but not including) the next `## `. That is the version block to preview.

If the CLI changelog is not in the diff (for example an SDK-only release), stop and tell the user — there is no user-facing CLI changelog to preview.

### 3. Render the preview (reuse `sync-changelog`)

Process the version block exactly as `sync-changelog` does for the docs site, but only in memory:

- **Strip** (`sync-changelog` step 3): drop the H1, the `### Patch Changes` / `### Minor Changes` / `### Major Changes` subheadings, PR links, and commit-hash links; keep only each entry's body text.
- **Classify** (`sync-changelog` step 4): bucket into Features / Bug Fixes / Polish / Refactors / Other; order within each section by reader value.
- If a translation was requested, render it in chat only. Keep version numbers, technical terms and the section order intact.

If an upstream entry is not in English, flag it and stop (changeset entries must be English).

### 4. Output

Print the preview in chat. Mark the version as a preview until released. Use "None" for empty sections.

```text
Release PR <url>

## <version> (preview)

### Features
- ...

### Bug fixes
- ...
```

## Rules

- Read-only. Never write `CHANGELOG.md`, docs files, or commit anything.
- Classification and ordering follow `sync-changelog` exactly — do not reword or reclassify beyond what it specifies.
- If the release PR has no CLI changelog diff, report it and stop.
