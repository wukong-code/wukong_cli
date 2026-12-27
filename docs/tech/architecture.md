# Wukong Code architecture

Wukong Code is a local-first QA partner. Its CLI can check the current working tree without resuming the session that produced the change.

## Verification flow

1. `wukong init` discovers project commands and prepares local configuration. A developer reviews the commands and policy before running them.
2. `wukong check` executes project checks and scans the diff for risks. It records command results and reports `reviewer: not_run`. The scripts run with local permissions and may access the network.
3. `wukong gate` evaluates deterministic evidence, then requests an independent review when it can proceed. A fresh reviewer may identify more blockers but cannot approve failed deterministic checks.
4. `wukong gate --summary` renders the current verdict. `wukong summary` reads recorded results. Match the report to the revision and workspace state before relying on it.

The [0.2.0 release](../releases/0.2.0.md) calls this independent workflow Fiery Eyes. The [user guide](../user-guide.md) explains the difference between a warning, a working-tree check and a full Gate.

## Component boundaries

| Component | Responsibility |
|---|---|
| `apps/wukong` | Terminal UI, CLI and local server entry points. It consumes the public SDK. |
| `packages/node-sdk` | TypeScript SDK and harness for application access to runtime capabilities. |
| `packages/verification` | Project checks, risk scanning, evidence and verification decisions. |
| `packages/agent-core` | Agents, sessions, tools, skills, permissions, execution plans and records. |
| `packages/kosong` and `packages/kaos` | Model providers and file/process execution environments, respectively. |
| `packages/server` | Hosts sessions and exposes REST and WebSocket interfaces under `/api/v1`. |
| `apps/wukong-web` | Local browser client for those APIs. It does not import the agent engine. |
| `packages/oauth` and `packages/telemetry` | Authentication helpers and the optional client [telemetry contract](../operations/cli-telemetry.md). |
| `apps/vis` | Session and replay debugging. |

The CLI and browser client must not depend directly on `packages/agent-core`. Keep model credentials, session data and local evidence out of public reports. Review provider settings before sending any project context to a model.

## Coding and handoff

A bounded Loop can implement a change, run the agreed checks, review the result and retry within its limits. A stopped or paused Loop is distinct from a completed Gate verdict. [External session handoff](../design/cross-agent-resume.md) imports context on request. It does not transfer trust or fresh evidence.

## Development previews and proposals

- The local MCP server in development exposes checks, a Gate and recorded summaries. Project-level client integrations are separate from the stable 0.2.0 command set.
- The [PR and checklist preview](../design/0.3.0-pr-gate.md) binds evidence to explicit requirements or a committed diff. A missing observation still needs to be reported even if a command exits successfully.
- The [0.3.0 source preview](../design/0.3.0-72-transformations.md) uses a lazy Playwright driver and a fresh Chromium context per attempt. The CLI and MCP handlers share the same task store, case schema and comparison logic in `apps/wukong/src/cli/lib/explore`. Replay runs frozen operations without asking a planner. The bundled local Web client is a different component.

Keep a model suggestion, an observed browser result and an independent Gate verdict separate in every client. See the [verification plan](../test/verification-cli-test-plan.md) for acceptance cases.
