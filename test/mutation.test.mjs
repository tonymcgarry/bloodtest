import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { apply } from './reference/mutation.mjs';
import { classify, inspect, score } from './reference/mutation-results.mjs';

const mutation = { id: 'wrong-name', requirementId: 'BR-1', file: 'index.html', find: 'Acme', replace: 'Beta' };
const tool = fileURLToPath(new URL('./reference/mutation.mjs', import.meta.url));

test('each mutation replaces one literal on its own pristine copy', () => {
  const files = new Map([['index.html', Buffer.from('Café Acme aaa')], ['binary', Buffer.from([0, 255])]]);
  assert.equal(apply(files, mutation).get(mutation.file).toString(), 'Café Beta aaa');
  assert.equal(apply(files, { ...mutation, replace: '$1' }).get(mutation.file).toString(), 'Café $1 aaa');
  assert.equal(files.get(mutation.file).toString(), 'Café Acme aaa');
  for (const patch of [{ find: '' }, { find: 'aa' }, { find: 'missing' }, { replace: 'Acme' },
    { file: '../other' }, { file: '/etc/a' }, { file: 'binary' }])
    assert.throws(() => apply(files, { ...mutation, ...patch }));
});

function specimen(steps = [], status = 'passed') {
  const ok = status === 'passed';
  const test = { status: ok ? 'expected' : 'unexpected', results: [{ steps, status }] };
  return { suites: [{ specs: [{ title: 'payee', ok, tests: [test] }] }], errors: [] };
}

test('alignment with a passing baseline and evidence of the seeded change are required', () => {
  const requirement = { id: mutation.requirementId, criterionId: 'name' };
  const baseline = inspect(specimen([{ status: 'passed', requirement }]), 0);
  const failed = inspect(specimen([{ status: 'failed', requirement }], 'failed'), 1);
  assert.deepEqual(classify(baseline, failed, mutation, true).killedBy, ['payee']);
  assert.equal(classify(baseline, baseline, mutation, false).status, 'survived');
  assert.throws(() => classify(baseline, failed, mutation, false), /request/);
  assert.throws(() => classify(baseline, failed, { requirementId: 'other' }, true), /another requirement/);
  assert.throws(() => classify(baseline, [...failed, ...failed], mutation, true), /inventory/);
  assert.throws(() => classify(baseline, [{ ...failed[0], title: 'other' }], mutation, true), /inventory/);
  assert.throws(() => classify(baseline, inspect(specimen(), 0), mutation, true), /criteria/);
});

test('runner failures, skipped, empty, contradictory, retried and unsubstantiated failures earn no credit', () => {
  const flaky = specimen();
  flaky.suites[0].specs[0].tests[0].results.push({ status: 'passed', steps: [] });
  for (const [report, code] of [[specimen(), 2], [specimen(), 1], [{ ...specimen(), errors: [{}] }, 0],
    [{ suites: [], errors: [] }, 0], [specimen([], 'skipped'), 0], [flaky, 0],
    [specimen([], 'failed'), 1], [specimen([{ status: 'failed', error: 'timeout' }], 'failed'), 1]])
    assert.throws(() => inspect(report, code));
  assert.equal(score([{ status: 'invalid' }, { status: 'inconclusive' }]).percent, null);
});

