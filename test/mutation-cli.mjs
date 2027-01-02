import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The native mutation campaign (bloodtest mutation), against a fake suite program.
 * Builds the command once (or takes BLOODTEST_BIN), then exercises fixture isolation,
 * verdicts, path validation, timeouts, signal cleanup, and binary serving. Needs Node
 * only to write the fake suite; the campaign itself is the compiled program.
 *
 *   node --test test/mutation-cli.mjs
 */

const root = fileURLToPath(new URL('../', import.meta.url));
const mutation = { id: 'wrong-name', requirementId: 'BR-1', file: 'index.html', find: 'Acme', replace: 'Beta' };

let binary;
let builtDir;
before(() => {
  if (process.env.BLOODTEST_BIN) {
    binary = process.env.BLOODTEST_BIN;
    assert.ok(existsSync(binary), `BLOODTEST_BIN not found: ${binary}`);
    return;
  }
  const pin = /toolchain:\s*"([^"]+)"/.exec(readFileSync(join(root, 'workspace.blood'), 'utf8'))?.[1];
  const pinned = pin ? join(homedir(), '.blood/toolchains', `v${pin}`, 'blood') : '';
  const blood = process.env.BLOOD_BIN || (pinned && existsSync(pinned) ? pinned : 'blood');
  builtDir = mkdtempSync(join(tmpdir(), 'bloodtest-mutation-bin-'));
  binary = join(builtDir, 'bloodtest');
  const build = spawnSync(blood, ['build', 'command.main', '-o', binary], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, `building command.main failed:\n${build.stdout}\n${build.stderr}`);
});
after(() => {
  if (builtDir) rmSync(builtDir, { recursive: true, force: true });
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodtest mutator '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const site = join(dir, 'site'), script = join(dir, 'test suite.mjs'), source = join(site, 'index.html');
  const config = join(dir, 'manifest.json'), log = join(dir, 'requests');
  mkdirSync(site);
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
  const env = { PATH: process.env.PATH, TMPDIR: dir, TEST_LOG: log, MUT_PIDFILE: join(dir, 'pids.json') };
  function run(mutations, ...args) {
    writeFileSync(config, JSON.stringify({ root: 'site', mutations }));
    const child = spawnSync(binary, ['mutation', config, '--suite', script, ...args], { env, encoding: 'utf8', timeout: 60000 });
    assert.ifError(child.error);
    assert.ok(!readdirSync(dir).some(file => file.startsWith('bloodtest-mutant-')), 'mutant folder leaked');
    return child;
  }
  function runRaw(...args) {
    return spawnSync(binary, args, { env, encoding: 'utf8', timeout: 60000 });
  }
  return { dir, site, source, script, log, config, run, runRaw };
}

test('CLI supplies pristine loopback fixtures and distinguishes killed, survived and invalid', t => {
  const { dir, source, run, log } = fixture(t);
  const count = { ...mutation, id: 'wrong-count', requirementId: 'BR-2', find: '8', replace: '0' };
  const invalid = { ...mutation, id: 'stale', find: 'never present' };
  const output = join(dir, 'report.json');
  const mixed = run([mutation, count, invalid], '--report', output);
  assert.equal(mixed.status, 2, mixed.stderr);
  assert.match(mixed.stderr, /Mutations: 1 killed, 1 survived, 1 invalid, 0 inconclusive/);
  const report = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(report.version, 1);
  assert.deepEqual(report.baseline, { passed: true, tests: 1 });
  assert.deepEqual(report.mutants.map(m => m.status), ['killed', 'survived', 'invalid']);
  assert.deepEqual(report.mutants[0].killedBy, ['Payee name']);
  assert.equal(report.mutants[0].reached, true);
  assert.deepEqual(report.requirements.map(r => [r.id, r.percent]), [['BR-1', 100], ['BR-2', 0]]);
  assert.equal(report.summary.percent, 50);
  assert.equal(statSync(output).mode & 0o777, 0o600, 'report is private');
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
  assert.equal(JSON.parse(child.stdout).baseline.reason, 'baseline has failing tests');
  assert.equal(readFileSync(log, 'utf8'), 'Beta Acme\n');
});

test('CLI rejects escapes, link aliases, duplicate IDs, and writing the report into the fixture', t => {
  const { dir, source, config, run } = fixture(t);
  const alias = join(dir, 'site', 'alias');
  assert.equal(run([{ ...mutation, file: '../outside' }]).status, 2);
  assert.equal(run([mutation, mutation]).status, 2);
  assert.equal(run([mutation], '--report', source).status, 2);
  assert.equal(run([mutation], '--report', config).status, 2);
  for (const link of [symlinkSync, linkSync]) {
    link(source, alias);
    assert.equal(run([mutation]).status, 2);
    rmSync(alias);
  }
  assert.equal(readFileSync(source, 'utf8'), 'Acme, 8 orders');
});

test('CLI rejects a missing suite, a bad timeout and an unknown option', t => {
  const { config, runRaw } = fixture(t);
  writeFileSync(config, JSON.stringify({ root: 'site', mutations: [mutation] }));
  const noSuite = runRaw('mutation', config);
  assert.equal(noSuite.status, 2);
  assert.match(noSuite.stderr, /usage: bloodtest mutation/);
  const badTimeout = runRaw('mutation', config, '--suite', 'x', '--timeout-ms', 'abc');
  assert.equal(badTimeout.status, 2);
  assert.match(badTimeout.stderr, /invalid timeout/);
  const zeroTimeout = runRaw('mutation', config, '--suite', 'x', '--timeout-ms', '0');
  assert.equal(zeroTimeout.status, 2);
  const unknown = runRaw('mutation', config, '--suite', 'x', '--bogus');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /usage: bloodtest mutation/);
});

