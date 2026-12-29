#!/usr/bin/env node
/** Controlled mutation testing against a disposable local HTTP fixture. No source or test rewriting in place. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { classify, inspect, score } from './mutation-results.mjs';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function local(name) {
  return typeof name === 'string' && !/[\0\\]/.test(name) &&
    name.split('/').every(part => part && !part.startsWith('.'));
}

// A fixture is read once into memory. Serve only these entries, never a request-derived filesystem path.
async function snapshot(root) {
  const files = new Map();
  let bytes = 0;
  async function visit(prefix) {
    for (const name of await readdir(join(root, prefix))) {
      const key = prefix + name;
      check(local(key), 'fixture contains a hidden or unsupported path');
      const path = join(root, key), stat = await lstat(path);
      if (stat.isDirectory()) { await visit(key + '/'); continue; }
      check(stat.isFile() && stat.nlink === 1, 'fixture must contain only ordinary files and directories');
      bytes += stat.size;
      check(files.size < 2048 && bytes <= 32 * 1024 * 1024, 'fixture exceeds 2048 files or 32 MiB');
      files.set(key, await readFile(path));
    }
  }
  await visit('');
  check(files.size, 'fixture is empty');
  return files;
}

export function apply(files, { file, find, replace }) {
  check(local(file) && files.has(file), 'missing or invalid target');
  check(typeof find === 'string' && find.length && typeof replace === 'string' && find !== replace,
    'expected two different strings and a nonempty search text');
  const bytes = files.get(file);
  check(Buffer.from(bytes.toString('utf8')).equals(bytes) && !bytes.includes(0), 'target must be UTF-8 text');
  const offset = bytes.indexOf(find);
  check(offset >= 0 && bytes.indexOf(find, offset + 1) === -1, 'expected exactly one occurrence');
  const result = new Map(files);
  result.set(file, Buffer.concat([bytes.subarray(0, offset), Buffer.from(replace),
    bytes.subarray(offset + Buffer.byteLength(find))]));
  return result;
}

const media = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.txt': 'text/plain' };

function site(files, requests) {
  return createServer((req, res) => {
    let path;
    try { path = decodeURIComponent(req.url.split('?')[0].slice(1)); }
    catch { res.writeHead(400).end(); return; }
    if (!path || path.endsWith('/')) path += 'index.html';
    if (!files.has(path)) { res.writeHead(404).end(); return; }
    requests.add(path);
    const data = files.get(path);
    res.writeHead(200, { 'Content-Type': media[extname(path)] ?? 'application/json',
      'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

async function runSuite(files, { suite, browser, timeoutMs, signal }) {
  signal.throwIfAborted();
  const dir = await mkdtemp(join(tmpdir(), 'bloodtest-mutant-'));
  const report = join(dir, 'run.json'), requests = new Set(), server = site(files, requests);
  try {
    await new Promise((ready, fail) => server.once('error', fail).listen(0, '127.0.0.1', ready));
    const args = ['--report', report, '--base-url', 'http://127.0.0.1:' + server.address().port,
      '--workers', '1', '--timeout', String(Math.max(100, timeoutMs - 10000)), '--expect-timeout', '1500'];
    if (browser) args.push('--browser', browser);
    signal.throwIfAborted();
    const child = spawn(suite, args, { detached: true, stdio: 'ignore' });
    const stop = () => {
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    };
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    signal.addEventListener('abort', stop, { once: true });
    let code;
    try {
      code = await new Promise((done, fail) => {
        child.once('error', () => fail(new Error('cannot start suite')));
        child.once('close', done);
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      stop();
    }
    signal.throwIfAborted();
    check(!timedOut, 'suite deadline exceeded');
    let data;
    try { data = JSON.parse(await readFile(report, 'utf8')); }
    catch { throw new Error('missing or malformed bloodtest report'); }
    return { rows: inspect(data, code), requests };
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  }
}

async function campaign(config, files, options) {
  const mutants = config.mutations.map(({ id, requirementId, file }) => ({ id, requirementId, file }));
  let baseline;
  try {
    baseline = await runSuite(files, options);
    check(baseline.rows.every(row => !row.failed), 'baseline has failing tests');
  } catch (error) {
    options.signal.throwIfAborted();
    for (const m of mutants) Object.assign(m, { status: 'inconclusive', reason: 'baseline unavailable' });
    return { baseline: { passed: false, reason: error.message }, mutants };
  }
  for (const [i, entry] of mutants.entries()) {
    let fixture;
    try { fixture = apply(files, config.mutations[i]); }
    catch (error) { Object.assign(entry, { status: 'invalid', reason: error.message }); continue; }
    try {
      const { rows, requests } = await runSuite(fixture, options);
      Object.assign(entry, classify(baseline.rows, rows, entry, requests.has(entry.file)));
    } catch (error) {
      options.signal.throwIfAborted();
      Object.assign(entry, { status: 'inconclusive', reason: error.message });
    }
  }
  return { baseline: { passed: true, tests: baseline.rows.length }, mutants };
}

async function main(signal) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    suite: { type: 'string' }, browser: { type: 'string' }, report: { type: 'string' },
    'timeout-ms': { type: 'string', default: '60000' },
  } });
  check(values.suite && positionals.length === 1, 'usage: node tools/mutation.mjs CONFIG --suite PROGRAM [--browser PATH] [--report FILE] [--timeout-ms N]');
  const timeoutMs = Number(values['timeout-ms']);
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000, 'invalid timeout');
  const manifest = await realpath(positionals[0]), suite = await realpath(values.suite);
  let config;
  try { config = JSON.parse(await readFile(manifest, 'utf8')); }
  catch { throw new Error('cannot read mutation configuration'); }
  check(local(config?.root) && Array.isArray(config.mutations) && config.mutations.length, 'invalid fixture directory or empty mutation list');
  const root = join(dirname(manifest), config.root);
  check(await realpath(root) === root && (await lstat(root)).isDirectory(), 'fixture must be a real subdirectory');
  const ids = new Set(), validId = id => typeof id === 'string' && /^[\w.-]{1,120}$/.test(id);
  for (const m of config.mutations) {
    check(validId(m?.id) && validId(m.requirementId) && !ids.has(m.id), 'invalid or duplicate mutation ID or missing requirement ID');
    check(local(m.file), 'mutation path must be a relative fixture path');
    ids.add(m.id);
  }
  let target;
  if (values.report) {
    const file = resolve(values.report);
    target = join(await realpath(dirname(file)), basename(file));
    check(target !== manifest && target !== suite && target !== root && !target.startsWith(root + sep),
      'report path overlaps the suite, manifest or fixture');
  }
  const files = await snapshot(root);
  const result = await campaign(config, files, { suite, browser: values.browser, timeoutMs, signal });
  const summary = score(result.mutants);
  const groups = new Map();
  for (const entry of result.mutants) {
    if (!groups.has(entry.requirementId)) groups.set(entry.requirementId, []);
    groups.get(entry.requirementId).push(entry);
  }
  const requirements = [...groups].map(([id, entries]) => ({ id, ...score(entries) }));
  const json = JSON.stringify({ version: 1, ...result, summary, requirements }, null, 2) + '\n';
  if (target) {
    const temp = target + '.' + randomUUID();
    try {
      await writeFile(temp, json, { flag: 'wx', mode: 0o600 });
      await rename(temp, target);
    } finally { await rm(temp, { force: true }); }
  } else process.stdout.write(json);
  console.error('Mutations: %d killed, %d survived, %d invalid, %d inconclusive', summary.killed, summary.survived, summary.invalid, summary.inconclusive);
  return summary.invalid || summary.inconclusive ? 2 : summary.survived ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const abort = new AbortController();
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => abort.abort(new Error('interrupted')));
  try { process.exitCode = await main(abort.signal); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
