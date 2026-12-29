/** End-to-end segment contract with the opt-in runner in a local GrailTest checkout. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [grail, browser] = process.argv.slice(2);
if (!grail || !browser) throw new Error('Usage: node test/grailtest.mjs /path/to/grailtest-client /path/to/chromium');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'bloodtest-journey-'));
const executable = join(dir, 'check-shop'), registry = join(dir, 'runners.json');
const spec = 'suites/requirements.blood';
const report = join(dir, 'bloodtest-report.json');
let counts;
const site = createServer((req, res) => {
  if (req.url === '/api/inventory') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ count: counts.shift() }));
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end('<main><h1>Payees</h1></main>');
  }
});
try {
  execFileSync('blood', ['build', 'suites.requirements.main', '--dev', '-o', executable], { cwd: root, stdio: 'inherit' });
  const sourceSha256 = createHash('sha256').update(readFileSync(join(root, spec))).digest('hex');
  writeFileSync(registry, JSON.stringify([{ system: 'SHOP', spec, sourceSha256, executable, browser: resolve(browser),
    confirm: resolve(browser), requirements: join(root, 'test/requirements.json') }]));
  Object.assign(process.env, { GRAILTEST_BLOODTEST_RUNNERS: registry, GRAIL_BUNDLE: 'none', GRAIL_STATE_DIR: dir,
    BLOODTEST_REGRESSION_HELPER: join(root, 'tools/regression.mjs') });
  const { configuredSegmentRunner } = await import(pathToFileURL(resolve(grail, 'shell/pipeline/src/core/bloodtestSegment.ts')));
  await new Promise((ready, fail) => site.once('error', fail).listen(0, '127.0.0.1', ready));
  const baseUrl = 'http://127.0.0.1:' + site.address().port;
  const request = { system: 'SHOP', segment: { spec }, suiteDir: root, baseUrl, baseUrls: { SHOP: baseUrl },
    runTag: 'sample', journey: 'stock', step: 'lookup', env: {}, inputPath: null, outputPath: join(dir, 'output.json'),
    workDir: dir, mask: text => text, createdDataPath: join(dir, 'data.jsonl'), observedEffectsPath: join(dir, 'effects.jsonl'),
    effectWait: { timeoutMs: 5000, intervalMs: 200 } };
  for (const [values, status] of [[[8], 'verified'], [[0, 0], 'failed'], [[0, 8], 'inconclusive']]) {
    counts = [...values];
    rmSync(report, { force: true });
    const result = await configuredSegmentRunner(request);
    assert.equal(result.tests.length, 2, result.error);
    const saved = JSON.parse(readFileSync(report, 'utf8'));
    assert.equal(saved.coverage.complete, status === 'verified');
    assert.equal(saved.coverage.requirements.find(r => r.id === 'STOCK-01').status, status);
    assert.equal(result.tests[1].status, status === 'verified' ? 'passed' : 'failed');
    assert.equal(Boolean(result.error), status !== 'verified');
    if (values.length === 2) assert.deepEqual(saved.tests[1].attempts, ['failed', values[1] ? 'passed' : 'failed']);
    assert.equal(counts.length, 0);
    console.log('ok GrailTest inventory', values, status);
  }
} finally {
  site.close();
  rmSync(dir, { recursive: true, force: true });
}
