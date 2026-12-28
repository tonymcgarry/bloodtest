import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { changedSince, gitDirectory, snapshot } from '../tools/regression-git.mjs';

function git(root, ...args) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
}
function repo(t) {
  const root = mkdtempSync(join(tmpdir(), 'bloodtest-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q');
  return root;
}
function write(root, path, content = path) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}
function commit(root) {
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'test');
}

test('the same worktree has the same identity before staging, after staging and after committing', async t => {
  const root = repo(t);
  for (const name of ['z', 'dir/a', 'tool', 'gone']) write(root, name);
  write(root, '.gitignore', '');
  commit(root);
  const before = await snapshot(root);
  write(root, 'z', 'staged');
  git(root, 'add', 'z');
  write(root, 'z', 'unstaged');
  write(root, 'dir/new');
  rmSync(join(root, 'gone'));
  chmodSync(join(root, 'tool'), 0o755);
  const current = await snapshot(root);
  assert.deepEqual(Object.keys(current), ['.gitignore', 'dir/a', 'dir/new', 'tool', 'z']);
  assert.notEqual(current.z, before.z);
  assert.notEqual(current.tool, before.tool);
  assert.equal(current['dir/a'], before['dir/a']);
  assert.deepEqual(await changedSince(root, 'HEAD'), ['dir/new', 'gone', 'tool', 'z']);
  git(root, 'add', '-A');
  assert.deepEqual(await snapshot(root), current);
  git(root, 'commit', '-qm', 'changes');
  assert.deepEqual(await snapshot(root), current);
  assert.deepEqual(await changedSince(root, 'HEAD'), []);
  assert.deepEqual(await changedSince(root, 'HEAD~1'), ['dir/new', 'gone', 'tool', 'z']);
});

test('both rename ends and unusual filenames survive all Git boundaries', async t => {
  const root = repo(t);
  write(root, 'old name');
  commit(root);
  const paths = ['--option', 'dir/a\tb\nc', 'é 🧪', 'new name', '__proto__', 'back\\slash', '"quoted"'];
  renameSync(join(root, 'old name'), join(root, 'new name'));
  for (const name of paths) if (name !== 'new name') write(root, name);
  const before = await snapshot(root);
  assert.deepEqual(Object.keys(before), paths.slice().sort());
  assert.equal(Object.getPrototypeOf(before), Object.prototype);
  assert.equal(typeof before.__proto__, 'string');
  assert.deepEqual(await changedSince(root, 'HEAD'), [...paths, 'old name'].sort());
  commit(root);
  assert.deepEqual(await snapshot(root), before);
  assert.deepEqual(await changedSince(root, 'HEAD^'), [...paths, 'old name'].sort());
});

test('ignore only untracked ignored files, and apply literal file and directory exclusions to both APIs', async t => {
  const root = repo(t);
  write(root, 'old.log');
  write(root, 'reports/a');
  commit(root);
  write(root, '.gitignore', '*.log\n');
  write(root, 'old.log', 'tracked change');
  write(root, 'new.log');
  write(root, 'reports/a', 'new report');
  write(root, 'reports/b');
  write(root, 'reports-old/b');
  write(root, '[a]');
  write(root, 'a');
  const exclude = ['reports/', '[a]'];
  const expected = ['.gitignore', 'a', 'old.log', 'reports-old/b'];
  assert.deepEqual(Object.keys(await snapshot(root, exclude)), expected);
  assert.deepEqual(await changedSince(root, 'HEAD', exclude), expected);
  assert.ok((await snapshot(root))['reports/a']);
  assert.ok((await snapshot(root))['[a]']);
});

test('link identity uses link text and never descends through a replaced directory', async t => {
  const root = repo(t), outside = repo(t);
  write(root, 'dir/child');
  write(outside, 'child', 'external');
  symlinkSync('nowhere', join(root, 'link'));
  const before = await snapshot(root);
  commit(root);
  assert.deepEqual(await snapshot(root), before);
  rmSync(join(root, 'dir'), { recursive: true });
  symlinkSync(outside, join(root, 'dir'));
  rmSync(join(root, 'link'));
  symlinkSync(join(outside, 'child'), join(root, 'link'));
  const changed = await snapshot(root);
  assert.deepEqual(Object.keys(changed), ['dir', 'link']);
  assert.notEqual(changed.link, before.link);
  write(outside, 'child', 'hidden change');
  assert.deepEqual(await snapshot(root), changed);
  commit(root);
  assert.deepEqual(await snapshot(root), changed);
});

test('a clean gitlink and successive dirty edits inside it produce distinct fingerprints', async t => {
  const root = repo(t), nested = join(root, 'lib');
  mkdirSync(nested);
  git(nested, 'init', '-q');
  write(nested, 'input', 'first');
  commit(nested);
  commit(root);
  const before = await snapshot(root);
  write(nested, 'input', 'second');
  const dirty = await snapshot(root);
  write(nested, 'input', 'third');
  const after = await snapshot(root);
  assert.notEqual(before.lib, dirty.lib);
  assert.notEqual(dirty.lib, after.lib);
  assert.deepEqual(await changedSince(root, 'HEAD'), ['lib']);
  git(nested, 'add', 'input');
  assert.deepEqual(await snapshot(root), after);
});

test('Git text normalization does not change fingerprints on staging', async t => {
  const root = repo(t);
  write(root, '.gitattributes', '*.txt text eol=lf\n');
  write(root, 'mixed.txt', 'one\r\ntwo\r\n');
  const original = await snapshot(root);
  commit(root);
  assert.deepEqual(await snapshot(root), original);
});

test('linked worktrees have distinct Git directories and independent worktree snapshots', async t => {
  const root = repo(t);
  const parent = mkdtempSync(join(tmpdir(), 'bloodtest-linked-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const linked = join(parent, 'with spaces');
  write(root, 'a');
  commit(root);
  git(root, 'worktree', 'add', '--detach', linked, 'HEAD');
  assert.equal(await gitDirectory(linked), git(linked, 'rev-parse', '--absolute-git-dir'));
  assert.notEqual(await gitDirectory(linked), await gitDirectory(root));
  assert.deepEqual(await snapshot(linked), await snapshot(root));
  write(linked, 'a', 'changed');
  assert.deepEqual(await changedSince(linked, 'HEAD'), ['a']);
  assert.deepEqual(await changedSince(root, 'HEAD'), []);
});

test('reject a missing ref, option-like input, non-repository or subdirectory with a clean diagnostic', async t => {
  const root = repo(t);
  const other = mkdtempSync(join(tmpdir(), 'bloodtest-empty-'));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  write(root, 'src/file');
  commit(root);
  for (const ref of ['missing', '--help', '--output=test', '']) {
    await assert.rejects(changedSince(root, ref), { message: /^Invalid Git reference: / });
  }
  for (const dir of [join(root, 'src'), other]) {
    await assert.rejects(snapshot(dir), /top-level/);
    await assert.rejects(changedSince(dir, 'HEAD'), /top-level/);
  }
});
