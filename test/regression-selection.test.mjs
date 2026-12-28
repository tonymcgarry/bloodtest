import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learn, select } from '../tools/regression.mjs';

const tests = [
  { title: 'save card', paths: ['cards/', 'app/session.js'] },
  { title: 'renew card', paths: ['cards/renew.js', 'app/session.js'] },
  { title: 'settings', paths: ['preferences/'] },
  { title: 'unknown', paths: [] },
];
const indexes = result => result.selected.map(s => s.index);

test('nested dependencies, overlapping changes and an unclassified test', () => {
  const r = select({ tests, changed: ['cards/renew.js', 'cards/add.js'] });
  assert.deepEqual(indexes(r), [0, 1, 3]);
  assert.equal(r.omitted[0].title, 'settings');
  assert.match(r.selected[2].reason, /unknown/);
  assert.deepEqual(indexes(select({ tests, changed: ['cards/add.js'] })), [0, 3]);
  assert.deepEqual(indexes(select({ tests, changed: [] })), []);
});

test('exact title mapping includes every declaration with that title', () => {
  const duplicates = [...tests, { title: 'settings', paths: [] }];
  const result = select({ tests: duplicates, config: { tests: { settings: ['password.js'], unknown: ['misc/'] } },
    changed: ['password.js'] });
  assert.deepEqual(indexes(result), [2, 4]);
});

test('an unknown or shared dependency widens the entire selection', () => {
  for (const file of ['cards-other/renew.js', 'new-module.js', 'app/session.js']) {
    const result = select({ tests, changed: ['cards/add.js', file], config: { shared: ['app/session.js'] } });
    assert.equal(result.mode, 'full');
    assert.deepEqual(indexes(result), [0, 1, 2, 3]);
    assert.ok(result.selected.every(row => row.reason.includes(file)));
  }
});

test('explicitly ignored files are still selected if a test depends on them', () => {
  const config = { ignore: ['docs/', 'preferences/'], always: ['renew card'] };
  const result = select({ tests, config, changed: ['docs/index.md'] });
  assert.deepEqual(result.ignored, ['docs/index.md']);
  assert.deepEqual(indexes(result), [1]);
  assert.deepEqual(indexes(select({ tests, config, changed: ['preferences/options.js'] })), [1, 2, 3]);
  assert.deepEqual(indexes(select({ tests, config, changed: [] })), [1]);
});

test('grep and sharding keep the original indexes and omit each test exactly once', () => {
  const sharded = part => select({ tests, changed: ['app/session.js'], grep: 'card', shard: part + '/2' });
  assert.deepEqual(indexes(sharded(1)), [0]);
  assert.deepEqual(indexes(sharded(2)), [1]);
  assert.deepEqual(sharded(2).omitted.map(r => r.index), [0, 2, 3]);
});

test('configuration typos fail instead of silently reducing coverage', () => {
  for (const config of [{ shares: [] }, { tests: { missing: ['a'] } }, { always: ['stale'] },
    { shared: ['../a'] }, { ignore: ['src/*'] }, { routes: { '/?token': [] } }])
    assert.throws(() => select({ tests, config, changed: [] }));
});

test('static resources and route dependencies augment each other without retaining request paths', () => {
  const deps = learn(['/', '/a%20b.css', '/stock/343', '/stock/627', '/not-in-repo'],
    { routes: { '/stock/': ['lib/inventory/'] }, staticRoot: 'web/' },
    { 'web/index.html': '1', 'web/a b.css': '2' });
  assert.deepEqual(deps, ['lib/inventory/', 'web/a b.css', 'web/index.html']);
  assert.deepEqual(indexes(select({ tests, learned: [[], [], [], deps], changed: ['lib/inventory/a'] })), [3]);
});
