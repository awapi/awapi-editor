// Run after `pnpm run build` on macOS/Linux. Each case gets a fresh Electron process.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const root = path.resolve(__dirname, '..');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const tabCount = 50;

function drive() {
  const { app } = require('electron');
  const { BENCH_PROFILE: profile, BENCH_CASE: scenario, BENCH_FILE: file } = process.env;
  if (!profile || !scenario) throw new Error('Start the benchmark with Node, not Electron');
  app.setPath('userData', profile);
  app.setPath('documents', profile);
  process.env.VITE_DEV_SERVER_URL = pathToFileURL(path.join(root, 'dist/renderer/index.html')).href;
  app.once('browser-window-created', (_, win) => {
    const wc = win.webContents;
    // Unpackaged Electron otherwise opens DevTools alongside the local bundle.
    wc.openDevTools = () => {};
    const send = (event, name) => console.log('BENCH ' + JSON.stringify({ event, name, time: now() }));
    wc.on('render-process-gone', (_, details) => {
      send('failed', `renderer ${details.reason}`);
      app.exit(1);
    });
    wc.once('did-finish-load', async () => {
      const ready = (count, marker, chars) => wc.executeJavaScript(`
        new Promise(resolve => {
          function check() {
            const tabs = document.querySelectorAll('[data-testid^="tab-title-"]');
            const lines = document.querySelector('.monaco-editor .view-lines');
            const size = document.querySelector('[data-testid="status-total-characters"]');
            const page = document.querySelector('[data-testid="large-file-view"] pre');
            const paged = ${chars >= 50_000_000} && page?.textContent.startsWith(${JSON.stringify(marker)});
            const reduced = ${chars >= 20_000_000} && document.querySelector('[data-testid="reduced-file-mode"]');
            const edited = lines?.querySelector('.view-line') &&
              (${marker ? `lines.textContent.includes(${JSON.stringify(marker)})` : `!lines.textContent.trim()`}) &&
              (reduced || size?.textContent.trim() === 'Chars ${chars}');
            if (tabs.length === ${count} && (paged || edited)) {
              requestAnimationFrame(() => resolve(true));
            } else requestAnimationFrame(check);
          }
          requestAnimationFrame(check);
        })`);
      try {
        if (scenario === 'restore') {
          await ready(tabCount, 'tab-49', 16000);
          send('done', 'restore');
          send('start', 'switch');
          await wc.executeJavaScript(`document.querySelector('[data-testid="tab-title-tab-0"]').click()`);
          await ready(tabCount, 'tab-0', 16000);
          send('done', 'switch');
        } else {
          await ready(1, '', 0);
          send('done', 'cold');
          send('start', `open-${scenario}`);
          wc.send('file:openFromArgs', file);
          await ready(2, `open-${scenario}`, Number(scenario) * 1_000_000);
          send('done', `open-${scenario}`);
          if (Number(scenario) >= 50) {
            const waitForPage = (button, first) => wc.executeJavaScript(`
              new Promise(resolve => {
                const view = document.querySelector('.large-view');
                view.querySelector('[aria-label="${button}"]').click();
                function check() {
                  const parts = view.querySelector('[role=status]').textContent.match(/Page (\\d+) of (\\d+)/);
                  const pre = view.querySelector('pre');
                  if (parts && parts[1] === (${first} ? '1' : parts[2]) &&
                      (${first} ? pre.scrollTop === 0 : pre.scrollHeight - pre.clientHeight - pre.scrollTop < 2)) {
                    requestAnimationFrame(() => resolve(true));
                  } else requestAnimationFrame(check);
                }
                requestAnimationFrame(check);
              })`);
            send('start', 'last');
            await waitForPage('Last lines', false);
            send('done', 'last');
            send('start', 'first');
            await waitForPage('First lines', true);
            send('done', 'first');
            await wc.executeJavaScript(`document.querySelector('.large-view input').focus()`);
            await wc.insertText('absent-search-marker');
            await wc.executeJavaScript(`new Promise(resolve => {
              document.querySelector('.large-view form').requestSubmit();
              function check() {
                if (document.querySelector('.large-view progress')?.value > 0) resolve(true);
                else requestAnimationFrame(check);
              }
              requestAnimationFrame(check);
            })`);
            send('start', 'cancel');
            await wc.executeJavaScript(`new Promise(resolve => {
              const status = document.querySelector('.large-view [role=status]');
              status.querySelector('button').click();
              function check() {
                if (status.textContent.includes('Cancelled')) resolve(true);
                else requestAnimationFrame(check);
              }
              requestAnimationFrame(check);
            })`);
            send('done', 'cancel');
          }
          if (scenario === '1') {
            send('start', 'new');
            wc.send('menu:new');
            await ready(3, '', 0);
            send('done', 'new');
          }
        }
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../dist/main/main.js');
}

async function run() {
  const { treeRss, fixtureBlock } = await import('./performance-utils.mjs');
  const binary = require('electron');
  const cases = process.argv.slice(2);
  if (!cases.length) cases.push(...Array(5).fill(['1', 'restore']).flat(), '10', '50', '200', '1000');
  if (cases.some(item => !['1', 'restore', '10', '20', '50', '100', '200', '1000'].includes(item))) {
    throw new Error('Expected cases: 1 restore 10 20 50 100 200 1000');
  }
  for (const scenario of cases) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'awapi-bench-'));
    try {
      fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ sessionDir: profile }));
      const file = path.join(profile, `open-${scenario}.txt`);
      if (scenario === 'restore') {
        const tabs = Array.from({ length: tabCount }, (_, i) => {
          const id = `tab-${i}`;
          const title = `${id}.txt`;
          const filePath = path.join(profile, title);
          fs.writeFileSync(filePath, fixtureBlock(id).slice(0, 16000));
          return { id, title, filePath, isDirty: false };
        });
        fs.mkdirSync(path.join(profile, 'session'));
        fs.writeFileSync(path.join(profile, 'session/session.json'), JSON.stringify({ tabs, activeTabId: tabs.at(-1).id }));
      } else {
        const block = Buffer.from(fixtureBlock(`open-${scenario}`));
        for (let i = 0; i < Number(scenario); i++) fs.appendFileSync(file, block);
      }

      let phase = scenario === 'restore' ? 'restore' : 'cold';
      let peak = 0;
      let started = now();
      const child = spawn(binary, [__filename, `--user-data-dir=${profile}`], {
        env: { ...process.env, BENCH_PROFILE: profile, BENCH_CASE: scenario, BENCH_FILE: file },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const report = (status, end) => console.log(JSON.stringify({
        scenario, phase, status, ms: Math.round(end - started), peakMiB: Math.round(peak / 1024),
      }));
      let lastSample = 0;
      let failure;
      let failedAt;
      createInterface({ input: child.stderr }).on('line', line => {
        console.error(line);
        if (line.startsWith('Failed to read file:') && !failure) {
          failure = line;
          failedAt = now();
          child.kill('SIGKILL');
        }
      });
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        if (!line.startsWith('BENCH ')) return;
        const { event, name, time } = JSON.parse(line.slice(6));
        if (event === 'start') {
          phase = name;
          started = time;
          peak = lastSample;
        } else {
          report(event === 'done' ? 'ok' : name, time);
          phase = null;
        }
      });
      const timer = setInterval(() => {
        if (failure) return;
        try {
          lastSample = treeRss(execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }), child.pid);
          peak = Math.max(peak, lastSample);
          if (peak > 6 * 1024 * 1024) failure = '6 GiB RSS limit';
          if (now() - started > 60_000) failure = 'timeout';
        } catch (error) {
          failure = error.message;
        }
        if (failure) child.kill('SIGKILL');
      }, 30);
      const result = await new Promise(resolve => {
        child.once('error', error => { failure = error.message; });
        child.once('close', (code, signal) => resolve(signal ?? code));
      });
      clearInterval(timer);
      if (phase || result !== 0) {
        if (phase) report(failure ?? `exit ${result}`, failedAt ?? now());
        process.exitCode = 1;
        if (phase === 'cold' || failure === '6 GiB RSS limit') break;
      }
    } finally {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

if (process.versions.electron) drive();
else run().catch(error => { console.error(error); process.exitCode = 1; });