test('the report replaces a file already there, private from the first write', t => {
  const { dir, run } = fixture(t);
  const output = join(dir, 'report.json');
  writeFileSync(output, 'stale');
  assert.equal(run([mutation], '--report', output).status, 0);
  assert.equal(statSync(output).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(output, 'utf8')).summary.percent, 100);
});

test('CLI enforces the suite deadline and cleans the private report directory', t => {
  const { script, run } = fixture(t);
  writeFileSync(script, '#!/usr/bin/env node\nsetInterval(() => {}, 5000);', { mode: 0o700 });
  const child = run([mutation], '--timeout-ms', '2000');
  assert.equal(child.status, 2);
  assert.match(JSON.parse(child.stdout).baseline.reason, /deadline/);
});


function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

async function waitFor(label, ok, ms = 15000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (ok()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('timed out waiting for ' + label);
}

function servePids(dir) {
  let out = '';
  try { out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }); } catch { return []; }
  return out.split('\n')
    .filter(line => line.includes('--mutation-serve') && line.includes(dir))
    .map(line => Number(line.trim().split(/\s+/)[0]))
    .filter(Boolean);
}

test('SIGINT and SIGTERM abort the campaign and end its suite, grandchild and fixture server', async t => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const { dir, script, config } = fixture(t);
    writeFileSync(script, `#!/usr/bin/env node
      import { spawn } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      const child = spawn('sleep', ['60'], { stdio: 'ignore' });
      writeFileSync(process.env.MUT_PIDFILE, JSON.stringify({ pid: process.pid, child: child.pid }));
      setInterval(() => {}, 5000);
    `, { mode: 0o700 });
    writeFileSync(config, JSON.stringify({ root: 'site', mutations: [mutation] }));
    const env = { PATH: process.env.PATH, TMPDIR: dir, MUT_PIDFILE: join(dir, 'pids.json') };
    const proc = spawn(binary, ['mutation', config, '--suite', script, '--timeout-ms', '60000'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let exited = false;
    const done = new Promise(resolve => proc.once('close', (code, term) => { exited = true; resolve({ code, term }); }));
    t.after(() => { if (!exited) proc.kill('SIGKILL'); });
    let stdout = '', stderr = '';
    proc.stdout.on('data', chunk => { stdout += chunk; });
    proc.stderr.on('data', chunk => { stderr += chunk; });
    const pidfile = join(dir, 'pids.json');
    await waitFor(signal + ': suite running', () => { try { JSON.parse(readFileSync(pidfile, 'utf8')); return true; } catch { return false; } });
    const pids = JSON.parse(readFileSync(pidfile, 'utf8'));
    await waitFor(signal + ': fixture server running', () => servePids(dir).length === 1);
    proc.kill(signal);
    let timer;
    const outcome = await Promise.race([
      done,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(signal + ': campaign did not exit')), 15000);
      }),
    ]).finally(() => clearTimeout(timer));
    assert.equal(outcome.code, 2, signal + ': ' + stderr);
    assert.equal(outcome.term, null);
    assert.match(stderr, /interrupted/);
    assert.equal(stdout, '', signal + ' writes no report');
    await waitFor(signal + ': suite gone', () => !alive(pids.pid));
    await waitFor(signal + ': grandchild gone', () => !alive(pids.child));
    await waitFor(signal + ': fixture server gone', () => servePids(dir).length === 0);
    assert.ok(!readdirSync(dir).some(file => file.startsWith('bloodtest-mutant-')), signal + ': scratch folder removed');
  }
});

