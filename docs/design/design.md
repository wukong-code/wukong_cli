# Wukong Code product design

Wukong Code is an independent QA partner for developers. A useful result lets another person answer three questions. What did the user try? What happened? Can I verify the same behavior after a fix?

| Capability | Current status | What the developer can inspect |
|---|---|---|
| [Fiery Eyes](../releases/0.2.0.md) | Stable in 0.2.0 | Executed checks, risky changes, independent review status and a sanitized report |
| [Checklist and PR Gate](0.3.0-pr-gate.md) | Development preview | Required evidence for a frozen checklist or an explicitly selected commit range |
| [72 Transformations](0.3.0-72-transformations.md) | 0.3.0 source preview | Different user paths to the same goal, a reproducible failure and a replay against a candidate build |

## Interaction principles

- Start with the task the developer wants to verify. Existing changes can be checked without importing a conversation or starting a coding Loop.
- Keep the source of each claim visible. A newly skipped test is a risk signal. Restoring and running it can establish an actual defect.
- State what was observed. A narrow browser viewport does not establish physical device coverage. An unavailable service leaves the affected path unverified.
- Keep implementation and judgment independent. A model may identify a blocker but cannot override failed deterministic checks.
- Use the Wukong names to describe actions. Fiery Eyes inspects evidence. 72 Transformations changes a user condition or action. A role name, animation or model switch alone is insufficient.
- Keep user data local by default and explain any model transfer. Never rely solely on an icon, color or mascot animation to communicate a result.

## How the workflow evolved

The original local Loop joined writing, checking, reviewing and fixing. Later releases added [session handoff](cross-agent-resume.md), explicit completion criteria and checks against stale evidence. The [0.1.0 release](../releases/0.1.0.md) made this workflow recoverable and bounded. [0.1.2](../releases/0.1.2.md) made the CLI available under MIT. In 0.2.0, standalone checks and reviews became usable with changes made in any editor.

See the [user guide](../user-guide.md), [architecture](../tech/architecture.md) and [verification plan](../test/verification-cli-test-plan.md) for current behavior and proposed coverage.
