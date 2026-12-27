# Wukong Web

Wukong Code’s local browser client connects to the same **server** as the TUI (`apps/wukong`) over REST + WebSocket. It is built with Vue 3, Vite and TypeScript. The [72 Transformations plan](../../docs/design/0.3.0-72-transformations.md) concerns testing a developer’s web app. This client displays Wukong sessions.

---

## Quick start

```bash
# 1) Against a REAL server (the server must be running and reachable)
WEB_PORT=5197 WUKONG_SERVER_URL=http://192.0.2.10:58627 pnpm -C apps/wukong-web run dev

# 2) Offline / no server — a stub that fakes the server API + event stream
WUKONG_STUB_WEB_URL=http://127.0.0.1:5175/#token=stub-local \
  pnpm -C apps/wukong-web run dev:stub
# then, in another shell:
WUKONG_SERVER_URL=http://127.0.0.1:58627 pnpm -C apps/wukong-web run dev

# checks
pnpm -C apps/wukong-web run typecheck     # vue-tsc --noEmit
pnpm -C apps/wukong-web run test          # vitest (pure logic only)
pnpm -C apps/wukong-web run build         # vite build
```

Open the `Open Web UI` URL printed by `dev:stub`. The default Vite port is
`5175`; the default stub bearer token is `stub-local` and is only for local
development. If you override the web port, stub port, or token, also set
`WUKONG_STUB_WEB_URL` and `WUKONG_SERVER_URL` so the printed URL and Vite proxy
remain aligned.

### How it connects to the server

The browser cannot reach the server cross-origin (no CORS), so Vite **same-origin
proxies** `/api/v1` (HTTP + WS) to the server (`vite.config.ts`):

| env var           | default                  | meaning                                  |
| ----------------- | ------------------------ | ---------------------------------------- |
| `WEB_PORT`        | `5175`                   | port the dev server listens on           |
| `WUKONG_SERVER_URL` | `http://127.0.0.1:58627`  | where `/api/v1` (and `/api/v1/ws`) is forwarded |

> Behind a corporate HTTP proxy, also set `NO_PROXY=<server-host>` (for example,
> `NO_PROXY=127.0.0.1,localhost`) so the proxy forward reaches the server directly.

---

## Architecture

A strict one-direction data flow; components never touch the network or the
reducer — they consume computed view props and call actions.

```
server (REST + WS)
  └─ src/api/daemon/client.ts      REST adapter  (envelope → AppX types)
  └─ src/api/daemon/ws.ts          WS frames → classify → projector/reducer
       └─ agentEventProjector.ts   RAW agent-core events → AppEvent[]
       └─ eventReducer.ts          AppEvent[] → state
  └─ src/composables/useWukongWebClient.ts   the ONLY place that imports api + state;
                                           exposes computed view props + actions
  └─ src/components/*.vue          render props, emit intents (no api access)
```

> The directory name `src/api/daemon/` is historical and kept to minimise
> diff churn; conceptually it is the **server** adapter.

- **Adapter** (`src/api/`): wire types are snake_case; `AppX` types are camelCase.
  `config.ts` builds `/api/v1` URLs.
- **Event projector** (`agentEventProjector.ts`): the server streams **raw
  agent-core events** (no `event.` prefix). `classifyFrame` routes raw vs
  protocol (`event.*`) frames; the projector converts them to `AppEvent`s.
- **i18n** (`src/i18n/`): vue-i18n, en/zh, per-namespace flat camelCase keys.
  Detect order: `localStorage('wukong-locale')` → `navigator.language` → `en`.
---

## Server contract — non-obvious notes

The server's wire protocol has a few things that will bite you if forgotten:

- **Envelope:** every response is `{ code, msg, data, request_id }` and the HTTP
  status is **always 200** — check `code` (0 = ok), not the status.
- **Prompts require five fields.** `POST /sessions/{id}/prompts` must carry
  `{ content, model, thinking, permission_mode, plan_mode }`. The web fills these
  from settings (model ← session/`default_model`, thinking/permission/plan ← the
  StatusLine controls). Sending only `{ content }` → `40001 model …`.
- **Creating a session needs a *registered* workspace.** `workspace_id` must be a
  `wd_<slug>_<hash>` id that exists in the server's registry. Sessions get one
  auto-assigned by cwd, but it isn't *registered* until you `POST /workspaces
  { root }` (idempotent). The web registers on demand before `createSession`
  (otherwise: `workspace not found: wd_…`).
- **Persisted sessions are directly promptable** — selecting an old session and
  sending a message just works; there is **no `:activate` step**.
- **Workspaces** = real folders. `GET/POST/PATCH/DELETE /workspaces`,
  `GET /fs:browse?path=`, `GET /fs:home` back the rail + folder picker.

## Release & deployment

Wukong Web is **not published as a standalone package**. It ships as the built-in
web UI of the `wukong` CLI (`apps/wukong`).

### Current release flow

1. **Develop** — `pnpm -C apps/wukong-web run dev`.
2. **Build** — `pnpm -C apps/wukong-web run build` produces `apps/wukong-web/dist`.
3. **Bundle into CLI** — `pnpm -C apps/wukong run build` runs
   `scripts/copy-web-assets.mjs`, which copies `apps/wukong-web/dist` into
   `apps/wukong/dist-web`.
4. **Package** — `.github/workflows/_native-build.yml` builds the web app before
   producing each native Wukong archive. `dist-web` is also listed in the
   `@wukong.today/code` package `files`, so any package build contains the same
   bundled UI.
5. **Release** — `.github/workflows/publish-binary.yml` stages, verifies, and
   publishes the six-platform archives through the public distribution repo.
6. **Serve** — `wukong server run` / `wukong web` serves `dist-web` from the
   installed package.

The web UI does not display its own package version or build commit. It is
bundled into the CLI package and follows the published `@wukong.today/code`
release.

### Suggested improvements

- **Keep the current coupling for now.** Bundling this local client with the
  CLI keeps installs
  self-contained and avoids cross-origin/CORS complexity.
- **Add an independent web-deploy workflow only when needed.** If a public
  standalone web deployment is required later, create
  `.github/workflows/web-deploy.yml` that builds `apps/wukong-web` and uploads
  `dist/` to the chosen static host (S3/CloudFront, Cloudflare Pages, Vercel,
  etc.). Until then, do not maintain a separate deploy target.
- **Keep versioning owned by the CLI release.** `apps/wukong-web/package.json`
  remains internal workspace metadata; do not surface it as a separate user
  version unless the web app becomes an independently published product.
- **Ensure the web build is exercised in CI.** The root `build` script already
  builds every workspace, so `pnpm run build` in CI covers `apps/wukong-web`.
  Keep it that way; do not bypass the web build in release pipelines.
