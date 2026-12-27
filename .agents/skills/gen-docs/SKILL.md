---
name: gen-docs
description: Update Wukong CLI user documentation after meaningful code changes that affect product behavior or user experience.
---

# Gen Docs

## Overview

This public repository maintains its documentation in English. Keep Chinese editions and translations in the private documentation workspace. Never add them to the public working tree, including hidden directories and generated site assets.

Use this skill to update the corresponding documentation whenever the codebase has changes that affect product behavior or user experience.

For a **full pre-release audit** of all pages (detecting hallucinations and coverage gaps), use the `audit-docs` skill instead.

## Documentation layout

- `docs/` contains the English pages. Navigation lives in `docs/.vitepress/config.ts`.
- Follow the root `AGENTS.md`. Review additions in `docs/public-documents.json`.
- Public CLI release notes live in `docs/releases/`. The CLI package changelog and documentation package changelog have different scopes.

## Workflow

1. **Inspect changes**

   - `git log main..HEAD --oneline` — commits on the current branch
   - `git diff main..HEAD --stat` — file-level scope
   - `ls .changeset/*.md` (excluding `README.md`) — pending changeset entries
   - Read `CHANGELOG.md` and any subpackage `packages/*/CHANGELOG.md` for already-recorded entries.

2. **Understand user-facing impact**

   For each change, read the actual implementation when needed; **do not infer behavior from commit messages or PR titles alone**. Skip:

   - Internal refactors with no externally visible behavior change
   - Tests, CI, type-only changes
   - Tooling / build-system changes that do not change how users invoke the CLI

   If after the scan you conclude there is no user-facing impact, say so and stop.

3. **Check English release records**

   For a published version, compare the CLI changelog and release notes with the matching release. Keep unreleased features clearly labeled. Follow `sync-changelog` only for an explicitly requested post-release sync.

4. **Update user docs**

   Edit the affected English pages. Match terminology to the CLI and the surrounding guide.

   Cover all relevant sections:

   - Guides (getting-started, use cases, interaction, sessions, IDE integration)
   - Customization (skills, agents, MCP, hooks, plugins, etc.)
   - Configuration (config files, env vars, providers, data locations)
   - Reference (CLI subcommands, slash commands, keyboard shortcuts)
   - Release notes in `docs/releases/`, including affected users and migration steps for breaking changes

5. **Verify the public site**

   Run `node scripts/check-public-docs.mjs` and `pnpm --filter @wukong/docs run build`. Review the generated navigation and links. Handle any requested translation separately in the private workspace.

## Rules and conventions

- **Language**. Keep every public page, example and label in English.
- **Scope discipline**: Only update sections affected by the recent changes. Do not opportunistically rewrite unrelated docs.
- **Public examples**: Never write real internal endpoints, key names, account names, or service names into docs. Use neutral placeholders such as `https://api.example.com/v1`, `https://registry.example.com/v1/models/api.json`, `example.test`, and `YOUR_API_KEY`.
- Keep generated package changelogs separate from manually maintained English guides.

## Common mistakes

- Describing what code changed instead of what the user can now do (or can no longer do).
- Adding a new section heading per feature instead of weaving the change into existing prose.
- Writing a translation into the public documentation tree.
- Using language that differs from the installed CLI's actual help.
- Using real internal values in examples instead of neutral `example` placeholders.
