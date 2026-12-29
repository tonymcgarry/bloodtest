/** Verify actual browser/API requests and selection, without modifying the tests to declare paths. */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const browser = process.argv[2];
if (!browser) throw new Error('Supply a Chromium path');
const root = fileURLToPath(new URL('../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'bloodtest-regression-web-'));
const repo = join(tmp, 'application'), program = join(tmp, 'suite');
const report = join(repo, 'report.json'), all = ['payees', 'orders', 'inventory API'];
const write = (file, value) => writeFileSync(join(repo, file), value);
const seen = new Set();
let changeDuringRun = false, failOnce = false, orderRequests = 0;
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/api/inventory') {
    seen.add('inventory API');
    res.end('{}');
  } else if (['/payees.html', '/orders.html', '/shared.js', '/orders.css'].includes(path)) {
    if (path.endsWith('.html')) seen.add(path.slice(1, -5));
    res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
    if (path === '/payees.html' && changeDuringRun) {
      changeDuringRun = false;
      write('server/stock.js', 'v3');
    }
    if (path === '/orders.html') {
      orderRequests++;
      if (failOnce) {
        failOnce = false;
        return res.end('<h1>Wrong</h1>');
      }
    }
    res.end(readFileSync(join(repo, 'public', path)));
  } else { res.writeHead(404).end(); }
});

async function run(label, expected, extra = {}) {
  seen.clear();
  const { stdout } = await promisify(execFile)(program, ['--regression', '--regression-root', repo,
    '--browser', browser, '--confirm', browser, '--expect-timeout', '800', '--base-url', 'http://127.0.0.1:' + server.address().port,
    '--workers', '2', '--live', '--evidence', join(tmp, 'evidence'), '--shots', join(tmp, 'shots'), '--report', report], { cwd: root, env: { ...process.env, ...extra }, timeout: 30000 });
  const data = JSON.parse(readFileSync(report, 'utf8'));
  assert.deepEqual(data.regression.selected.map(row => row.title), expected, label);
  assert.deepEqual(data.suites[0].specs.map(s => s.title), expected, label);
  assert.deepEqual(seen, new Set(expected), label);
  assert.match(stdout, /"kind":"regression"/);
  const dir = join(repo, '.git', 'bloodtest');
  for (const file of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir, file), 'utf8'), /sample-private-value|api\/inventory/);
  console.log('ok', label, '·', expected.join(', ') || 'no tests');
}

try {
  execFileSync('blood', ['build', 'suites.regression_web.main', '--dev', '-o', program], { cwd: root, stdio: 'inherit' });
  mkdirSync(join(repo, 'public'), { recursive: true });
  mkdirSync(join(repo, 'server'));
  write('public/payees.html', '<h1>Payees</h1><script src="/shared.js?v=1"></script>');
  write('public/orders.html', '<link rel="stylesheet" href="/orders.css"><h1>Orders</h1><script src="/shared.js"></script>');
  write('public/orders.css', 'h1{color:red}');
  write('public/shared.js', 'console.log(1)');
  write('server/stock.js', 'v1');
  write('bloodtest.regression.json', JSON.stringify({ staticRoot: 'public', routes: { '/api/inventory': ['server/'] } }));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  await run('initial discovery', all);
  await run('no changes including the generated report', []);
  write('public/orders.css', 'h1{color:green}');
  await run('CSS loaded by one page', ['orders']);
  write('public/shared.js', 'console.log(2)');
  await run('script loaded by two pages', ['payees', 'orders']);
  write('server/stock.js', 'v2');
  await run('API source mapped from request', ['inventory API']);
  write('public/payees.html', '<h1>Payees</h1><script src="/shared.js"></script><p>New</p>');
  await run('one changed document', ['payees']);
  changeDuringRun = true;
  write('public/payees.html', '<h1>Payees</h1><p>Updated</p>');
  await run('file edited during test execution', ['payees']);
  await run('concurrent edit preserved the last good baseline', ['payees', 'inventory API']);
  failOnce = true;
  orderRequests = 0;
  write('public/orders.css', 'h1{color:blue}');
  await run('second browser repeats just the failed selection', ['orders']);
  assert.equal(orderRequests, 2);
  const retry = JSON.parse(readFileSync(report, 'utf8'));
  const result = retry.suites[0].specs[0].tests[0];
  assert.equal(retry.stats.flaky, 1);
  assert.equal(result.status, 'flaky');
  assert.deepEqual(result.results.map(r => [r.retry, r.status]), [[0, 'failed'], [1, 'passed']]);
  const evidence = result.results.map(r => r.attachments.find(a => a.name === 'evidence').path);
  assert.notEqual(evidence[0], evidence[1]);
  assert.deepEqual(evidence.map(file => JSON.parse(readFileSync(file, 'utf8')).status), ['failed', 'passed']);
  assert.ok(readFileSync(join(tmp, 'shots/1.png')).length > 0);
  await run('a recovered retry does not advance a clean baseline', ['orders']);
  await run('changed runtime intent', all, { BLOODTEST_REQUIREMENT: 'A new acceptance condition' });
} finally {
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
