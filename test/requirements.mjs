/** Compiled runner, private Git worktree and HTTP fixture. No model credentials required. */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const browser = process.argv[2];
if (!browser) throw new Error('Supply a Chromium path');
const root = fileURLToPath(new URL('../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'bloodtest-requirements-'));
const app = join(tmp, 'app'), program = join(tmp, 'suite'), path = join(tmp, 'report.json');
const file = join(tmp, 'requirements.json'), previous = join(tmp, 'base.json');
const original = readFileSync(join(root, 'test/requirements.json'), 'utf8');
const save = data => writeFileSync(file, JSON.stringify(data));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('BLOODTEST_') && !key.startsWith('GIT_')));
let count = 8;
const server = createServer((req, res) => {
  if (req.url === '/api/inventory') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ count }));
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end('<h1>Payees</h1>');
  }
});
async function run(label, args, expected, code = 0, extra = {}) {
  rmSync(path, { force: true });
  const options = ['--browser', browser, '--base-url', 'http://127.0.0.1:' + server.address().port,
    '--report', path, '--workers', '1', '--live', ...args];
  const result = await promisify(execFile)(program, options, { cwd: root, env: { ...env, ...extra }, timeout: 30000 })
    .catch(error => error);
  assert.equal(result.code ?? 0, code, label + '\n' + result.stderr);
  const report = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(report.suites[0].specs.map(s => s.title), expected, label);
  if (report.coverage) assert.match(result.stdout, /"kind":"coverage"/);
  console.log('ok', label);
  return report;
}

try {
  mkdirSync(app);
  const git = (...args) => execFileSync('git', args, { cwd: app, env });
  git('init', '-q');
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Fixture', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', 'commit', '--allow-empty', '-qm', 'base');
  writeFileSync(previous, original);
  writeFileSync(file, original);
  execFileSync('blood', ['build', 'suites.requirements.main', '--dev', '-o', program], { cwd: root, stdio: 'inherit' });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const inventory = ['--requirements', file];
  const regression = ['--regression', '--regression-root', app];
  const ci = [...regression, '--since', 'HEAD'];
  const compare = [...ci, ...inventory, '--requirements-base', previous];
  const strict = [...inventory, '--require-coverage'];
  const both = ['payees', 'inventory API'];
  const green = await run('verified from executed assertions', strict, both);
  assert.equal(green.coverage.summary.verified, 2);
  assert.equal(green.coverage.complete, true);
  assert.deepEqual(green.bloodtest.rules, [{ rule: 'STOCK-01', passed: 2, failed: 0, exercisedOnly: [] }]);
  const selected = await run('case filter and second browser use the same selection',
    [...regression, ...inventory, '--cases', 'stock', '--compare', browser], ['inventory API']);
  assert.equal(selected.coverage.summary.verified, 1);
  assert.equal(selected.coverage.summary.untested, 1);
  assert.deepEqual(selected.bloodtest.tests.map(t => t.case.id), ['stock']);
  assert.deepEqual(selected.bloodtest.browsers.map(t => t.verdict), ['alike']);
  assert.equal(selected.regression.omitted[0].reason, 'excluded by --cases');
  count = 0;
  const red = await run('wrong count despite a successful API status', strict, both, 1);
  assert.equal(red.coverage.requirements[1].status, 'failed');
  assert.equal(red.coverage.requirements[1].criteria.find(c => c.id === 'count').evidence[0].status, 'failed');
  count = 8;
  await run('save local requirements baseline', [...regression, ...inventory], both);
  await run('unchanged local requirements', [...regression, ...inventory], []);
  const unchanged = await run('no tests run is not coverage', compare, []);
  assert.equal(unchanged.coverage.summary.untested, 2);
  const next = JSON.parse(original);
  next.requirements[1].criteria.push({ id: 'unit', text: 'Show the unit of measure' });
  save(next);
  const partial = await run('new criterion selects exactly the linked test', compare, ['inventory API']);
  assert.deepEqual(partial.regression.changed, []);
  assert.equal(partial.regression.changedRequirements[0].id, 'STOCK-01');
  assert.equal(partial.coverage.summary.partial, 1);
  assert.equal(partial.coverage.summary.untested, 1);
  await run('strict coverage rejects missing checks', strict, both, 1);
  await run('empty Git diff and changed criterion locally', [...regression, ...inventory], ['inventory API']);
  await run('runtime requirement outside Git', ci, both, 0, { BLOODTEST_REQUIREMENT: 'New business intent' });
  writeFileSync(file, original);
  const change = { BLOODTEST_REQUIREMENT_ID: 'PAY-01', BLOODTEST_REQUIREMENT: 'Updated name rule' };
  await run('a runtime requirement with an owner', compare, ['payees'], 0, change);
  await run('without a comparison file all inventoried rules are checked', [...ci, ...inventory], both);
  next.requirements.push({ id: 'BR-NEW', tests: [], intent: 'Keep a receipt', criteria: [{ id: 'receipt', text: 'Receipt kept' }] });
  save(next);
  const gap = await run('new rule with no tests stays visible', compare, both);
  assert.equal(gap.coverage.requirements.find(r => r.id === 'BR-NEW').status, 'untested');
  assert.equal(gap.regression.mode, 'full');
} finally {
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
