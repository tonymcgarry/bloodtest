// The controller calls this once before launching workers, then once after an unfiltered green run.
// No model calls. A missing dependency is a reason to run more tests, never evidence of safety.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { changedSince, gitDirectory, snapshot } from './regression-git.mjs';

import { inventory, impacts, revisions, coverage, bindRuntime } from './requirements.mjs';

const mapping = 'bloodtest.regression.json';
const version = 2;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const write = (file, data) => writeFile(file, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
const object = value => value && typeof value === 'object' && !Array.isArray(value);

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function paths(list, where) {
  check(Array.isArray(list), where + ' must be a list of paths');
  for (const p of list) {
    check(typeof p === 'string' && p && !/[*?\\\0]/.test(p) &&
      !p.replace(/\/$/, '').split('/').some(s => !s || s === '.' || s === '..'),
    where + ' needs repository-relative files or directories ending in /');
  }
  return list;
}

function settings(config, tests) {
  check(object(config), mapping + ' must be a JSON object');
  const cfg = { tests: {}, routes: {}, staticRoot: '', always: [], shared: [], ignore: [] };
  for (const key of Object.keys(config)) {
    check(Object.hasOwn(cfg, key), 'Unknown setting in ' + mapping + ' — ' + key);
    cfg[key] = config[key];
  }
  check(object(cfg.tests) && object(cfg.routes), 'tests and routes must be objects');
  check(Array.isArray(cfg.always) && cfg.always.every(t => typeof t === 'string'), 'always must contain test titles');
  const names = new Set(tests.map(t => t.title));
  for (const title of [...cfg.always, ...Object.keys(cfg.tests)])
    check(names.has(title), 'Unknown test in ' + mapping + ' — ' + JSON.stringify(title));
  for (const [title, list] of Object.entries(cfg.tests)) paths(list, title);
  for (const [route, list] of Object.entries(cfg.routes)) {
    check(route.startsWith('/') && !/[?#]/.test(route), 'Expected a URL path for ' + route);
    paths(list, route);
  }
  paths(cfg.shared, 'shared');
  paths(cfg.ignore, 'ignore');
  if (cfg.staticRoot !== '') {
    paths([cfg.staticRoot], 'staticRoot');
    if (!cfg.staticRoot.endsWith('/')) cfg.staticRoot += '/';
  }
  return cfg;
}

function matches(pattern, file) {
  return pattern === file || (pattern.endsWith('/') && file.startsWith(pattern));
}

// A reverse index avoids scanning every declaration for every changed file in a large merge.
export function select({ tests, config = {}, learned = [], changed, full, byTitle = new Map(), grep = '', shard = '', cases = [] }) {
  const cfg = settings(config, tests);
  const owners = new Map(), hits = new Map();
  const unmapped = new Set();
  tests.forEach(({ title, paths: declared }, i) => {
    const files = new Set([...paths(declared, title), ...(Object.hasOwn(cfg.tests, title) ? cfg.tests[title] : []),
      ...paths(learned[i] ?? [], 'recorded dependencies')]);
    if (!files.size) unmapped.add(i);
    for (const p of files) {
      if (!owners.has(p)) owners.set(p, []);
      owners.get(p).push(i);
    }
  });
  const ignored = [];
  for (const file of changed) {
    if (file === mapping || cfg.shared.some(p => matches(p, file))) {
      full ||= 'shared dependency — ' + file;
      continue;
    }
    let known = false;
    function mark(key) {
      for (const i of owners.get(key) ?? []) {
        known = true;
        if (!hits.has(i)) hits.set(i, file);
      }
    }
    mark(file);
    mark(file + '/');
    for (let j = file.indexOf('/'); j !== -1; j = file.indexOf('/', j + 1)) mark(file.slice(0, j + 1));
    if (!known) {
      if (cfg.ignore.some(p => matches(p, file))) ignored.push(file);
      else full ||= 'unmapped change — ' + file;
    }
  }
  const selected = [], omitted = [];
  const [part, count] = shard ? shard.split('/').map(Number) : [1, 1];
  let position = 0;
  tests.forEach(({ title }, index) => {
    const row = { index, title };
    let reason = full || byTitle.get(title);
    if (!reason && cfg.always.includes(title)) reason = 'always run';
    if (!reason && hits.has(index)) reason = 'depends on ' + hits.get(index);
    if (!reason && unmapped.has(index) && changed.length > ignored.length) reason = 'test dependencies unknown';
    if (!reason) omitted.push({ ...row, reason: (changed.length || byTitle.size) ? 'no affected dependency' : 'no changes' });
    else if (!title.includes(grep)) omitted.push({ ...row, reason: 'excluded by --grep' });
    else if (cases.length && !cases.includes(tests[index].case_id)) omitted.push({ ...row, reason: 'excluded by --cases' });
    else if (position++ % count !== part - 1) omitted.push({ ...row, reason: 'assigned to another shard' });
    else selected.push({ ...row, reason });
  });
  return { mode: full ? 'full' : selected.length ? 'affected' : 'none', changed, ignored, selected, omitted };
}

// Only repository paths and configured dependencies are retained. Discard the observed URLs.
export function learn(resources, cfg, files) {
  const dependencies = new Set();
  for (const url of resources) {
    for (const [route, list] of Object.entries(cfg.routes))
      if (matches(route, url)) for (const p of list) dependencies.add(p);
    let path;
    try { path = decodeURIComponent(url.slice(1)); } catch { continue; }
    const file = cfg.staticRoot + path + (!path || path.endsWith('/') ? 'index.html' : '');
    if (Object.hasOwn(files, file) && !/[*?\\]/.test(file)) dependencies.add(file);
  }
  return [...dependencies].sort();
}

async function programPath(program) {
  if (program.includes('/')) return resolve(program);
  for (const dir of process.env.PATH.split(delimiter)) {
    const file = resolve(dir, program);
    try { await access(file); return file; } catch { /* keep looking */ }
  }
  throw new Error('Cannot identify the suite executable');
}

function exclusions(input) {
  const skip = [];
  for (const [path, dir] of [[input.program, false], [input.report, false], [input.requirements, false], [input.requirementsBase, false], [input.shots, true], [input.evidence, true]]) {
    if (!path) continue;
    const p = relative(input.root, path);
    if (!p || isAbsolute(p) || p === '..' || p.startsWith('../')) continue;
    skip.push(p + (dir ? '/' : ''));
  }
  return skip;
}

async function signature(input, config) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(input.program)) hash.update(chunk);
  // Never put headers, intent or target URLs in a baseline.
  const keys = ['REGRESSION_KEY', 'HEADERS', 'SEED', 'SCREEN', 'READY',
    'VISION', 'VISION_MODEL', 'VISUAL_PLANS', 'VISUAL_PLAN_MODE', 'VISUAL_PLAN_ID'];
  if (!input.boundRequirement) keys.push('REQUIREMENT_ID', 'REQUIREMENT');
  const env = keys.map(key => process.env['BLOODTEST_' + key]);
  return digest([version, input.tests, input.target, config, hash.digest('hex'), env]);
}

async function readState(file) {
  try {
    const { state, checksum } = await load(file);
    if (state?.version === version && object(state.files) && Array.isArray(state.learned) &&
        digest(state) === checksum) return state;
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
  }
  return null;
}

async function context(folder) {
  const input = await load(join(folder, 'regression.json'));
  check(input.tests.length, 'Cannot select tests from an empty suite');
  if (input.regression === false) return { input, config: {} };
  input.root = resolve(input.root);
  input.program = await programPath(input.program);
  let config = {};
  try { config = await load(join(input.root, mapping)); }
  catch (err) {
    if (err instanceof SyntaxError) throw new Error('Invalid JSON in ' + mapping);
    if (err.code !== 'ENOENT') throw err;
  }
  const dir = join(await gitDirectory(input.root), 'bloodtest');
  const cache = join(dir, digest(input.program) + '.json');
  return { input, config, dir, cache, exclude: exclusions(input) };
}

async function plan(folder) {
  const { input, config, cache, exclude } = await context(folder);
  const { tests, root, grep, shard, since } = input;
  let changed = [], full = '', learned = [], prior = [], priorActive = {};
  const rows = bindRuntime(await inventory(input.requirements, tests), input);
  if (input.requirements) await write(join(folder, 'criteria.json'), rows);
  const active = input.regression ? await revisions(rows) : {};
  if (input.regression === false) full = 'coverage run';
  else if (since !== null) {
    changed = await changedSince(root, since, exclude);
    prior = await inventory(input.requirementsBase);
  } else {
    const [previous, files, key] = await Promise.all([readState(cache), snapshot(root, exclude), signature(input, config)]);
    if (!previous) full = 'no valid baseline';
    else {
      prior = previous.requirements;
      priorActive = previous.active;
      const names = new Set([...Object.keys(files), ...Object.keys(previous.files)]);
      changed = [...names].filter(name => previous.files[name] !== files[name]).sort();
      if (previous.key !== key || previous.learned.length !== tests.length) full = 'suite, target or configuration changed';
      else learned = previous.learned;
    }
    if (!grep && !shard && !input.cases?.length) await write(join(folder, 'pending.json'), { key, files, learned, requirements: rows, active, prior: previous?.id ?? null });
  }
  const impact = impacts(rows, prior, active, priorActive, input);
  const selection = select({ tests, config, learned, changed, full: full || impact.full, byTitle: impact.byTitle, grep, shard, cases: input.cases });
  selection.changedRequirements = impact.changes;
  const picked = new Set(selection.selected.map(t => t.index));
  await write(join(folder, 'workers.json'), tests.map(({ title, skipped }, index) => ({ title, skipped, picked: picked.has(index) })));
  if (input.regression === false) {
    process.stdout.write('{}');
    return;
  }
  console.error('Regression — %d of %d selected, %d changed paths, %d changed requirements', picked.size, tests.length, changed.length, impact.changes.length);
  for (const row of selection.selected.slice(0, 10)) console.error('  %s — %s', JSON.stringify(row.title), JSON.stringify(row.reason));
  process.stdout.write(JSON.stringify({ base: since ?? 'local', ...selection }));
}

async function save(folder) {
  const { input, config, dir, cache, exclude } = await context(folder);
  const pending = await load(join(folder, 'pending.json'));
  const cfg = settings(config, input.tests);
  const requirements = bindRuntime(await inventory(input.requirements, input.tests), input);
  const [files, key] = await Promise.all([snapshot(input.root, exclude), signature(input, config)]);
  const active = await revisions(requirements);
  const planMoved = Object.entries(pending.active).some(([id, before]) => before && active[id] !== before);
  if (key !== pending.key || digest(files) !== digest(pending.files) || planMoved ||
      digest(requirements) !== digest(pending.requirements)) {
    console.error('Regression baseline unchanged because inputs changed during execution.');
    return;
  }
  const workers = await load(join(folder, 'workers.json'));
  const learned = [];
  for (const [i, test] of workers.entries()) {
    const deps = new Set(pending.learned[i] ?? []);
    const passes = input.target[3] ? ['first', 'compared'] : input.target[2] ? ['first', 'second'] : ['first'];
    if (test.picked && !test.skipped) for (const pass of passes) {
      let resources;
      try { resources = await load(join(folder, pass, String(i), 'resources.json')); }
      catch (err) { if (err.code === 'ENOENT') continue; throw err; }
      for (const path of learn(resources, cfg, files)) deps.add(path);
    }
    learned.push([...deps].sort());
  }
  const current = await readState(cache);
  if ((current?.id ?? null) !== pending.prior) {
    console.error('Regression baseline unchanged because another run completed.');
    return;
  }
  if (current && key === current.key && digest(requirements) === digest(current.requirements) &&
      digest(active) === digest(current.active) && digest(files) === digest(current.files) && digest(learned) === digest(current.learned)) return;
  const state = { version, id: randomUUID(), key, files, learned, requirements, active };
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = cache + '.' + state.id;
  try {
    await write(temp, { state, checksum: digest(state) });
    await rename(temp, cache);
  } finally { await rm(temp, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [operation, folder] = process.argv.slice(2);
    if (operation === 'plan') await plan(folder);
    else if (operation === 'save') await save(folder);
    else if (operation === 'coverage') {
      const result = coverage(await load(join(folder, 'criteria.json')), await load(join(folder, 'results.json')));
      console.error('Requirements — %d of %d verified, %d partial, %d failed, %d inconclusive, %d untested',
        ...['verified', 'total', 'partial', 'failed', 'inconclusive', 'untested'].map(k => result.summary[k]));
      process.stdout.write(JSON.stringify(result));
    }
    else throw new Error('Unknown regression operation');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
