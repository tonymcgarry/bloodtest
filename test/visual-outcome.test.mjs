/** Exercise visual decision logic offline with a scripted planner and observer. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { evaluateVisual } from './reference/visual-outcome.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const requirement = 'After booking, show seat 12A and the total of $55. Save the reservation.';
const plan = {
  criteria: [
    { source: 'show seat 12A', check: 'The selected seat is identified as 12A.' },
    { source: 'total of $55', check: 'The booking total is shown as $55.' },
  ],
  outside: ['Save the reservation.'],
  questions: [],
};
const seat = { id: 'C1', verdict: 'pass', evidence: 'Seat 12A is marked.', region: 'map' };
const total = { id: 'C2', verdict: 'pass', evidence: 'Total $55 is legible.', region: 'summary' };
const fail = { ...seat, verdict: 'fail', evidence: 'The selected seat is 12B.' };
const unclear = { ...total, verdict: 'inconclusive', evidence: 'Summary is redacted.' };
const asText = value => typeof value === 'string' ? value : JSON.stringify(value);
const payload = call => JSON.parse(call.prompt.split('\n').at(-1));

async function check({ draft = plan, reply = { findings: [seat, total] }, screenshot = png, ...options } = {}) {
  const calls = [], steps = [];
  const result = await evaluateVisual({
    requirement, provider: 'codex',
    image: async () => { steps.push('image'); return screenshot; },
    ...options,
  }, async request => {
    calls.push(request);
    steps.push(request.image ? 'observe' : 'plan');
    const answer = calls.length === 1 ? draft : reply;
    return typeof answer === 'function' ? answer(request) : asText(answer);
  });
  return { calls, steps, result };
}

test('only the requirement goes to planning, then the image and fixed numbered checks go to observation', async () => {
  const signal = new AbortController().signal;
  const { calls, steps, result } = await check({ provider: 'openrouter', model: 'example/vision', signal,
    draft: { ...plan, criteria: plan.criteria.map(c => ({ ...c, id: 'untrusted' })) },
    reply: { verdict: 'fail', findings: [total, { ...seat, check: 'changed', source: 'changed' }] },
  });
  assert.deepEqual(steps, ['plan', 'image', 'observe']);
  for (const call of calls) {
    assert.equal(call.signal, signal);
    assert.equal(call.provider, 'openrouter');
    assert.equal(call.model, 'example/vision');
  }
  assert.deepEqual(payload(calls[0]), { requirement });
  assert.equal(calls[0].image, undefined);
  assert.equal(calls[1].image, png);
  const criteria = plan.criteria.map((c, i) => ({ ...c, id: 'C' + (i + 1) }));
  assert.deepEqual(payload(calls[1]), { criteria });
  assert.ok(!calls[1].prompt.includes(plan.outside[0]));
  assert.deepEqual(result.criteria, [{ ...criteria[0], ...seat }, { ...criteria[1], ...total }]);
  assert.equal(result.verdict, 'pass');
  assert.deepEqual(result.outside, plan.outside);
  assert.equal(result.imageSha256, createHash('sha256').update(png).digest('hex'));
  assert.match(result.planId, /^[0-9a-f]{64}$/);
});

test('one contradiction outweighs uncertainty and the observer cannot override the overall verdict', async () => {
  const { result } = await check({ reply: { verdict: 'pass', findings: [unclear, fail] } });
  assert.equal(result.verdict, 'fail');
  assert.ok(result.reason.includes(fail.id) && result.reason.includes(fail.evidence));
  assert.equal(result.planId, (await check()).result.planId);
});

test('unclear visual evidence and unresolved questions each prevent a pass', async () => {
  const { result } = await check({ reply: { findings: [seat, unclear] } });
  assert.equal(result.verdict, 'inconclusive');
  assert.ok(result.reason.includes(unclear.evidence));
  const unlocated = await check({ reply: { findings: [{ ...seat, region: 'unknown' }, total] } });
  assert.equal(unlocated.result.verdict, 'inconclusive');
  const question = 'Is the seat also required on the receipt?';
  const ambiguous = await check({ draft: { ...plan, questions: [question] } });
  assert.equal(ambiguous.result.verdict, 'inconclusive');
  assert.ok(ambiguous.result.reason.includes(question));
});

test('a nonvisual requirement stops before reading the screenshot', async () => {
  const { result, steps } = await check({ requirement: plan.outside[0], draft: { ...plan, criteria: [] } });
  assert.deepEqual(steps, ['plan']);
  assert.equal(result.verdict, 'inconclusive');
  assert.deepEqual(result.outside, plan.outside);
});

test('invalid inputs stop before invoking a provider or reading the image', async () => {
  for (const options of [{ requirement: 'Payee is ••••' }, { requirement: '  ' }, { requirement: 'x'.repeat(12001) }, { provider: 'auto' }, { provider: 'openrouter' }]) {
    const { result, steps } = await check(options);
    assert.equal(result.verdict, 'inconclusive');
    assert.deepEqual(steps, []);
  }
});

test('a fabricated quote, repeated check, excessive list or malformed draft cannot reach the observer', async () => {
  const first = plan.criteria[0];
  for (const draft of [
    { ...plan, criteria: [{ ...first, source: 'show seat 12B' }] },
    { ...plan, criteria: [first, { ...first, check: first.check.toUpperCase() }] },
    { ...plan, criteria: Array.from({ length: 9 }, (_, i) => ({ ...first, check: 'Check ' + i })) },
    { ...plan, outside: null }, 'this is not JSON', '[]',
  ]) {
    const { result, steps } = await check({ draft });
    assert.equal(result.verdict, 'inconclusive');
    assert.deepEqual(result.criteria, []);
    assert.deepEqual(steps, ['plan']);
  }
});

test('every finding must have a unique known ID, allowed verdict, location and evidence', async () => {
  for (const findings of [
    [seat], [seat, seat], [seat, { ...total, id: 'C3' }], [seat, total, fail],
    [seat, { ...total, id: undefined }], [seat, { ...total, evidence: '  ' }],
    [seat, { ...total, region: null }], [seat, { ...total, verdict: 'probably' }],
  ]) {
    const { result } = await check({ reply: { findings } });
    assert.equal(result.verdict, 'inconclusive');
    assert.ok(result.criteria.every(c => !c.verdict));
  }
});

test('accepts a single JSON fence but rejects extra prose, broken JSON or oversized output', async () => {
  const json = JSON.stringify({ findings: [seat, total] });
  assert.equal((await check({ reply: '```json\n' + json + '\n```' })).result.verdict, 'pass');
  for (const reply of ['answer: ' + json, json.slice(0, -1), ' '.repeat(32768) + json]) {
    assert.equal((await check({ reply })).result.verdict, 'inconclusive');
  }
});

test('bad screenshot data is rejected locally', async () => {
  for (const screenshot of [null, Buffer.alloc(30), png.subarray(0, 12), png.subarray(0, -1), Buffer.alloc(10 * 1024 * 1024 + 1)]) {
    const { result, steps } = await check({ screenshot });
    assert.equal(result.verdict, 'inconclusive');
    assert.deepEqual(steps, ['plan', 'image']);
  }
});

test('provider and image errors are inconclusive and their details stay out of reports', async () => {
  const crash = () => { throw new Error('secret marker'); };
  for (const options of [{ draft: crash }, { image: crash }, { reply: crash }]) {
    const { result } = await check(options);
    assert.equal(result.verdict, 'inconclusive');
    assert.doesNotMatch(JSON.stringify(result), /secret marker/);
  }
});

test('a deadline can stop the request before planning or during observation', async () => {
  const aborted = await check({ signal: AbortSignal.abort() });
  assert.deepEqual(aborted.steps, []);
  assert.equal(aborted.result.verdict, 'inconclusive');
  const controller = new AbortController();
  const { result } = await check({ signal: controller.signal, reply({ signal }) {
    controller.abort();
    signal.throwIfAborted();
  } });
  assert.equal(result.verdict, 'inconclusive');
  assert.match(result.reason, /time limit/i);
});

test('exact data must be transcribed and compared even if the observer claims a pass', async () => {
  const draft = { ...plan, criteria: [{ ...plan.criteria[0], literal: '12A' }, plan.criteria[1]] };
  for (const [observed, verdict] of [['12A', 'pass'], ['12B', 'fail'], [undefined, 'inconclusive']]) {
    const { result } = await check({ draft, reply: { findings: [{ ...seat, observed }, total] } });
    assert.equal(result.verdict, verdict);
    assert.equal(result.criteria[0].verdict, verdict);
    assert.equal(result.criteria[0].observed, observed);
  }
  draft.criteria[0].literal = '12B';
  assert.deepEqual((await check({ draft })).steps, ['plan']);
});

test('a late observer cannot pass after the deadline', async () => {
  const controller = new AbortController();
  const { result } = await check({ signal: controller.signal, reply() {
    controller.abort();
    return JSON.stringify({ findings: [seat, total] });
  } });
  assert.equal(result.verdict, 'inconclusive');
  assert.match(result.reason, /time limit/i);
});
