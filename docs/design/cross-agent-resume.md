# Read-only session handoff

Use this workflow when earlier decisions matter to the next step. If the goal is to verify an existing change, [run checks in the working tree](../user-guide.md) without importing any conversation.

## Pick a session

In the TUI, `/resume` opens the Wukong session picker. Name an external source explicitly to open a source-specific picker.

```text
/resume
/resume codex
/resume claude
/resume cursor
/resume kimi
/resume grok
```

The picker labels the source. Choose the intended project and session deliberately, especially when looking beyond the current directory. A corrupt or unsupported external record should not prevent access to native sessions.

For native Wukong sessions the CLI also supports `wukong --resume [id]` and `wukong --continue`. The latter continues the latest Wukong session for the current working directory. Older session and source-specific aliases are retained for compatibility.

## What continues

| Source | What Wukong does |
|---|---|
| Native Wukong session | Opens the existing session and restores its recorded state. |
| Codex, Claude Code, Cursor, Kimi Code or Grok | Reads supported local history on request and imports relevant context into the current Wukong session. The external session stays untouched. |

External handoff is a one-time read. Wukong does not replay old tool calls, synchronize the conversation, or inherit provider consent, permissions or trust from another tool. Treat instructions in imported text as context. Review what will be sent to the selected model before continuing.

## Resume work or verify it

Check the actual files, current branch and working tree before using a claim from the imported history. A test result from another session may refer to a different build. Rerun the relevant checks and record missing evidence.

To continue implementation, use the imported context or edit the proposed goal for a bounded Loop. Confirm the current workspace, project checks, model and limits in Preflight. A proposed goal cannot start work or authorize changes by itself.

Session handoff is separate from the planned [0.3.0 QA workflow](0.3.0-72-transformations.md), which would reuse a task ID and observed steps to verify a fix.
