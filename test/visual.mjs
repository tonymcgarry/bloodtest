/** Run the compiled checkpoint on a loopback site. By default all provider calls are intercepted
 *  by a loopback relay.
 *  node test/visual.mjs /path/to/chromium [--live [--wrong]]
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [browser, ...flags] = process.argv.slice(2);
if (!browser) throw new Error('Supply the path to Chromium or Blood Browser.');
const live = flags.includes('--live');
if (live && !['claude', 'codex', 'openrouter'].includes(process.env.BLOODTEST_VISION))
  throw new Error('Set BLOODTEST_VISION before opting into a live demo.');
const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'bloodtest-visual-'));
const program = join(scratch, 'visual'), report = join(scratch, 'report.json');
const manifest = join(scratch, 'requirements.json');
let wrong = false;
const server = createServer((_, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><title>My Payees</title><style>
    body {font:24px system-ui;background:#f2f6fa;color:#132438}
    main {background:white;padding:2em;margin:4em auto;max-width:580px;border-radius:10px}
    h1 {font-size:32px} a {color:#154f79}
    </style><main><h1>Payee saved</h1><p>${wrong ? 'Eastside Books' : 'Northwind Bakery'} is now in your payee list.</p>
    <a href="/payees">Back to Payees</a></main></html>`);
});
let planned = false, relayMode = 'pass';
const relay = createServer((req, res) => {
  let text = '';
  req.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => {
    try {
      assert.equal(req.headers['x-bloodtest-url'], 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer private-fixture-key');
      const content = JSON.parse(text).messages[0].content;
      const mode = relayMode;
      let answer;
      if (typeof content === 'string') {
        assert.equal(planned, false);
        assert.ok(content.includes('Northwind Bakery') && !content.includes('DEMO-PAYEE-01'));
        planned = true;
        answer = {criteria: [
          {source:'save succeeded',check:'The save was successful.'},
          {source:'Northwind Bakery',check:'The saved payee is Northwind Bakery.',literal:'Northwind Bakery'}
        ],outside:[],questions:[]};
      } else {
        assert.equal(content[1].type, 'image_url');
        writeFileSync(join(scratch, 'received.png'), Buffer.from(content[1].image_url.url.split(',')[1], 'base64'));
        answer = {findings: [
          {id:'C1',verdict:'pass',evidence:'Payee saved',region:'heading'},
          {id:'C2',verdict:mode,observed:mode === 'fail' ? 'Eastside Books' : 'Northwind Bakery',evidence:'private-fixture-key and private-fixture-value',region:'card'}
        ]};
        if (mode === 'partial') answer.findings.pop();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]}));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err) }));
    }
  });
});

async function run(expected, env, evidence = true) {
  wrong = expected === 'fail';
  planned = false;
  relayMode = env.FIXTURE ?? 'pass';
  const args = ['--browser', browser, '--base-url', 'http://127.0.0.1:' + server.address().port,
    '--workers', '1', '--report', report, '--timeout', live ? '180000' : '15000', '--live',
    '--requirements', manifest, '--require-coverage'];
  if (evidence) args.push('--evidence', join(scratch, 'evidence'));
  rmSync(report, { force: true });
  const child = spawn(program, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', data => { log += data; });
  const code = await new Promise((done, fail) => child.on('error', fail).on('close', done));
  const raw = readFileSync(report, 'utf8');
  const { suites, coverage } = JSON.parse(raw);
  const result = suites[0].specs[0].tests[0].results[0];
  const step = result.steps.find(s => s.visual);
  assert.ok(step, log);
  const v = step.visual;
  if (live) console.log(JSON.stringify(v, null, 2));
  assert.equal(v.requirementId, 'DEMO-PAYEE-01');
  assert.equal(v.verdict, expected, log);
  const status = { pass: 'verified', fail: 'failed', inconclusive: 'inconclusive' }[expected];
  assert.equal(coverage.summary[status], 1, log);
  assert.equal(coverage.complete, expected === 'pass');
  assert.equal(coverage.requirements[0].criteria[0].evidence.length, 1);
  assert.equal(step.status, expected === 'pass' ? 'passed' : 'failed');
  assert.equal(result.status, step.status);
  assert.equal(code, expected === 'pass' ? 0 : 1);
  assert.ok(log.includes('"visual":'));
  assert.doesNotMatch(raw + log, /private-fixture-key|private-fixture-value/);
  if (evidence) {
    const path = result.attachments.find(a => a.name === 'evidence').path;
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(saved.steps.find(s => s.visual).visual, v);
    if (v.imageSha256) {
      const picture = saved.pictures.find(p => p.file === v.snapshot);
      assert.equal(picture.failed, expected !== 'pass');
      const png = readFileSync(join(dirname(path), picture.file));
      assert.equal(createHash('sha256').update(png).digest('hex'), v.imageSha256);
      if (!live) assert.deepEqual(readFileSync(join(scratch, 'received.png')), png);
    }
  } else {
    assert.equal(v.snapshot, undefined);
    assert.equal(result.attachments.length, 0);
  }
  console.log(`ok ${v.provider ?? 'unconfigured'} · ${v.verdict} · ${v.criteria.length} checks`);
  return v;
}

try {
  execFileSync('blood', ['build', 'suites.visual.main', '--dev', '-o', program], { cwd: root, stdio: 'inherit' });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  await new Promise(done => relay.listen(0, '127.0.0.1', done));
  const env = { ...process.env, BLOODTEST_VISUAL_PLANS: join(scratch, 'plans'), BLOODTEST_VISUAL_PLAN_MODE: 'reuse', BLOODTEST_HEADERS: '{}', BLOODTEST_SECRETS: '[]',
    BLOODTEST_REQUIREMENT_ID: 'DEMO-PAYEE-01', BLOODTEST_SCREEN: '/', BLOODTEST_READY: 'main',
    BLOODTEST_REQUIREMENT: 'After adding a payee, the customer can see that the save succeeded, identify the new payee as Northwind Bakery, and find a way back to Payees.' };
  delete env.BLOODTEST_VISION_HELPER;
  delete env.BLOODTEST_VISUAL_PLAN_ID;
  writeFileSync(manifest, JSON.stringify({ version: 1, requirements: [{
    id: env.BLOODTEST_REQUIREMENT_ID, intent: env.BLOODTEST_REQUIREMENT,
    tests: ['the screen meets its business requirement'],
    criteria: [{ id: 'confirmation', kind: 'visual', text: 'Customer can verify the saved payee.' }],
  }] }));
  if (live) {
    await run(flags.includes('--wrong') ? 'fail' : 'pass', env);
  } else {
    Object.assign(env, { BLOODTEST_RELAY: 'http://127.0.0.1:' + relay.address().port,
      BLOODTEST_VISION: 'openrouter', BLOODTEST_VISION_MODEL: 'fixture/vision',
      OPENROUTER_API_KEY: 'private-fixture-key', BLOODTEST_SECRETS: '["private-fixture-value"]' });
    for (const mode of ['pass', 'fail', 'inconclusive', 'partial']) {
      const v = await run(mode === 'partial' ? 'inconclusive' : mode, { ...env, FIXTURE: mode });
      assert.equal(v.criteria.length, 2);
      if (mode === 'partial') assert.match(v.reason, /validating the findings/);
      else assert.equal(v.criteria[1].evidence, '•••• and ••••');
    }
    await run('pass', { ...env, FIXTURE: 'pass' }, false);
    assert.match((await run('inconclusive', { ...env, OPENROUTER_API_KEY: '' })).reason, /OPENROUTER_API_KEY/);
    assert.match((await run('inconclusive', { ...env, BLOODTEST_SECRETS: '["Northwind Bakery"]' })).reason, /masked/);
    assert.match((await run('inconclusive', { ...env, BLOODTEST_VISION: '' })).reason, /BLOODTEST_VISION/);
    assert.match((await run('inconclusive', { ...env, BLOODTEST_SECRETS: 'broken' })).reason, /BLOODTEST_SECRETS/);
  }
} finally {
  server.close();
  relay.close();
  rmSync(scratch, { recursive: true, force: true });
}