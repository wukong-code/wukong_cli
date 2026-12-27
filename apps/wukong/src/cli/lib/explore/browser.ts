import { existsSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { isSea } from 'node:sea';

import type { Browser, BrowserContext, Page, Route } from 'playwright-core';

import {
  denyClipboard,
  digest,
  ExplorationError,
  localAddress,
  viewport,
  type Recipe,
  type Task,
  type Variation,
} from './model';
import { safeText, type Inventory } from './planner';

export async function launchBrowser(home: string, timeout: number): Promise<Browser> {
  // Only load the driver from a trusted installation. Never resolve a package
  // from the application under test, or install dependencies automatically.
  const override = process.env['WUKONG_PLAYWRIGHT_ROOT'];
  const executablePath = process.env['WUKONG_CHROMIUM_EXECUTABLE'];
  if ((override && !isAbsolute(override)) || (executablePath && !isAbsolute(executablePath))) {
    throw new ExplorationError('Browser overrides must be absolute paths to trusted installations.');
  }
  const sidecar = join(override ?? join(home, 'tools', 'browser'), 'node_modules', 'playwright-core');
  let driver: typeof import('playwright-core');
  try {
    const load = createRequire(isSea() ? process.execPath : import.meta.url);
    if (override || existsSync(sidecar) || isSea())
      driver = load(sidecar) as typeof import('playwright-core');
    else driver = load('playwright-core') as typeof import('playwright-core');
  } catch {
    throw new ExplorationError(
      'Playwright Core is unavailable. Set WUKONG_PLAYWRIGHT_ROOT to a trusted installation containing node_modules/playwright-core.',
    );
  }
  try {
    return await driver.chromium.launch({
      headless: true,
      // The CLI and MCP host own cancellation and must finish the checkpoint.
      handleSIGINT: false,
      handleSIGTERM: false,
      timeout,
      executablePath,
      args: [
        '--disable-background-networking',
        '--disable-extensions',
        '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      ],
    });
  } catch {
    throw new ExplorationError(
      'Chromium failed to start. Install the matching headless shell or set WUKONG_CHROMIUM_EXECUTABLE.',
    );
  }
}

const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const STATIC = /\.(?:[cm]?js|css|woff2?|ttf|png|webp|jpe?g|svg|gif|ico|avif)$/iu;
const DEV_MODULE = /\.(?:[cm]?ts|[tj]sx|vue|svelte)$/iu;
const DEV_CLIENTS = new Set(['/@vite/client', '/@react-refresh']);
const PAGE_POLICY =
  "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

interface Resource {
  status: number;
  contentType: string;
  body: Buffer;
  policy?: string;
}

// Never forward the page's headers, cookies, credentials or request body to
// the test server. Pin localhost to a loopback IP and do not follow redirects.
function loadLocal(url: URL, signal: AbortSignal): Promise<Resource> {
  const address = new URL(url);
  if (address.hostname === 'localhost') address.hostname = '127.0.0.1';
  const get = address.protocol === 'http:' ? httpGet : httpsGet;
  return new Promise((resolve, reject) => {
    const req = get(
      address,
      {
        agent: false,
        signal,
        timeout: 5_000,
        headers: { host: url.host, 'accept-encoding': 'identity' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ASSET_BYTES) res.destroy(new Error('Asset exceeds inspection budget.'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            contentType: res.headers['content-type'] ?? 'application/octet-stream',
            policy: res.headers['content-security-policy']?.toString(),
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Local request timed out.')));
  });
}

export class Sandbox {
  private readonly assets = new Map<string, string>();
  private readonly buildInputs = new Map<string, string>();
  private readonly postTargets = new Set<string>();
  private requests = 0;
  private bytes = 0;
  private mainLoaded = false;
  private disposed = false;
  blocked = 0;
  intercepted = 0;
  submitting = false;
  offline = false;
  problem?: 'denied_access' | 'blocked' | 'unavailable' | 'changed_build';
  document?: string;

  constructor(private readonly task: Task, private readonly signal: AbortSignal) {}

  get artifact(): string | undefined {
    if (!this.document) return undefined;
    return digest([...this.buildInputs.entries()].toSorted(([a], [b]) => a.localeCompare(b)));
  }

  get ambiguousRequests(): boolean {
    return this.postTargets.size > 1;
  }

  close() {
    this.disposed = true;
  }

  async handle(route: Route, page: Page) {
    try {
      const request = route.request();
      const url = new URL(request.url());
      const type = request.resourceType();
      const main =
        type === 'document' &&
        !this.mainLoaded &&
        url.href === this.task.url &&
        request.frame() === page.mainFrame();
      const simulatePost =
        this.task.fixture &&
        this.submitting &&
        ['xhr', 'fetch'].includes(type) &&
        request.method() === 'POST';
      const devClient = type === 'script' && DEV_CLIENTS.has(url.pathname) && !url.search;
      const asset =
        ['stylesheet', 'script', 'image', 'font'].includes(type) &&
        (STATIC.test(url.pathname) || devClient || (type === 'script' && DEV_MODULE.test(url.pathname))) &&
        (!url.search || /^\?(?:v|t|ver)=[\w.-]{1,80}$/u.test(url.search));
      if (this.signal.aborted || this.disposed) {
        await route.abort();
        return;
      }
      if (
        ++this.requests > 100 ||
        url.origin !== this.task.origin ||
        url.username ||
        url.password ||
        request.redirectedFrom() ||
        !(simulatePost || ((main || asset) && request.method() === 'GET'))
      ) {
        this.blocked++;
        if (type !== 'image' && type !== 'font') this.problem = 'blocked';
        await route.abort('blockedbyclient');
        return;
      }
      if (simulatePost) {
        this.intercepted++;
        this.postTargets.add(digest(url.href));
        if (this.offline) {
          await route.abort('internetdisconnected');
          return;
        }
        await route.fulfill({ status: 200, json: { ok: true, success: true, id: 'local-example' } });
        return;
      }
      // Only those exact module entrypoints may contain an @ sign. In
      // particular, never forward a development server's filesystem routes.
      if (!devClient) localAddress(url.origin + url.pathname);
      if (main) this.mainLoaded = true;
      const data = await loadLocal(url, this.signal);
      this.bytes += data.body.length;
      if (this.bytes > 32 * 1024 * 1024 || data.status < 200 || data.status >= 300) {
        if (main || type === 'script' || type === 'stylesheet') {
          this.problem = [401, 403].includes(data.status)
            ? 'denied_access'
            : data.status >= 300 && data.status < 400
            ? 'blocked'
            : 'unavailable';
        }
        await route.abort('blockedbyclient');
        return;
      }
      if (main && !/^(?:text\/html|application\/xhtml\+xml)\b/iu.test(data.contentType)) {
        this.problem = 'blocked';
        await route.abort('blockedbyclient');
        return;
      }
      const checksum = digest([data.contentType, data.policy, data.body.toString('base64')]);
      if (this.assets.has(url.href) && this.assets.get(url.href) !== checksum) this.problem = 'changed_build';
      this.assets.set(url.href, checksum);
      if (main || type === 'script' || type === 'stylesheet') this.buildInputs.set(url.href, checksum);
      if (main) this.document = checksum;
      await route.fulfill({
        status: data.status,
        contentType: data.contentType,
        body: data.body,
        headers: main
          ? {
              'content-security-policy': [data.policy, PAGE_POLICY].filter(Boolean).join(', '),
              'referrer-policy': 'no-referrer',
              'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=(), payment=()',
            }
          : {},
      });
    } catch (error) {
      if (error instanceof ExplorationError) {
        this.blocked++;
        this.problem ??= 'blocked';
      } else this.problem ??= 'unavailable';
      await route.abort().catch(() => {});
    }
  }
}

export interface TestPage {
  context: BrowserContext;
  page: Page;
  sandbox: Sandbox;
  close: () => Promise<void>;
}

// The virtual clipboard never reads or writes the developer's system clipboard.
// Both the modern API and the legacy selection path are observed in the page.
function isolatePage(denied: boolean) {
  // This function is serialized into Chromium, not evaluated by Node.
  const window = globalThis as unknown as {
    document: { activeElement?: { value?: string; selectionStart?: number; selectionEnd?: number } };
    getSelection(): { toString(): string } | null;
  };
  const { document } = window;
  let value = '';
  let writes = 0;
  let fallback = false;
  const clipboard = Object.freeze({
    writeText: async (next: string) => {
      writes++;
      if (denied) throw new DOMException('Permission denied', 'NotAllowedError');
      value = next.slice(0, 16_384);
    },
    readText: async () => value,
  });
  Object.defineProperty(navigator, 'clipboard', { value: clipboard });
  Object.defineProperty(document, 'execCommand', {
    value: (action: string) => {
      if (action.toLowerCase() !== 'copy') return false;
      fallback = true;
      if (denied) return false;
      const active = document.activeElement;
      value = (
        typeof active?.value === 'string'
          ? active.value.slice(active.selectionStart ?? 0, active.selectionEnd ?? 0)
          : window.getSelection()?.toString() ?? ''
      ).slice(0, 16_384);
      return !!value;
    },
  });
  Object.defineProperty(window, '__wukongObservation', { value: () => ({ writes, fallback, value }) });
  Object.defineProperty(window, 'open', { value: () => null });
  Object.defineProperty(navigator, 'sendBeacon', { value: () => false });
  Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
  Object.defineProperty(window, 'WebTransport', { value: undefined });
}

export async function openTestPage(
  browser: Browser,
  task: Task,
  variant: Variation,
  signal: AbortSignal,
): Promise<TestPage> {
  const context = await browser.newContext({
    viewport: viewport(variant, task.recipe),
    locale: variant === 'locale' ? task.recipe?.locale : 'en-US',
    serviceWorkers: 'block',
    acceptDownloads: false,
    permissions: [],
    timezoneId: 'UTC',
  });
  const sandbox = new Sandbox(task, signal);
  const close = async () => {
    sandbox.close();
    await context.close().catch(() => {});
  };
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(2_000);
    page.on('popup', (popup) => {
      void popup.close().catch(() => {});
    });
    page.on('dialog', (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    await context.routeWebSocket('**/*', (ws) => {
      sandbox.blocked++;
      void ws.close().catch(() => {});
    });
    await context.route('**/*', (route) => sandbox.handle(route, page));
    await context.addInitScript(isolatePage, denyClipboard(variant, task.recipe));
    return { page, context, sandbox, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function inventory(page: Page): Promise<Inventory> {
  const controls: Inventory['controls'] = [];
  const seen = new Set<string>();
  for (const role of ['button', 'link'] as const) {
    const locators = page.getByRole(role);
    const count = Math.min(await locators.count(), 60);
    for (let i = 0; i < count; i++) {
      const candidate = locators.nth(i);
      if (!(await candidate.isVisible())) continue;
      const name = await candidate.evaluate((el) => {
        const node = el as { innerText: string; getAttribute: (key: string) => string | null };
        const label = [
          node.getAttribute('aria-label'),
          node.innerText,
          node.getAttribute('value'),
          node.getAttribute('title'),
        ].find((text) => text?.trim());
        return (label ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, 121);
      });
      const key = role + ':' + name;
      if (!name || name.length > 120 || !safeText(name) || seen.has(key)) continue;
      seen.add(key);
      if ((await page.getByRole(role, { name, exact: true }).count()) === 1) controls.push({ role, name });
    }
  }
  const fields = (await page.locator('input:visible,textarea:visible').evaluateAll((nodes) =>
    nodes
      .map((n) => {
        const type = (n as { type: string }).type;
        return type === 'textarea' ? 'text' : type;
      })
      .filter((t) => ['text', 'email', 'number', 'search'].includes(t)),
  )) as NonNullable<Recipe['input']>[];
  const sensitiveForm = !!(await page
    .locator(
      'input[type=password],input[type=file],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]',
    )
    .count());
  return {
    controls,
    fields,
    sensitiveForm,
    counter: (await page.locator('[data-wukong-counter]:visible').count()) === 1,
  };
}
