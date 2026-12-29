// A test title is a routing hint only. Verification needs an executed, named assertion.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { visualPlanFingerprint } from './visual-plans.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(id);
const text = str => typeof str === 'string' && str.trim().length > 0;
function validate(ok, why) {
  if (!ok) throw new Error('Requirements — ' + why);
}

// Persist digests, IDs and routing information, never the intent or expected values.
export async function inventory(path, tests) {
  if (!path) return [];
  let spec;
  try { spec = JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new Error('Cannot read requirements JSON'); }
  validate(spec?.version === 1 && Array.isArray(spec.requirements) && spec.requirements.length, 'expected version 1 with a nonempty requirements array');
  const seen = new Set();
  const titles = tests && new Set(tests.map(t => t.title));
  return spec.requirements.map(row => {
    validate(validId(row?.id) && !seen.has(row.id), 'invalid or duplicate requirement ID');
    const { id, intent, criteria, tests: linked } = row;
    seen.add(id);
    validate(text(intent) && Array.isArray(linked) && linked.every(text) && new Set(linked).size === linked.length, id + ' needs intent and unique test titles');
    validate(!titles || linked.every(t => titles.has(t)), id + ' links an unknown test title');
    validate(Array.isArray(criteria) && criteria.length, id + ' needs at least one criterion');
    const ids = new Set();
    const checks = criteria.map(c => {
      validate(validId(c?.id) && !ids.has(c.id) && text(c.text), id + ' has an invalid or duplicate criterion');
      ids.add(c.id);
      const kind = c.kind ?? 'assertion';
      validate(kind === 'assertion' || kind === 'visual', id + ' has an invalid criterion kind');
      return { id: c.id, kind, text: c.text };
    }).sort((a, b) => a.id.localeCompare(b.id));
    validate(checks.filter(c => c.kind === 'visual').length <= 1, id + ' can have only one visual checkpoint');
    const names = [...linked].sort();
    return { id, tests: names, revision: hash([intent, checks, names]),
      intentSha256: createHash('sha256').update(intent).digest('hex'), criteria: checks.map(({ id, kind }) => ({ id, kind })) };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

// A caller can vary one rule at runtime without invalidating every unrelated test.
export function bindRuntime(rows, input) {
  const { BLOODTEST_REQUIREMENT_ID: id, BLOODTEST_REQUIREMENT: intent } = process.env;
  const row = rows.find(r => r.id === id);
  if (row && input.since === null && input.regression) {
    row.revision = hash([row.revision, intent]);
    input.boundRequirement = true;
  }
  return rows;
}

export async function revisions(rows) {
  const ids = rows.filter(r => r.criteria.some(c => c.kind === 'visual')).map(r => r.id);
  if (process.env.BLOODTEST_REQUIREMENT_ID) ids.push(process.env.BLOODTEST_REQUIREMENT_ID);
  const pairs = [];
  for (const id of new Set(ids)) pairs.push([id, await visualPlanFingerprint(id)]);
  return Object.fromEntries(pairs);
}

// Independent of the Git diff. Include old owners for removed or reassigned rules.
export function impacts(rows, previous, active, priorActive, { since, tests, env = process.env }) {
  const old = new Map(previous.map(r => [r.id, r]));
  const now = new Map(rows.map(r => [r.id, r]));
  const byTitle = new Map(), changes = [];
  const titles = new Set(tests.map(t => t.title));
  const changed = (id, reason) => {
    const linked = [...new Set([...(now.get(id)?.tests ?? []), ...(old.get(id)?.tests ?? [])])].filter(t => titles.has(t));
    changes.push({ id, reason, tests: linked });
    for (const t of linked) byTitle.set(t, 'requirement ' + id + ' — ' + reason);
  };
  for (const [id, row] of now) {
    if (old.get(id)?.revision !== row.revision) changed(id, old.has(id) ? 'changed' : 'new or no baseline');
    else if (Object.hasOwn(active, id) && (since !== null || priorActive[id] !== active[id]))
      changed(id, since !== null ? 'visual plan outside Git' : 'visual plan changed');
  }
  for (const id of old.keys()) if (!now.has(id)) changed(id, 'removed');
  let full = '';
  // A standalone checkpoint has no manifest owners. An approval can change its
  // active criteria even when both the application and runtime intent are identical.
  if (since === null && Object.keys(active).some(id => !now.has(id) && priorActive[id] !== active[id]))
    full = 'visual plan changed without linked tests';
  if (since !== null && (env.BLOODTEST_REQUIREMENT_ID || env.BLOODTEST_REQUIREMENT)) {
    const id = env.BLOODTEST_REQUIREMENT_ID;
    if (id && now.has(id)) {
      if (!changes.some(c => c.id === id)) changed(id, 'runtime intent outside Git');
    } else full = 'runtime requirement outside Git';
  }
  if (since !== null && env.BLOODTEST_REGRESSION_KEY) full = 'external revision outside Git';
  if (env.BLOODTEST_VISUAL_PLAN_MODE === 'refresh') full = 'visual plan refresh requested';
  if (changes.some(c => !c.tests.length)) full = 'changed requirement without linked tests';
  return { byTitle, changes, full };
}

function statusOf(evidence) {
  if (!evidence.length) return 'untested';
  if (evidence.some(e => e.status === 'failed')) return 'failed';
  if (evidence.some(e => e.status !== 'passed')) return 'inconclusive';
  return 'verified';
}

export function coverage(rows, report) {
  const requirements = rows.map(row => {
    const evidence = new Map(row.criteria.map(c => [c.id, []]));
    const visualId = row.criteria.find(c => c.kind === 'visual')?.id;
    for (const suite of report.suites) for (const spec of suite.specs) {
      if (!row.tests.includes(spec.title)) continue;
      for (const test of spec.tests) for (const result of test.results) {
        if (result.status === 'skipped') continue;
        for (const [i, step] of result.steps.entries()) {
          const visual = step.visual;
          const ref = step.requirement;
          const criterion = visual ? visualId : ref?.criterionId;
          if ((visual ? visual.requirementId : ref?.id) !== row.id || !evidence.has(criterion)) continue;
          if (!visual && criterion === visualId) continue;
          let status = step.status;
          if (visual) {
            if (row.intentSha256 !== visual.intentSha256) status = 'inconclusive';
            else if (visual.verdict === 'fail') status = 'failed';
            else if (visual.verdict !== 'pass' || !visual.criteria?.length ||
              !visual.criteria.every(c => c.verdict === 'pass')) status = 'inconclusive';
          }
          if (test.results.length > 1 && test.results.at(-1).status === 'passed') status = 'inconclusive';
          else if (result.status !== 'passed' && status === 'passed') status = 'inconclusive';
          evidence.get(criterion).push({ test: spec.title, index: spec.index, attempt: result.retry, step: i, status,
            ...(visual?.planId ? { planId: visual.planId } : {}) });
        }
      }
    }
    const criteria = row.criteria.map(c => ({ ...c, status: statusOf(evidence.get(c.id)), evidence: evidence.get(c.id) }));
    const has = status => criteria.some(c => c.status === status);
    const status = has('failed') ? 'failed' : has('inconclusive') ? 'inconclusive' :
      !has('verified') ? 'untested' : has('untested') ? 'partial' : 'verified';
    return { id: row.id, revision: row.revision, status, criteria };
  });
  const summary = { total: requirements.length, verified: 0, partial: 0, failed: 0, inconclusive: 0, untested: 0 };
  for (const req of requirements) summary[req.status]++;
  return { version: 1, complete: summary.total > 0 && summary.verified === summary.total, summary, requirements };
}
