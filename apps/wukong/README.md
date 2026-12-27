# @wukong.today/code

> Wukong Code is a local-first QA partner for developers. The CLI can verify a change independently of the agent that wrote it.

## Current Scope

This package owns the `wukong` executable. Current top-level commands include:

```sh
wukong
wukong init
wukong check
wukong gate --summary
wukong summary
wukong -p "summarize this repo"
wukong provider
wukong acp
wukong server
wukong web
wukong verify
wukong scan
wukong guard
wukong proof
wukong judge
wukong loop "ship the change" --dry-run
wukong login
wukong logout
wukong doctor
wukong export [sessionId]
wukong vis [sessionId]
wukong migrate
wukong upgrade
```

`wukong logout` attempts remote refresh-token revocation before removing the
local credential slot and managed account config. Local cleanup still runs
when revocation is unconfirmed; the command warns that the server session may
remain active instead of reporting a false remote success.

### Stable and preview commands

- **[v0.2.0 · Fiery Eyes](../../docs/releases/0.2.0.md)** runs project checks and scans changes. A full Gate also requires a fresh review. Inspect provider costs and data handling before running it.
- **[v0.3.0 · 72 Transformations](../../docs/design/0.3.0-72-transformations.md)** is opt-in. [Set up the browser driver](../../docs/releases/0.3.0.md). [Try the local browser demo](../../docs/user-guide.md#try-72-transformations-from-source) with the experimental flag enabled.
- The [checklist and PR Gate preview](../../docs/design/0.3.0-pr-gate.md) uses separate experimental flags. Test the installed executable's help before using preview switches.

The bounded local Loop, Resume, verification criteria and advanced diagnostics
remain available. The CLI does not supply hosted inference or a complete shell sandbox.
See the [user guide](../../docs/user-guide.md) for verification, permissions and recovery.

## Provider Catalog Availability

Provider discovery first reads the models.dev-compatible catalog configured by
`WUKONG_CODE_CATALOG_URL` (default:
`https://modelpricelab.com/api.json`). If that source is unavailable, Wukong
tries `https://models.dev/api.json`. The source contains a final snapshot path,
but the official v0.0.22 native archives omitted the snapshot because of a
release-profile defect. Do not promise offline provider discovery for that
published binary. Release workflows since 0.1.0 embed the snapshot and ZIP-smoke
provider discovery; the published 0.1.1 macOS ARM64 binary was confirmed to
contain it on 2026-10-02. This does not repair the already published v0.0.22
asset.

Passing `--url` to `wukong provider catalog list` or
`wukong provider catalog add` disables fallback so custom catalogs fail
explicitly.

## Development

From the monorepo root:

```sh
pnpm install
pnpm -C apps/wukong run dev:cli-only --help
pnpm -C apps/wukong run dev
pnpm --filter @wukong.today/code run typecheck
```

The package runtime engine is `>=22.19.0`; the monorepo development engine is stricter and currently requires Node.js `>=24.15.0`.

## Package Name

The published package name is `@wukong.today/code`.

The monorepo workspace uses the same `@wukong.today/code` name. Do not use the
historical `@wukong/wukong` or legacy `@wukong.today/wukong-cli` names in new
commands or documentation.

## Repository

- Root docs: [../../docs/README.md](../../docs/README.md)
- [Architecture and verification flow](../../docs/tech/architecture.md)

## Acknowledgments

Wukong Code builds on and learns from many open projects — see
[Acknowledgments](../../README.md#acknowledgments) in the root README.
