/** Offline, injected model and private per-test stores. No browser or CLI credentials needed. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateVisual } from './reference/visual-outcome.mjs';
import { acceptPlan, visualPlanFingerprint } from './reference/visual-plans.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const requirementId = '../untrusted/payees';
const requirement = 'Display the total at the checkout stage.';
const check = { source: 'the total', check: 'The total is legible.' };
const base = { criteria: [check], outside: [], questions: [] };
const alternative = { criteria: [{ ...check, check: 'The amount is readable.' }], outside: ['Whether charged'], questions: [] };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'visual-plans-test-'));
  const keys = ['BLOODTEST_VISUAL_PLANS', 'BLOODTEST_VISUAL_PLAN_MODE', 'BLOODTEST_VISUAL_PLAN_ID',
    'BLOODTEST_SECRETS', 'OPENROUTER_API_KEY'];
  const previous = keys.map(k => process.env[k]);
  for (const k of keys) delete process.env[k];
  process.env.BLOODTEST_VISUAL_PLANS = dir;
  t.after(() => {
    keys.forEach((k, i) => { if (previous[i] === undefined) delete process.env[k]; else process.env[k] = previous[i]; });
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function run(proposal = base, options = {}) {
  const calls = [];
  const result = await evaluateVisual({ requirementId, requirement, provider: 'codex',
    image: async () => { calls.push('read'); return png; }, ...options }, async ({ image }) => {
    calls.push(image ? 'review' : 'derive');
    if (!image) return JSON.stringify(proposal);
    return JSON.stringify({ findings: [{ id: 'C1', verdict: 'pass', evidence: 'Only-on-screen value 42', region: 'top' }] });
  });
  return { ...result, calls };
}

function cli(action, ...args) {
  const tool = fileURLToPath(new URL('./reference/visual-plans.mjs', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, [tool, action, requirementId, ...args], { encoding: 'utf8' }));
}

test('one derivation per ID and intent, fresh visual observations, private local history', async t => {
  const dir = setup(t);
  assert.equal(await visualPlanFingerprint(requirementId), null);
  const first = await run();
  assert.deepEqual(first.calls, ['derive', 'read', 'review']);
  assert.equal(first.plan.status, 'generated');
  assert.equal(first.intentSha256, createHash('sha256').update(requirement).digest('hex'));
  const again = await run(alternative);
  assert.deepEqual(again.calls, ['read', 'review']);
  assert.equal(again.plan.status, 'reused');
  assert.equal(again.planId, first.planId);
  assert.equal(again.plan.activeRevisionId, await visualPlanFingerprint(requirementId));
  assert.equal(again.verdict, 'pass');
  const file = join(dir, readdirSync(dir)[0]);
  assert.match(readdirSync(dir)[0], /^[a-f0-9]{64}\.json$/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const raw = readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /Only-on-screen|checkout stage|untrusted|iVBORw0/);
  assert.deepEqual((await run(base, { requirementId: 'another-id' })).calls, ['derive', 'read', 'review']);
});

test('refresh reports changes and cannot promote any new checks without explicit acceptance', async t => {
  setup(t);
  const first = await run();
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'refresh';
  assert.equal((await run()).plan.status, 'refreshed');
  const proposal = await run(alternative);
  assert.equal(proposal.verdict, 'inconclusive');
  assert.equal(proposal.plan.status, 'pending');
  assert.deepEqual(proposal.calls, ['derive']);
  assert.deepEqual(proposal.plan.changes.changed, ['C1']);
  assert.equal(proposal.plan.changes.outside, true);
  assert.equal(await visualPlanFingerprint(requirementId), first.plan.revisionId);
  assert.equal(cli('history').revisions.length, 2);
  assert.equal(cli('show', proposal.plan.revisionId).criteriaPlan.criteria[0].check, alternative.criteria[0].check);
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'reuse';
  assert.equal((await run()).planId, first.planId);
  assert.equal(cli('accept', proposal.plan.revisionId).activeRevisionId, proposal.plan.revisionId);
  const result = await run();
  assert.equal(result.planId, proposal.planId);
  assert.equal(result.verdict, 'pass');
  await assert.rejects(acceptPlan(requirementId, proposal.plan.revisionId), /superseded/);
  await assert.rejects(acceptPlan(requirementId, 'bad'), /complete/);
});

test('updated intent, provider or model proposes a distinct version even if the checks match', async t => {
  setup(t);
  const before = await run();
  for (const [field, value, name] of [['requirement', requirement + ' Today.', 'intent'], ['provider', 'claude', 'provider'],
    ['model', 'other-model', 'model']]) {
    const updated = await run(base, { [field]: value });
    assert.equal(updated.plan.status, 'pending');
    assert.equal(updated.planId, before.planId);
    assert.notEqual(updated.plan.revisionId, before.plan.revisionId);
    assert.deepEqual(updated.plan.changes.inputs, [name]);
    assert.deepEqual((await run(base, { [field]: value })).calls, []);
    assert.equal(await visualPlanFingerprint(requirementId), before.plan.activeRevisionId);
  }
});

test('locking requires the precise active revision, makes no planning call and fails closed on stale intent', async t => {
  setup(t);
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'locked';
  const missing = await run();
  assert.deepEqual(missing.calls, []);
  assert.equal(missing.verdict, 'inconclusive');
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'reuse';
  const initial = await run();
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'locked';
  process.env.BLOODTEST_VISUAL_PLAN_ID = initial.plan.revisionId;
  const locked = await run();
  assert.equal(locked.plan.status, 'locked');
  assert.deepEqual(locked.calls, ['read', 'review']);
  assert.deepEqual((await run(base, { requirement: requirement + ' Updated.' })).calls, []);
  process.env.BLOODTEST_VISUAL_PLAN_ID = '0'.repeat(64);
  assert.deepEqual((await run()).calls, []);
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'off';
  assert.deepEqual((await run()).calls, []);
});

test('no invalid, sensitive or unresolved checks enter the store, and altered histories cannot be reused', async t => {
  const dir = setup(t);
  const sensitive = 'hide"this';
  const hidden = await run({ ...base, criteria: [{ ...check, check: sensitive }] },
    { clean: text => text.replaceAll(sensitive, '••••') });
  assert.equal(hidden.verdict, 'inconclusive');
  assert.deepEqual(hidden.calls, ['derive']);
  assert.doesNotMatch(JSON.stringify(hidden), /hide/);
  assert.equal((await run({ ...base, questions: ['Which total?'] })).verdict, 'inconclusive');
  assert.equal((await run({ ...base, criteria: [] })).verdict, 'inconclusive');
  assert.equal((await run({ ...base, criteria: [{ ...check, source: 'nonexistent' }] })).verdict, 'inconclusive');
  assert.deepEqual(readdirSync(dir), []);
  await run();
  const path = join(dir, readdirSync(dir)[0]);
  writeFileSync(path, readFileSync(path, 'utf8').replace('legible', 'changed'));
  const broken = await run();
  assert.equal(broken.verdict, 'inconclusive');
  assert.deepEqual(broken.calls, []);
  await assert.rejects(visualPlanFingerprint(requirementId), /history/);
});

test('concurrent planners cannot overwrite each other or silently accept conflicting checks', async t => {
  setup(t);
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'refresh';
  const results = await Promise.all([run(base), run(alternative)]);
  assert.deepEqual(results.map(x => x.verdict).sort(), ['inconclusive', 'pass']);
  assert.equal(cli('history').revisions.length, 2);
  assert.equal(await visualPlanFingerprint(requirementId), results.find(r => r.verdict === 'pass').plan.revisionId);
});

test('opting out retains two separate calls and writes no files', async t => {
  const dir = setup(t);
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'off';
  for (const draft of [base, alternative]) {
    const result = await run(draft);
    assert.equal(result.plan.status, 'ephemeral');
    assert.deepEqual(result.calls, ['derive', 'read', 'review']);
  }
  assert.deepEqual(readdirSync(dir), []);
});

test('dropping all checks on refresh surfaces drift and preserves the active revision', async t => {
  setup(t);
  const original = await run();
  process.env.BLOODTEST_VISUAL_PLAN_MODE = 'refresh';
  const removed = await run({ ...base, criteria: [], questions: ['Which screen?'] });
  assert.equal(removed.verdict, 'inconclusive');
  assert.equal(removed.plan.status, 'unresolved');
  assert.deepEqual(removed.plan.changes.removed, ['C1']);
  assert.ok(removed.plan.changes.questions);
  assert.equal(await visualPlanFingerprint(requirementId), original.plan.revisionId);
  assert.equal(cli('history').revisions.length, 1);
});

test('new redaction rules also cover prior plans on inspection and block reuse', async t => {
  setup(t);
  await run();
  process.env.BLOODTEST_SECRETS = '["legible"]';
  assert.doesNotMatch(JSON.stringify(cli('show')), /legible/);
  const result = await run(base, { clean: s => s.replaceAll('legible', '••••') });
  assert.deepEqual(result.calls, []);
  assert.equal(result.verdict, 'inconclusive');
});