test('the fixture server serves bytes, roots, decoded paths and refusals intact', t => {
  const { dir, run, script } = fixture(t);
  writeFileSync(join(dir, 'site', 'blob.bin'), Buffer.from([0, 255, 10, 65]));
  writeFileSync(script, `#!/usr/bin/env node
    import { writeFileSync } from 'node:fs';
    import { get } from 'node:http';
    const arg = name => process.argv[process.argv.indexOf(name) + 1];
    const base = arg('--base-url');
    const port = Number(new URL(base).port);
    const problems = [];
    const check = (name, ok, detail) => { if (!ok) problems.push(name + ': ' + detail); };
    const blob = await fetch(base + '/blob.bin');
    const bytes = [...new Uint8Array(await blob.arrayBuffer())];
    check('blob bytes', JSON.stringify(bytes) === '[0,255,10,65]', JSON.stringify(bytes));
    check('blob type', blob.headers.get('content-type') === 'application/json', blob.headers.get('content-type'));
    const home = await (await fetch(base + '/')).text();
    check('root page', home.startsWith('Acme'), home.slice(0, 20));
    const decoded = await (await fetch(base + '/%69ndex.html')).text();
    check('decoded path', decoded.startsWith('Acme'), decoded.slice(0, 20));
    const missing = await fetch(base + '/missing.txt');
    check('missing is 404', missing.status === 404, String(missing.status));
    const head = await fetch(base + '/index.html', { method: 'HEAD' });
    check('head length', head.headers.get('content-length') === String('Acme, 8 orders'.length), head.headers.get('content-length'));
    check('head body', (await head.text()) === '', 'body present');
    const raw = path => new Promise(resolve => {
      const req = get({ host: '127.0.0.1', port, path }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', () => resolve(0));
    });
    check('bad escape is 400', (await raw('/%zz')) === 400, 'not 400');
    check('traversal is 404', (await raw('/%2e%2e/secret.txt')) === 404, 'not 404');
    const failed = problems.length > 0;
    const step = failed
      ? { status:'failed', expected:'Acme fixture served intact', actual: problems.join('; ') }
      : { status:'passed' };
    const test = { status: failed ? 'unexpected' : 'expected', results:[{ status: step.status, steps:[step] }] };
    writeFileSync(arg('--report'), JSON.stringify({ errors:[], suites:[{ specs:[{ title:'Fixture serving', ok:!failed, tests:[test] }] }] }));
    process.exitCode = failed ? 1 : 0;
  `, { mode: 0o700 });
  assert.equal(run([mutation]).status, 0);
});