test('a visual failure earns credit only against the same visual criteria', () => {
  const visual = (verdict, planId) => {
    const status = verdict === 'pass' ? 'passed' : 'failed';
    const step = { status, visual: { requirementId: 'BR-1', verdict, planId } };
    return inspect(specimen([step], status), status === 'passed' ? 0 : 1);
  };
  const baseline = visual('pass', 'plan-1');
  assert.equal(classify(baseline, visual('fail', 'plan-1'), mutation, true).status, 'killed');
  assert.throws(() => classify(baseline, visual('fail', 'plan-2'), mutation, true), /criteria/);
  assert.throws(() => visual('inconclusive', 'plan-1'), /inconclusive/);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bloodtest mutator '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'site'), script = join(root, 'test suite.mjs'), source = join(dir, 'index.html');
  const config = join(root, 'manifest.json'), log = join(root, 'requests');
  mkdirSync(dir);
  writeFileSync(source, 'Acme, 8 orders');
  writeFileSync(script, `#!/usr/bin/env node
    import { appendFileSync, writeFileSync } from 'node:fs';
    const arg = name => process.argv[process.argv.indexOf(name) + 1];
    const text = await (await fetch(arg('--base-url'))).text();
    appendFileSync(process.env.TEST_LOG, text + '\\n');
    const failed = !text.startsWith('Acme');
    const step = failed ? { status:'failed', expected:'Acme', actual:'Beta' } : { status:'passed' };
    const test = { status: failed ? 'unexpected' : 'expected', results:[{ status: step.status, steps:[step] }] };
    writeFileSync(arg('--report'), JSON.stringify({ errors:[], suites:[{ specs:[{ title:'Payee name', ok:!failed, tests:[test] }] }] }));
    process.exitCode = failed ? 1 : 0;
  `, { mode: 0o700 });
  function run(mutations, ...args) {
    writeFileSync(config, JSON.stringify({ root: 'site', mutations }));
    const child = spawnSync(process.execPath, [tool, config, '--suite', script, ...args], {
      env: { PATH: process.env.PATH, TMPDIR: root, TEST_LOG: log }, encoding: 'utf8', timeout: 15000,
    });
    assert.ifError(child.error);
    assert.ok(!readdirSync(root).some(file => file.startsWith('bloodtest-mutant-')));
    return child;
  }
  return { root, source, script, log, run };
}

test('CLI supplies pristine loopback fixtures and distinguishes killed, survived and invalid', t => {
  const { root, source, run, log } = fixture(t);
  const count = { ...mutation, id: 'wrong-count', requirementId: 'BR-2', find: '8', replace: '0' };
  const invalid = { ...mutation, id: 'stale', find: 'never present' };
  const output = join(root, 'report.json');
  const mixed = run([mutation, count, invalid], '--report', output);
  assert.equal(mixed.status, 2, mixed.stderr);
  const report = JSON.parse(readFileSync(output, 'utf8'));
  assert.deepEqual(report.mutants.map(m => m.status), ['killed', 'survived', 'invalid']);
  assert.deepEqual(report.requirements.map(r => [r.id, r.percent]), [['BR-1', 100], ['BR-2', 0]]);
  assert.equal(report.summary.percent, 50);
  assert.equal(readFileSync(source, 'utf8'), 'Acme, 8 orders');
  assert.equal(readFileSync(log, 'utf8'), 'Acme, 8 orders\nBeta, 8 orders\nAcme, 0 orders\n');
  assert.equal(run([mutation]).status, 0);
  assert.equal(run([count]).status, 1);
});

test('CLI aborts the campaign when the clean baseline is red', t => {
  const { source, run, log } = fixture(t);
  writeFileSync(source, 'Beta Acme');
  const child = run([mutation]);
  assert.equal(child.status, 2);
  assert.equal(JSON.parse(child.stdout).baseline.passed, false);
  assert.equal(readFileSync(log, 'utf8'), 'Beta Acme\n');
});

test('CLI rejects escapes, link aliases, duplicate IDs, and writing the report into the fixture', t => {
  const { root, source, run } = fixture(t);
  const alias = join(root, 'site', 'alias');
  assert.equal(run([{ ...mutation, file: '../outside' }]).status, 2);
  assert.equal(run([mutation, mutation]).status, 2);
  assert.equal(run([mutation], '--report', source).status, 2);
  for (const link of [symlinkSync, linkSync]) {
    link(source, alias);
    assert.equal(run([mutation]).status, 2);
    rmSync(alias);
  }
  assert.equal(readFileSync(source, 'utf8'), 'Acme, 8 orders');
});

test('CLI enforces the suite deadline and cleans the private report directory', t => {
  const { script, run } = fixture(t);
  writeFileSync(script, '#!/usr/bin/env node\nsetInterval(() => {}, 5000);');
  const child = run([mutation], '--timeout-ms', '150');
  assert.equal(child.status, 2);
  assert.match(JSON.parse(child.stdout).baseline.reason, /deadline/);
});
