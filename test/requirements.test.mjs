import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inventory, coverage, impacts } from '../tools/requirements.mjs';

const tests = [{ title: 'payees' }, { title: 'stock' }];
const rows = [
  { id: 'BR1', tests: ['payees'], revision: 'a', intentSha256: 'pinned',
    criteria: [{ id: 'read', kind: 'visual' }, { id: 'stored', kind: 'assertion' }] },
  { id: 'BR2', tests: ['stock'], revision: 'b', criteria: [{ id: 'total', kind: 'assertion' }] },
];
const visual = { status: 'passed', visual: { requirementId: 'BR1', planId: 'v1', intentSha256: 'pinned',
  criteria: [{ verdict: 'pass' }], verdict: 'pass' } };
const stored = { status: 'passed', requirement: { id: 'BR1', criterionId: 'stored' } };
const result = (steps, status = 'passed') => ({ status, steps, retry: 0 });
function report(...results) {
  return { suites: [{ specs: [{ title: 'payees', index: 0, tests: [{ results }] }] }] };
}
test('a passing body alone earns no coverage, only executed checks count', () => {
  assert.equal(coverage(rows, report(result([]))).summary.untested, 2);
  const some = coverage(rows, report(result([visual])));
  assert.equal(some.summary.partial, 1);
  assert.equal(some.requirements[0].criteria[0].evidence[0].planId, 'v1');
  const verified = coverage(rows, report(result([visual, stored])));
  assert.equal(verified.summary.verified, 1);
  assert.equal(verified.summary.untested, 1);
  assert.equal(verified.complete, false);
});
test('coverage reads every file in a folder suite', () => {
  const input = report(result([visual, stored]));
  const total = { status: 'passed', requirement: { id: 'BR2', criterionId: 'total' } };
  input.suites.push({ specs: [{ title: 'stock', index: 1, tests: [{ results: [result([total])] }] }] });
  assert.equal(coverage(rows, input).summary.verified, 2);
});
test('conflicting, missing or unrelated evidence cannot verify a criterion', () => {
  const outcome = (...attempts) => coverage(rows, report(...attempts)).requirements[0].status;
  assert.equal(outcome(result([stored], 'skipped')), 'untested');
  assert.equal(outcome(result([{ ...stored, status: 'failed' }], 'failed')), 'failed');
  assert.equal(outcome(result([stored, visual], 'failed'), result([stored, visual])), 'inconclusive');
  assert.equal(outcome(result([{ ...visual, visual: { ...visual.visual, intentSha256: 'old' } }, stored])), 'inconclusive');
  assert.equal(outcome(result([{ ...visual, visual: { ...visual.visual, verdict: 'inconclusive' } }], 'failed')), 'inconclusive');
  assert.equal(outcome(result([{ ...stored, requirement: { id: 'BR1', criterionId: 'read' } }])), 'untested');
  assert.equal(coverage(rows, report(result([{ status: 'passed', requirement: { id: 'BR2', criterionId: 'total' } }]))).summary.untested, 2);
});
test('revision changes, removed requirements and new visual plans select the right owners', () => {
  const select = (current, active = {}) => impacts(current, rows, active, {}, { tests, since: null, env: {} });
  assert.equal(select(rows).byTitle.size, 0);
  assert.deepEqual([...select([rows[0]]).byTitle.keys()], ['stock']);
  assert.deepEqual([...select(rows, { BR1: 'updated' }).byTitle.keys()], ['payees']);
  const standalone = prior => impacts([], [], { DEMO: 'approved' }, { DEMO: prior }, { tests, since: null, env: {} });
  assert.equal(standalone('approved').full, '');
  assert.match(standalone('old').full, /visual plan changed/);
  assert.deepEqual([...select([rows[0], { ...rows[1], revision: 'c', tests: ['payees'] }]).byTitle.keys()].sort(), ['payees', 'stock']);
  assert.match(select([...rows, { id:'BR3', tests:[], revision:'c' }]).full, /without linked tests/);
});
test('reject duplicate IDs, stale test titles and missing criteria before starting workers', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'bloodtest-req-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const file = join(tmp, 'inventory.json');
  const valid = { id: 'BR1', intent: 'business intent', tests: ['payees'], criteria: [{ id: 'id', text: 'is visible' }] };
  for (const requirements of [[], [valid, valid], [{ ...valid, tests: ['missing'] }],
    [{ ...valid, criteria: [] }], [{ ...valid, criteria: [...valid.criteria, ...valid.criteria] }]]) {
    writeFileSync(file, JSON.stringify({ version: 1, requirements }));
    await assert.rejects(inventory(file, tests), /Requirements/);
  }
  writeFileSync(file, JSON.stringify({ version: 1, requirements: [valid] }));
  assert.doesNotMatch(JSON.stringify(await inventory(file, tests)), /business intent|is visible/);
});
