/** Git worktree identities for change-based regression selection. Never write to the index or object store. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function git(root, ...args) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  // Running from a hook must not accidentally inspect the caller's repository or temporary index.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key];
  const { stdout } = await run('git', ['-c', 'core.filemode=true', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, env, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024,
  });
  // A lossy conversion could conflate two distinct filenames.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout);
}

async function repository(root) {
  try {
    const info = await git(root, 'rev-parse', '--is-inside-work-tree', '--show-prefix', '--show-object-format');
    const match = /^true\n\n(sha1|sha256)\n$/.exec(info);
    if (match) return match[1];
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Git executable or repository directory not found');
  }
  throw new Error('Expected the top-level directory of a Git worktree');
}

function excludedBy(exclude) {
  const files = new Set(), dirs = [];
  for (const path of exclude) {
    if (typeof path !== 'string' || !path || path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error('Exclusions must be repository-relative paths');
    }
    if (path.endsWith('/')) dirs.push(path);
    else files.add(path);
  }
  return path => files.has(path) || dirs.some(dir => path.startsWith(dir) || path + '/' === dir);
}

const records = text => text.split('\0').filter(Boolean);

/** A linked worktree has its own Git directory even when its object store is shared. */
export async function gitDirectory(root) {
  root = resolve(root);
  await repository(root);
  return (await git(root, 'rev-parse', '--absolute-git-dir')).replace(/\n$/, '');
}

/** Both ends of a move count. Resolve the ref first so it cannot be interpreted as an option or a path. */
export async function changedSince(root, ref, exclude = []) {
  root = resolve(root);
  await repository(root);
  const excluded = excludedBy(exclude);
  let tree;
  try {
    if (typeof ref !== 'string' || !ref.trim()) throw new Error();
    tree = (await git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{tree}')).trim();
  } catch {
    throw new Error('Invalid Git reference: ' + JSON.stringify(ref));
  }
  const [tracked, untracked] = await Promise.all([
    git(root, 'diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', tree, '--'),
    git(root, 'ls-files', '-z', '--others', '--exclude-standard'),
  ]);
  const paths = new Set([...records(tracked), ...records(untracked)].map(path => path.replace(/\/$/, '')));
  return [...paths].filter(path => !excluded(path)).sort();
}

async function stat(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

// A removed tracked directory can now be a symlink. Never traverse it to inspect its old children.
async function worktreeStat(root, path, parents) {
  for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
    const parent = path.slice(0, i);
    if (!parents.has(parent)) parents.set(parent, (await stat(join(root, parent)))?.isDirectory() === true);
    if (!parents.get(parent)) return null;
  }
  return stat(join(root, path));
}

// Let Git apply the same attribute and end-of-line rules as staging. Batch by argv size.
async function hashFiles(root, files, entries) {
  for (let i = 0; i < files.length;) {
    const batch = [];
    for (let bytes = 0; i < files.length && bytes < 64 * 1024; i++) {
      batch.push(files[i]);
      bytes += Buffer.byteLength(files[i].path) + 1;
    }
    const hashes = (await git(root, 'hash-object', '--', ...batch.map(file => file.path))).trim().split('\n');
    if (hashes.length !== batch.length) throw new Error('Git returned an incomplete list of file hashes');
    batch.forEach(({ path, mode }, i) => entries.set(path, mode + ':' + hashes[i]));
  }
}

/** Fingerprint current contents, independent of whether the changes have been staged or committed. */
export async function snapshot(root, exclude = []) {
  root = resolve(root);
  const algorithm = await repository(root);
  const excluded = excludedBy(exclude);
  const [index, changes] = await Promise.all([
    git(root, 'ls-files', '--stage', '-v', '-z'),
    git(root, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=none'),
  ]);
  const entries = new Map(), inspect = new Set();
  for (const record of records(index)) {
    const tab = record.indexOf('\t');
    const [tag, mode, oid, stage] = record.slice(0, tab).split(' ');
    const path = record.slice(tab + 1);
    if (excluded(path)) continue;
    entries.set(path, mode + ':' + oid);
    // Git may omit assume-unchanged and skip-worktree files from status.
    if (tag !== 'H' || stage !== '0' || mode === '160000') inspect.add(path);
  }
  for (const record of records(changes)) {
    const path = record.slice(3).replace(/\/$/, '');
    if (record[1] !== ' ' && !excluded(path)) inspect.add(path);
  }

  const files = [], parents = new Map();
  for (const path of inspect) {
    const previous = entries.get(path);
    entries.delete(path);
    const info = await worktreeStat(root, path, parents);
    if (!info) continue;
    if (info.isFile()) {
      files.push({ path, mode: info.mode & 0o100 ? '100755' : '100644' });
    } else if (info.isSymbolicLink()) {
      const link = await readlink(join(root, path), { encoding: 'buffer' });
      const oid = createHash(algorithm).update('blob ' + link.length + '\0').update(link).digest('hex');
      entries.set(path, '120000:' + oid);
    } else if (info.isDirectory()) {
      const nested = join(root, path);
      const dotGit = await stat(join(nested, '.git'));
      if (dotGit?.isDirectory() || dotGit?.isFile()) {
        // A second edit to an already dirty submodule must change the parent snapshot too.
        const head = (await git(nested, 'rev-parse', '--verify', 'HEAD')).trim();
        const contents = await snapshot(nested);
        entries.set(path, '160000:' + head + ':' + createHash('sha256').update(JSON.stringify(contents)).digest('hex'));
      } else if (previous?.startsWith('160000:')) {
        entries.set(path, previous + ':uninitialized');
      }
    } else {
      throw new Error('Unsupported file type in Git worktree: ' + JSON.stringify(path));
    }
  }
  await hashFiles(root, files, entries);
  return Object.fromEntries([...entries.keys()].sort().map(path => [path, entries.get(path)]));
}
