# Wukong Code Documentation

Wukong Code is an independent QA partner for developers. Start with a change you want to check.

- **[Fiery Eyes · 0.2.0](releases/0.2.0.md)** introduced standalone verification (Standalone Gate & Proof Foundation). Run project checks, inspect risks, request an independent review and share a sanitized summary.
- **[72 Transformations · 0.3.0](design/0.3.0-72-transformations.md)** is an opt-in feature of the current stable release. [Try a local page](user-guide.md#try-72-transformations-from-source) in Chromium, inspect the findings and verify a fix with the same steps.
- The [checklist and PR Gate preview](design/0.3.0-pr-gate.md) covers existing experimental verification tools. It does not implement browser exploration.

The CLI is free, MIT-licensed and local-first. Model-backed features use your chosen provider. The website and operations backend remain private.

## Start here

- [User Guide](user-guide.md)
- [CLI Use and Risk Notice](CLI-USE-AND-RISK.md)
- [0.3.0 Release Notes](releases/0.3.0.md)
- [0.2.0 Release Notes](releases/0.2.0.md)
- [0.1.2 Release Notes](releases/0.1.2.md)
- [Architecture](tech/architecture.md)
- [Automated Test Plan](test/verification-cli-test-plan.md)

## Operations

- [Updates & Announcements Contract](operations/updates-and-announcements.md)
- [CLI Telemetry Contract](operations/cli-telemetry.md)

## Design and development

- [Product design](design/design.md)
- [Cross-agent session handoff](design/cross-agent-resume.md)
- [72 Transformations version plan](design/0.3.0-72-transformations.md)
- [Checklist and PR Gate preview](design/0.3.0-pr-gate.md)

## Earlier releases

- [0.1.2](releases/0.1.2.md) · [0.1.1](releases/0.1.1.md) · [0.1.0](releases/0.1.0.md) · [0.1.0-rc.1](releases/0.1.0-rc.1.md)
- [0.0.22](releases/0.0.22.md) · [0.0.21](releases/0.0.21.md) · [0.0.20](releases/0.0.20.md) · [0.0.19](releases/0.0.19.md) · [0.0.18](releases/0.0.18.md) · [0.0.17](releases/0.0.17.md)
- [0.0.16](releases/0.0.16.md) · [0.0.15](releases/0.0.15.md) · [0.0.14](releases/0.0.14.md) · [0.0.13](releases/0.0.13.md) · [0.0.12](releases/0.0.12.md)

## Contributing to the documentation

Keep public documentation in English. Maintain translations, internal research and operational material in the private repository.

Before adding or publishing root Markdown or documentation source files, review their public suitability,
update [the document list](https://github.com/wukong-code/wukong_cli/blob/main/docs/public-documents.json), and run
`node scripts/check-public-docs.mjs`. The documentation build runs this check. Removing a sidebar entry does not make a document private.

## Roadmap and releases

- [Roadmap](https://github.com/wukong-code/wukong_cli/blob/main/ROADMAP.md)
- Releases: [wukong-code/wukong-code](https://github.com/wukong-code/wukong-code/releases)
