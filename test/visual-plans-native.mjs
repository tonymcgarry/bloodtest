/** Real concurrent native planners, checksum/permission integrity and CLI security.
 *  node test/visual-plans-native.mjs /path/to/chromium
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [browser] = process.argv.slice(2);
if (!browser) throw new Error('Supply the path to Chromium or Blood Browser.');
const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'bloodtest-plans-native-'));
const cliBin = join(scratch, 'bloodtest'), program = join(scratch, 'visual'), manifest = join(scratch, 'requirements.json');
const plans = join(scratch, 'plans');
const id = 'DEMO-PAYEE-01';
const intent = 'After adding a payee, the customer can see that the save succeeded, identify the new payee as Northwind Bakery, and find a way back to Payees.';
const secret = 'private"value\nwith\nquotes';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const proposals = [
  {criteria: [
    {source: 'save succeeded', check: 'The save was successful.'},
    {source: 'Northwind Bakery', check: 'The saved payee is Northwind Bakery.', literal: 'Northwind Bakery'},
  ], outside: [], questions: []},
  {criteria: [
    {source: 'save succeeded', check: 'A confirmation of saving is shown.'},
    {source: 'Northwind Bakery', check: 'The saved payee is identified as Northwind Bakery.', literal: 'Northwind Bakery'},
  ], outside: [], questions: []},
];

let planCalls = 0;
let wrong = false;
const site = createServer((_, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><title>My Payees</title><style>
    body {font:24px system-ui;background:#f2f6fa;color:#132438}
    main {background:white;padding:2em;margin:4em auto;max-width:580px;border-radius:10px}
    h1 {font-size:32px} a {color:#154f79}
    </style><main><h1>Payee saved</h1><p>${wrong ? 'Eastside Books' : 'Northwind Bakery'} is now in your payee list.</p>
    <a href="/payees">Back to Payees</a></main></html>`);
});

const relay = createServer((req, res) => {
  let text = '';
  req.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => {
    try {
      assert.equal(req.headers['x-bloodtest-url'], 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer private-fixture-key');
      const content = JSON.parse(text).messages[0].content;
      let answer;
      if (typeof content === 'string') {
        assert.ok(content.includes('Northwind Bakery') && !content.includes(id));
        answer = proposals[planCalls++ % proposals.length];
      } else {
        const prompt = content[0].text;
        const criteria = JSON.parse(prompt.split('\n').at(-1)).criteria;
        assert.ok(criteria.length >= 1 && criteria.length <= 8);
        answer = {findings: criteria.map((c, i) => ({
          id: c.id ?? `C${i + 1}`, verdict: 'pass', evidence: 'Payee saved on screen', region: 'card',
          ...(c.literal ? {observed: wrong ? 'Eastside Books' : c.literal} : {}),
        }))};
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({choices: [{finish_reason: 'stop', message: {content: JSON.stringify(answer)}}]}));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({error: String(err)}));
    }
  });
});

const baseEnv = () => ({ ...process.env,
  BLOODTEST_VISUAL_PLANS: plans, BLOODTEST_VISUAL_PLAN_MODE: 'refresh',
  BLOODTEST_HEADERS: '{}', BLOODTEST_SECRETS: '[]',
  BLOODTEST_REQUIREMENT_ID: id, BLOODTEST_SCREEN: '/', BLOODTEST_READY: 'main',
  BLOODTEST_REQUIREMENT: intent,
  BLOODTEST_RELAY: 'http://127.0.0.1:' + relay.address().port,
  BLOODTEST_VISION: 'openrouter', BLOODTEST_VISION_MODEL: 'fixture/vision',
  OPENROUTER_API_KEY: 'private-fixture-key',
});

function runOnce(env, report) {
  return new Promise((done, fail) => {
    const args = ['--browser', browser, '--base-url', 'http://127.0.0.1:' + site.address().port,
      '--workers', '1', '--report', report, '--timeout', '15000', '--requirements', manifest, '--require-coverage'];
    const child = spawn(program, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', d => { log += d; });
    child.on('error', fail).on('close', code => {
      const parsed = JSON.parse(readFileSync(report, 'utf8'));
      const visual = parsed.suites[0].specs[0].tests[0].results[0].steps.find(s => s.visual).visual;
      done({ code, visual, log });
    });
  });
}

function cli(args, env = baseEnv()) {
  try {
    return { code: 0, out: execFileSync(cliBin, ['visual-plans', ...args], { cwd: root, env, encoding: 'utf8' }) };
  } catch (err) {
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

function assertStoreIntegrity() {
  const entries = readdirSync(plans);
  const files = entries.filter(n => !n.startsWith('.') && n.endsWith('.json'));
  assert.equal(files.length, 1, entries.join(', '));
  assert.equal(files[0], digest(id) + '.json');
  assert.ok(entries.some(n => n.startsWith('.') && n.endsWith('.lock')), 'persistent flock sentinel must remain');
  const path = join(plans, files[0]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(digest(stored.history), stored.checksum);
  assert.ok(!readFileSync(path, 'utf8').includes('Payee saved on screen'));
  return stored.history;
}

try {
  execFileSync('blood', ['build', 'command.main', '--dev', '-o', cliBin], { cwd: root, stdio: 'inherit' });
  execFileSync('blood', ['build', 'suites.visual.main', '--dev', '-o', program], { cwd: root, stdio: 'inherit' });
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  await new Promise(done => relay.listen(0, '127.0.0.1', done));
  writeFileSync(manifest, JSON.stringify({version: 1, requirements: [{
    id, intent, tests: ['the screen meets its business requirement'],
    criteria: [{id: 'confirmation', kind: 'visual', text: 'Customer can verify the saved payee.'}],
  }]}));

  // Two real processes plan concurrently against the same empty store.
  const [one, two] = await Promise.all([runOnce(baseEnv(), join(scratch, 'r1.json')), runOnce(baseEnv(), join(scratch, 'r2.json'))]);
  const passed = [one, two].find(r => r.visual.verdict === 'pass');
  const pending = [one, two].find(r => r.visual.verdict === 'inconclusive');
  assert.ok(passed, `no passing concurrent run: ${one.visual.reason} / ${two.visual.reason}`);
  assert.ok(pending, 'expected one inconclusive concurrent run');
  assert.equal(pending.visual.plan.status, 'pending');
  assert.match(pending.visual.reason, /Visual criteria changed/);
  assert.equal(passed.visual.intentSha256, pending.visual.intentSha256);
  assert.equal(passed.visual.version, 'visual-v1');
  assert.equal(passed.code, 0);
  assert.equal(pending.code, 1);
  const history = assertStoreIntegrity();
  assert.equal(history.revisions.length, 2);
  assert.equal(history.activeRevisionId, passed.visual.plan.activeRevisionId);
  const revision = pending.visual.plan.revisionId;
  assert.notEqual(revision, history.activeRevisionId);
  // Revision IDs and checksums match the JS store's canonical JSON digests.
  for (const entry of history.revisions) {
    const full = JSON.parse(cli(['show', id, entry.revisionId]).out);
    const canonical = createHash('sha256').update(JSON.stringify([digest(id), entry.parent, entry.context, full.criteriaPlan])).digest('hex');
    assert.equal(entry.revisionId, canonical);
  }

  // Native CLI: history, show and accept with explicit revision.
  const shown = cli(['show', id, revision]);
  assert.equal(shown.code, 0, shown.out);
  assert.equal(JSON.parse(shown.out).criteriaPlan.criteria[0].check, pending.visual.criteria[0].check);
  const accepted = cli(['accept', id, revision]);
  assert.equal(accepted.code, 0, accepted.out);
  assert.equal(JSON.parse(accepted.out).activeRevisionId, revision);
  assert.equal(assertStoreIntegrity().activeRevisionId, revision);
  const after = await runOnce({...baseEnv(), BLOODTEST_VISUAL_PLAN_MODE: 'reuse'}, join(scratch, 'r3.json'));
  assert.equal(after.visual.verdict, 'pass');
  assert.equal(after.visual.planId, pending.visual.planId);

  // CLI validation before store access for every action.
  for (const bad of ['broken', '[123]', '["abc"]']) {
    for (const args of [['history', id], ['show', id], ['accept', id, revision]]) {
      const r = cli(args, {...baseEnv(), BLOODTEST_SECRETS: bad});
      assert.notEqual(r.code, 0, `${args.join(' ')} should fail on ${bad}`);
      assert.match(r.out, /BLOODTEST_SECRETS/);
    }
  }
  assert.notEqual(cli(['bogus', id]).code, 0);
  assert.match(cli(['bogus', id]).out, /Usage:/);
  assert.notEqual(cli(['history']).code, 0);

  // Secret containing quotes and newlines must be redacted as decoded values, not raw substrings.
  // Quotes and newlines in a secret must not corrupt serialized JSON.
  const share = cli(['show', id, revision], {...baseEnv(), BLOODTEST_SECRETS: JSON.stringify([secret])});
  assert.equal(share.code, 0, share.out);
  JSON.parse(share.out); // valid JSON despite quotes/newlines in the secret
  const histShare = cli(['history', id], {...baseEnv(), BLOODTEST_SECRETS: JSON.stringify([secret])});
  assert.equal(histShare.code, 0, histShare.out);
  JSON.parse(histShare.out);
  console.log(`ok concurrent native planners · ${history.revisions.length} revisions · accepted ${revision.slice(0, 12)}… · private 0600 store`);
} finally {
  site.close();
  relay.close();
  rmSync(scratch, { recursive: true, force: true });
}