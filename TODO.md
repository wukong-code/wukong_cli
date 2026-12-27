# Wukong CLI discussion backlog

Updated December 27, 2026. Items and checkboxes retain their earlier status. This list records ideas and prior milestones. Only agreed work in a specific version plan is in scope for implementation.

[Roadmap](ROADMAP.md) · [0.2.0 Fiery Eyes](docs/releases/0.2.0.md) · [0.3.0 72 Transformations plan](docs/design/0.3.0-72-transformations.md)

## 0.2.1 · Local CLI reviewers and native packaging checks

Merged to main. Manual release pending.

- [x] Allow the SDK and Gate to use an authenticated local Claude, Codex or Gemini CLI as an independent reviewer. Support `--reviewer auto|provider|claude|codex|gemini`.
- [x] Detect local reviewer backends during initialization and support connectivity and status checks in `wukong provider test`.
- [x] Add `check:native:preflight` to CI for bundle and native asset checks.
- [ ] Decide separately whether to tag and release the six native builds.

## 0.2.2 · Local MCP server

Merged to main. Manual release pending.

- [x] Expose `wukong_check`, `wukong_gate` and `wukong_summary` through a local stdio server.
- [ ] Decide separately whether to tag and release the six native builds.

## 0.2.3 · Coding tool integrations

Merged to main. Manual release pending.

- [x] Configure, inspect and remove Claude Code Stop hooks, Cursor rules and MCP, and Codex project guidance and MCP.
- [ ] Decide separately whether to tag and release the six native builds.

## 0.2.4 · Objective import, deferred

Keep `gate --objective`. Revisit intent extraction from five session sources, issues or PRs and itemized review only if the [reconsideration criteria](docs/design/0.3.0-pr-gate.md#why-objective-import-was-deferred) are met.

## Earlier 0.3.0 proposal · PR Gate and GitHub Action

The [commit range and checklist preview](docs/design/0.3.0-pr-gate.md) remains available in development. The following proposals are outside the current version plan. Later version labels below record the original proposals.

- [x] Review an explicit base and head with `wukong gate --ci` and structured CI exit codes.
- [ ] Validate the distribution repository's Action on a live PR, including a single updated comment and the Check on the current head.
- [ ] Consider moving the visualizer and bundled Web assets out of the default CLI, SEA and npm distribution.
- [ ] Evaluate public integration guides for hooks, MCP and the Action, integration landing pages and portable website asset imports.

## Earlier 0.4.0 proposal · Team policy, unscheduled

- [ ] Explore a workspace binding and `wukong policy pull` for shared versioned rules and verification skills.
- [ ] Assess optional CI attestations for deterministic checks with `wukong gate --attest`.
- [ ] Keep the free local workflow independent of login, expired accounts and hosted service outages.

## Earlier 0.5.0 proposal · Governance and scale, unscheduled

- [ ] Evaluate version-pinned, digest-verified rule bundles via `wukong skill add <repo>`.
- [ ] Explore GitLab, Bitbucket and self-hosted runner support.
- [ ] Revisit legacy migration removal after confirming support windows and upgrades. Reduce the size of the goal and TUI entry points and retire the agent-core boundary baseline incrementally.

## 0.2.0 · Standalone Gate & Proof Foundation, released November 24, 2026

- [x] Discover toolchains and initialize project checks and review policy.
- [x] Provide explicit provider connectivity tests with classified results and sanitized output.
- [x] Run checks and risk scanning with `reviewer: not_run`.
- [x] Offer independent verification with `wukong gate` outside a Loop.
- [x] Render sanitized delivery summaries for the current Gate or a recorded result.
- [x] Simplify default CLI and TUI help while retaining advanced commands and compatibility behavior.
- [x] Support single-digest headless run plans and negative tests for secrets.
- [x] Align installer, npm postinstall and doctor guidance.
- [x] Complete the 0.2.0 release checks for six native builds, immutable release artifacts, public documentation and the website using `verify-stable-surfaces`.

## Archived decisions

- Automated tests and CI replaced the older fixed user script, manual terminal smoke tests and full session-source reruns as general release prerequisites.
- Keep the local Web UI, visualizer, Today, welcome styles, mascot animation, ship command, guard PATH shim, roles and swarm in maintenance mode.
- Earlier proposals for saved Preflight drafts, supervised pilots, parallel Loops and a local supervisor remain deferred or retired. Project checks use `.wukong/checks.json`.
