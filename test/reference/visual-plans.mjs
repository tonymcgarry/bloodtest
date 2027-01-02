// One private, atomically replaced history per checkpoint. A refresh may propose a
// new revision, but only an explicit acceptance can move an existing baseline.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const schema = 'visual-plans-v1';
const isId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
export class PlanError extends Error {}

function check(ok, message = 'Invalid visual plan history. Restore a trusted copy.') {
  if (!ok) throw new PlanError(message);
}

function location(requirementId) {
  check(typeof requirementId === 'string' && requirementId.trim(), 'Missing visual checkpoint ID.');
  const dir = process.env.BLOODTEST_VISUAL_PLANS || join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'bloodtest', 'visual-plans', digest(process.cwd()));
  const key = digest(requirementId);
  return { dir, key, file: join(dir, key + '.json') };
}

async function read({ file, key }) {
  let data;
  try { data = JSON.parse(await readFile(file, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return { schema, key, activeRevisionId: null, revisions: [] };
    throw new PlanError('Could not read visual plan history. Check permissions and file contents.');
  }
  const { history, checksum } = data ?? {};
  check(history?.schema === schema && history.key === key && digest(history) === checksum &&
    Array.isArray(history.revisions) && isId(history.activeRevisionId));
  for (const entry of history.revisions) {
    check(entry && entry.revisionId === digest([key, entry.parent, entry.context, entry.criteriaPlan]));
  }
  check(active(history));
  return history;
}

const active = history => history.revisions.find(e => e.revisionId === history.activeRevisionId);

export async function visualPlanFingerprint(requirementId) {
  if (!requirementId || process.env.BLOODTEST_VISUAL_PLAN_MODE === 'off') return null;
  return (await read(location(requirementId))).activeRevisionId;
}

// Only hold the lock for the local read/modify/write, never during a provider call.
async function update(store, change) {
  await mkdir(store.dir, { recursive: true, mode: 0o700 });
  const lock = store.file + '.lock', temp = store.file + '.' + randomUUID();
  for (let i = 0; ; i++) {
    try { await mkdir(lock, { mode: 0o700 }); break; }
    catch (err) {
      if (err.code !== 'EEXIST' || i >= 25) throw new PlanError('Visual plan store is busy or inaccessible.');
      await pause(20);
    }
  }
  try {
    const history = await read(store);
    const result = change(history);
    await writeFile(temp, JSON.stringify({ history, checksum: digest(history) }), { mode: 0o600, flag: 'wx' });
    await rename(temp, store.file);
    return result;
  } finally {
    await Promise.all([rm(temp, { force: true }), rm(lock, { recursive: true, force: true })]);
  }
}

// Report the changed IDs, without re-exposing potentially sensitive historical text.
function diff(before, after) {
  const old = before.criteriaPlan, next = after.criteriaPlan;
  return {
    inputs: Object.keys(after.context).filter(k => before.context[k] !== after.context[k]),
    added: next.criteria.slice(old.criteria.length).map(c => c.id),
    removed: old.criteria.slice(next.criteria.length).map(c => c.id),
    changed: next.criteria.filter((c, i) => old.criteria[i] && digest(c) !== digest(old.criteria[i])).map(c => c.id),
    outside: digest(old.outside) !== digest(next.outside),
    questions: digest(old.questions) !== digest(next.questions),
  };
}

export async function resolvePlan({ requirementId, requirement, planner, provider, model, generate, validate }) {
  const mode = process.env.BLOODTEST_VISUAL_PLAN_MODE || 'reuse';
  const pin = process.env.BLOODTEST_VISUAL_PLAN_ID;
  check(['reuse', 'refresh', 'locked', 'off'].includes(mode), 'Invalid BLOODTEST_VISUAL_PLAN_MODE.');
  check(!pin || (mode === 'locked' && isId(pin)), 'Use a full revision ID with locked mode.');
  if (mode === 'off') return { criteriaPlan: await generate(), plan: { mode, status: 'ephemeral', activeRevisionId: null } };

  const store = location(requirementId);
  const history = await read(store);
  const previous = active(history);
  const context = { intent: digest(requirement), planner: digest(planner), provider, model };
  const matches = revision => revision && digest(revision.context) === digest(context);
  const output = (entry, status, current) => {
    const criteriaPlan = validate(entry.criteriaPlan);
    check(digest(criteriaPlan) === digest(entry.criteriaPlan));
    const plan = { mode, status, revisionId: entry.revisionId, activeRevisionId: current.revisionId };
    if (status === 'pending') plan.changes = diff(current, entry);
    return { criteriaPlan, plan };
  };
  if (mode === 'locked') {
    check(matches(previous) && (!pin || pin === previous.revisionId),
      'No active visual plan matches the locked requirement, planner, model and revision.');
    return output(previous, 'locked', previous);
  }
  if (mode === 'reuse' && previous) {
    if (matches(previous)) return output(previous, 'reused', previous);
    const candidate = history.revisions.findLast(e => e.parent === previous.revisionId && matches(e));
    if (candidate) return output(candidate, 'pending', previous);
  }

  const criteriaPlan = await generate();
  if (!criteriaPlan.criteria.length || criteriaPlan.questions.length) {
    const plan = { mode, status: 'unresolved', activeRevisionId: previous?.revisionId ?? null };
    if (previous) plan.changes = diff(previous, { context, criteriaPlan });
    return { criteriaPlan, plan };
  }
  return update(store, current => {
    const base = active(current);
    if (matches(base) && digest(base.criteriaPlan) === digest(criteriaPlan))
      return output(base, mode === 'refresh' ? 'refreshed' : 'reused', base);
    check(!previous || base?.revisionId === previous.revisionId, 'The active visual plan changed during planning. Retry the check.');
    const parent = base?.revisionId ?? null;
    const revisionId = digest([store.key, parent, context, criteriaPlan]);
    const entry = { revisionId, parent, context, criteriaPlan, createdAt: new Date().toISOString() };
    if (!current.revisions.some(e => e.revisionId === revisionId)) current.revisions.push(entry);
    if (!base) current.activeRevisionId = revisionId;
    return output(entry, base ? 'pending' : 'generated', base ?? entry);
  });
}

export async function acceptPlan(requirementId, revisionId) {
  check(isId(revisionId), 'Supply the complete visual revision ID to accept.');
  return update(location(requirementId), history => {
    const candidate = history.revisions.find(e => e.revisionId === revisionId);
    check(candidate && candidate.parent === history.activeRevisionId, 'Unknown or superseded proposal for this checkpoint.');
    history.activeRevisionId = revisionId;
    return { activeRevisionId: revisionId };
  });
}

async function cli([action, requirementId, revisionId]) {
  if (action === 'accept') return acceptPlan(requirementId, revisionId);
  const history = await read(location(requirementId));
  if (action === 'history') return { activeRevisionId: history.activeRevisionId,
    revisions: history.revisions.map(({ criteriaPlan, ...meta }) => ({ ...meta, planId: digest(criteriaPlan) })) };
  if (action === 'show') {
    const entry = history.revisions.find(e => e.revisionId === (revisionId || history.activeRevisionId));
    check(entry, 'Unknown visual revision.');
    return entry;
  }
  throw new PlanError('Usage: node tools/visual-plans.mjs history|show|accept REQUIREMENT_ID [REVISION_ID]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    // A value may have become sensitive since a revision was saved.
    const secrets = JSON.parse(process.env.BLOODTEST_SECRETS || '[]');
    check(Array.isArray(secrets) && secrets.every(s => typeof s === 'string' && s.length >= 4),
      'Invalid BLOODTEST_SECRETS for plan inspection.');
    if (process.env.OPENROUTER_API_KEY) secrets.push(process.env.OPENROUTER_API_KEY);
    const clean = (_, value) => typeof value === 'string'
      ? secrets.reduce((v, s) => v.replaceAll(s, '••••'), value) : value;
    console.log(JSON.stringify(await cli(process.argv.slice(2)), clean, 2));
  } catch (err) {
    console.error(err instanceof PlanError ? err.message : 'Cannot access the visual plan store.');
    process.exitCode = 2;
  }
}
