# Wukong Code roadmap

Updated December 27, 2026. [0.2.0 Fiery Eyes](docs/releases/0.2.0.md) introduced the verification workflow. [0.3.0 72 Transformations](docs/design/0.3.0-72-transformations.md) is the [current stable release](docs/releases/0.3.0.md). Browser exploration is experimental.

## What Wukong does for developers

Wukong Code is an independent QA partner for developers. It helps answer two questions. What evidence supports a change? What would happen if someone used the product a different way?

| Capability | Developer question | Status |
|---|---|---|
| **Fiery Eyes** | Which checks actually ran? What did they miss? | Shipped in 0.2.0. Rerun project checks, inspect risks, request a fresh review and read a sanitized report. This remains a core capability in 0.3.0. |
| **72 Transformations** | Where might a user get stuck? Can I reproduce it? | Opt-in experiment in 0.3.0. Try different paths through a local web app and use Fiery Eyes to verify each finding and fix. |
| Parallel exploration | Which paths can run independently? | A future option after a single scenario can be isolated, replayed and stopped safely. |

Our goal is to involve an independent QA agent as soon as a developer describes a requirement. The developer, Codex or Claude Code implements the change. Wukong would try the product, show how to reproduce a failure and repeat the same steps after a fix. A bounded local Loop and read-only session handoff remain available for coding tasks.

## Current release

### 0.2.0 · Fiery Eyes

The official release name is **Standalone Gate & Proof Foundation**. Verification can run independently of the coding session.

- `wukong init` discovers project commands and creates local configuration. Inspect the scripts before running them. Use `--test-provider` to request a connectivity test.
- `wukong provider test` checks a configured provider without printing credentials or raw response bodies.
- `wukong check` runs deterministic commands and scans the diff for risks. Project scripts can use the network. The reviewer stays `not_run`. In the [login example](docs/user-guide.md#catch-a-skipped-login-test), a test run exits 0 while a newly skipped test hides a lockout bug.
- `wukong gate` combines checks, risk scanning and fresh-context review. A full run returns `PASS`, `NEEDS_WORK` or `ERROR`.
- `wukong gate --summary` reports the current run. `wukong summary` reads recorded results. Check the revision and any missing evidence before sharing a card.
- The default help focuses on eight commands. `wukong help --all` lists advanced tools. Headless Loops support a single approval digest for a saved run plan.

## Development work since 0.2.0

The following milestones describe source changes. They are not promises about what the 0.2.0 binary contains. Check the installed executable's help before relying on a preview.

| Milestone | Status and scope |
|---|---|
| 0.2.1 | In source. Use an authenticated local Claude, Codex or Gemini CLI as a reviewer where available. Initialization and provider tests can detect these tools. Native bundle checks run earlier in CI. |
| 0.2.2 | In source. The local stdio MCP server exposes `wukong_check`, `wukong_gate` and `wukong_summary`. |
| 0.2.3 | In source. Codex uses project guidance and MCP. Claude Code can request checks or a Gate from its Stop hook. Cursor uses rules and MCP. Configuration alone does not verify a real client session. |
| 0.2.4 | Deferred. Keep an explicit objective for the Gate. Review the [comparison and reconsideration criteria](docs/design/0.3.0-pr-gate.md#why-objective-import-was-deferred) before revisiting automatic intent import. |

The [checklist, PR Gate and Action](docs/design/0.3.0-pr-gate.md) remain a separate development preview. Live GitHub write-back still needs verification.

## 0.3.0 · 72 Transformations

*Let Wukong try what you forgot to test.*

The [browser preview](docs/user-guide.md#try-72-transformations-from-source) starts with a local URL and one user goal. A useful result is a failure another developer can reproduce, a clear account of what worked, or an explanation of what could not be tested.

1. Start from a normal path. Change a meaningful condition such as clipboard permission, screen width or a repeated click. Record what the browser actually did.
2. Use Fiery Eyes to reproduce the issue in clean state and verify the fix with the same steps and assertions. Identify stale evidence, missing coverage and unrelated execution errors.
3. Let developers start a task from a terminal, Codex or Claude Code, retrieve the findings and request a replay by task ID. Preserve local replays. Preview a regression test in an existing project framework and require approval before writing it.

See the [version plan and acceptance criteria](docs/design/0.3.0-72-transformations.md) for scope. The [backlog](TODO.md) records discussion. A proposal or a checklist item alone does not authorize implementation.

## Engineering and release boundaries

- Project checks run before model review. A reviewer cannot override a deterministic failure. Missing required evidence or an unsuccessful review cannot justify a full Gate `PASS`.
- Keep writer and reviewer contexts separate. Reports should state exactly what ran and omit source, diffs, prompts, transcripts, credentials and absolute home paths by default.
- The MIT-licensed local CLI remains free. It uses the developer's chosen provider. Account services must not gate local checks, reviews or Loops. The public distribution repository holds installers, checksums, provenance, release documentation and the Action preview. Website operations remain private.
- Verify a patch with automated tests, type checks, lint, repository checks, six-platform packaging and installation and upgrade tests. For a minor release, add command, recovery and integration coverage. Breaking changes also require explicit approval, migration instructions and rollback checks.
- Keep release artifacts immutable. Verify checksums and provenance. Promote the tested build without rebuilding. A failed update must leave the prior installation usable. Version tags, releases, pushes and website deployments are separate decisions.
- The local Web UI, visualizer, Today, roles and swarm are in maintenance mode. Hosted coding, cloud scheduling, model resale, new PR automation and a desktop multitasking console are outside the 0.3.0 plan. Team policy, governance and isolated parallel runs have no committed release date.

## Earlier milestones

| Versions | What they established |
|---|---|
| 0.0.1–0.0.11 | Terminal UI, prompt mode, provider support, verification tools and native distribution |
| 0.0.12–0.0.18 | Bounded Loops, structured review and read-only handoff from five coding tools |
| 0.0.19–0.0.22 | Frozen acceptance criteria, reusable verification rules and evidence identity |
| 0.1.0–0.1.2 | Recoverable local Loops, budgets, workspace attribution, release provenance and the MIT edition |

See the [documentation index](docs/README.md) for release notes and current guides.
