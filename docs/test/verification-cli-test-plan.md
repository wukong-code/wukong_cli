# CLI verification plan

This is a test design. Record the executable version, platform, input revision and observed results for each run. Keep stable behavior, source previews and proposals separate.

## 0.2.0 Fiery Eyes

| Case | Expected evidence |
|---|---|
| Initialize a trusted project | Inspect the generated checks and review policy. Verify provider tests require an explicit request. |
| Passing and failing project commands | Confirm actual execution, exit status, command output and risk findings. A successful `check` still reports `reviewer: not_run`. |
| [Newly skipped login test](../user-guide.md#catch-a-skipped-login-test) | Stage the file. Node reports two passes and one skip with exit 0. A normal check warns and exits 0. Strict mode exits 1. Neither invokes a model. Restore the test and confirm the lockout assertion fails. |
| Failed deterministic check | A model cannot convert the failure into a full Gate `PASS`. Identify the blocking check. |
| Missing checks, unavailable provider or unfinished review | Surface the missing evidence and execution status. Keep a local check distinct from full review. |
| Gate and summary | Verify `PASS`, `NEEDS_WORK` and `ERROR` correspond to exits 0, 1 and 2. Confirm the summary belongs to this run and does not expose credentials, source, absolute home paths or transcripts. |
| Recovery and handoff | Verify pause, resume, cancellation and limits. External session history must not transfer permissions, trigger old tools or substitute for current test results. |

## Source previews

Use the installed help to establish which build is under test. For the [PR Gate](../design/0.3.0-pr-gate.md), exercise explicit base and head revisions, a clean checkout, missing commits, a stale head and an empty range. Compare checks, missing requirements and execution errors separately. Confirm a changed snapshot invalidates previous evidence.

Exercise MCP and client integrations in isolation first. Record a simulated protocol exchange separately from a real application session. A mock Check or comment does not prove a live GitHub write.

## Planned 0.3.0 acceptance

| Stage | Cases | Required observation |
|---|---|---|
| Strengthen Fiery Eyes | Large diffs, staged and untracked files, harmless lookalikes, zero tests, truncation and pipeline failures | Correct file, line and evidence. Report limited coverage rather than inferring success. |
| 72 Transformations | Copy on a local download page with granted permission, denied permission, failed fallback, a narrow viewport and missing instrumentation | Compare the actual clipboard result and feedback. Record the control case. Distinguish real browser actions, emulation and component tests. |
| Independent discovery | Supply only the goal, allowed actions and baseline. Keep the solution and later regression tests hidden. | Record who suggested the variation, who ran it and what intervention was needed. |
| Verify a fix | Test original, repaired and reverted builds. Vary the artifact at the same revision and change an assertion. | Replay the same frozen case. Reject stale evidence. A startup failure is not a reproduced defect. |
| Coding clients | Start, retrieve and replay the same task in Codex and Claude Code independently. | Record real client evidence, missing model access, safe stopping, redaction and any untested path. |

See [the complete version plan](../design/0.3.0-72-transformations.md) for priorities, evidence requirements and release criteria.
