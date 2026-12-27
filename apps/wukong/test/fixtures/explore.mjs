// Disposable local demo. This module has no startup side effects when imported.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

/** @param {boolean} broken */
export function download(broken) {
  return `<!doctype html><meta name="viewport" content="width=device-width">
    <code>unrelated example</code>
    <section><code><span>$</span><span id="command">example text</span></code><button>Copy</button><output></output></section>
    <script>
      const feedback = document.querySelector('output');
      document.querySelector('button').onclick = async () => {
        try {
          await navigator.clipboard.writeText(document.querySelector('#command').textContent);
          feedback.textContent = 'Copied';
        } catch {
          const fallback = document.execCommand('copy');
          feedback.textContent = ${broken ? 'true' : 'fallback'} ? 'Copied' : 'Failed. Copy manually';
        }
      };
    </script>`;
}

/** @param {boolean} duplicate */
export function form(duplicate) {
  return `<!doctype html><form><input required type="email"><button>Submit</button><output></output></form>
    <script>
      let done = false;
      document.querySelector('form').onsubmit = async (event) => {
        event.preventDefault();
        if (done && ${!duplicate}) return;
        done = true;
        try {
          await fetch('/local-example', { method: 'POST' });
          document.querySelector('output').textContent = 'Saved';
        } catch {
          done = false;
          document.querySelector('output').textContent = 'Offline. Try again.';
        }
      };
    </script>`;
}

/** @param {boolean} broken */
export function counter(broken) {
  const page =
    '<section data-wukong-counter><button onclick="count.value++">Failure</button><button onclick="void 0">Success</button><output id="count">0</output></section>';
  return broken ? page : page.replace('void 0', 'count.value=0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const broken = !process.argv.includes('--fixed');
  const port = Number(process.env.PORT ?? 5820);
  const pages = new Map([
    ['/download', download(broken)],
    ['/form', form(broken)],
    ['/counter', counter(broken)],
  ]);
  createServer((req, res) => {
    const page = req.method === 'GET' ? pages.get(req.url) : undefined;
    res.writeHead(page ? 200 : 404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(page ?? 'No test page here.');
  }).listen(port, '127.0.0.1', () => {
    process.stdout.write(
      (broken ? 'Defective' : 'Fixed') + ' fixture at http://127.0.0.1:' + port + '/download\n',
    );
  });
}
