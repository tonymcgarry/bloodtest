/** Offline end-to-end test. Run node test/regression.mjs from the repository root. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'bloodtest-regression-'));
const repo = join(tmp, 'fixture'), program = join(tmp, 'suite'), report = join(tmp, 'report.json');
const all = ['payee', 'orders', 'third'];
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key];
const git = (...args) => execFileSync('git', args, { cwd: repo, env });
function write(path, value) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value);
}

function check(label, expected, args = [], fail = false) {
  rmSync(report, { force: true });
  const run = spawnSync(program, ['--regression', '--regression-root', repo, '--workers', '2',
    '--report', report, ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000, env: { ...env, FIXTURE_FAIL_PAYEE: fail ? '1' : '0' },
  });
  if (run.error) throw run.error;
  assert.equal(run.status, expected === null ? 2 : fail ? 1 : 0, label + '\n' + run.stderr);
  if (expected !== null) {
    const result = JSON.parse(readFileSync(report, 'utf8'));
    const specs = result.suites.flatMap(s => s.specs);
    assert.deepEqual(specs.map(s => [s.title, s.tests[0].results.at(-1).status]),
      expected.map(t => [t, fail && t === 'payee' ? 'failed' : 'passed']), label);
    const { selected, omitted } = result.regression;
    for (const group of [selected, omitted]) {
      assert.ok(Array.isArray(group), label);
      for (const { index, title, reason } of group) {
        assert.equal(all[index], title, label);
        assert.ok(Number.isInteger(index) && typeof reason === 'string' && reason.trim(), label);
      }
    }
    if (!args.includes('--grep') && !args.includes('--shard')) {
      assert.deepEqual(selected.map(t => t.title).sort(), [...expected].sort(), label);
      assert.deepEqual(omitted.map(t => t.title).sort(), all.filter(t => !expected.includes(t)).sort(), label);
    }
  }
  console.log('ok', label);
}

try {
  execFileSync('blood', ['build', 'suites.regression.main', '--dev', '-o', program], { cwd: root, stdio: 'inherit' });
  write('src/payee/a.txt', 'payee');
  write('src/orders/b.txt', 'orders');
  write('src/third/c.txt', 'third');
  write('shared.txt', 'shared');
  write('bloodtest.regression.json', JSON.stringify({ tests: { third: ['src/third/'] } }));
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');

  check('first run', all);
  check('unchanged', []);
  write('src/payee/a.txt', 'edited');
  check('edited file', ['payee']);
  check('same dirty tree', []);
  check('explicit baseline', ['payee'], ['--since', 'HEAD']);
  check('invalid baseline', null, ['--since', 'no-such-revision']);
  write('src/orders/new file.txt', 'untracked');
  check('new file', ['orders']);
  write('src/third/c.txt', 'configured');
  check('external mapping', ['third']);
  write('shared.txt', 'both');
  check('shared dependency', ['payee', 'orders']);
  rmSync(join(repo, 'src/orders/b.txt'));
  check('deleted file', ['orders']);
  renameSync(join(repo, 'src/payee/a.txt'), join(repo, 'src/orders/a.txt'));
  check('both sides of a rename', ['payee', 'orders']);
  write('unknown.txt', 'unmapped');
  check('unmapped change', all);

  write('src/payee/retry.txt', 'retry');
  check('deliberate failure', ['payee'], [], true);
  check('failure kept the previous baseline', ['payee']);
  check('success advanced the baseline', []);
  write('shared.txt', 'again');
  check('grep', ['payee'], ['--grep', 'payee']);
  check('grep preserved the baseline', ['payee', 'orders']);
  write('src/orders/a.txt', 'again');
  write('src/third/c.txt', 'again');
  check('shard of selected tests', ['third'], ['--shard', '2/2']);
  check('shard preserved the baseline', ['orders', 'third']);
  check('unchanged after full selection', []);
  const cache = join(repo, '.git', 'bloodtest');
  writeFileSync(join(cache, readdirSync(cache)[0]), '{broken');
  check('damaged baseline selects the whole suite', all);
  write('bloodtest.regression.json', '{broken');
  check('invalid mapping fails the run', null);
  write('bloodtest.regression.json', JSON.stringify({ tests: { third: ['src/third/'] }, ignore: ['docs/'] }));
  check('updated dependency configuration', all);
  write('docs/page.md', 'text');
  check('ignored change does not run tests', []);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
