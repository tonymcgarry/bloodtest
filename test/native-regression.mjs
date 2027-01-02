// Adapter for existing fixture tests: every operation executes the native implementation.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'bloodtest-native-regression-'));
const binary = join(scratch, 'probe');
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
const pin = /toolchain:\s*"([^"]+)"/.exec(readFileSync(join(root, 'workspace.blood'), 'utf8'))[1];
execFileSync(process.env.BLOOD_BIN || join(homedir(), '.blood/toolchains', 'v' + pin, 'blood'),
  ['build', 'suites.regression_probe.main', '-o', binary], {cwd: root, stdio: 'pipe'});
function call(op, input) {
  const path = join(scratch, 'request.json');
  writeFileSync(path, JSON.stringify(input));
  const r = spawnSync(binary, [op, path], { encoding: 'utf8', timeout: 30000 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr || r.stdout || 'Native probe failed');
  return JSON.parse(r.stdout);
}
export async function gitDirectory(root) { return call('gitDirectory', {root}); }
export async function snapshot(root, exclude = []) { return call('snapshot', {root, exclude}); }
export async function changedSince(root, ref, exclude = []) { return call('changedSince', {root, ref, exclude}); }
export function select({tests, config = {}, learned = [], changed, full = '', byTitle = new Map(), grep = '', shard = '', cases = []}) {
  return call('select', {tests, config, learned, changed, full, byTitle: Object.fromEntries(byTitle), grep, shard, cases});
}
export function learn(resources, config, files) { return call('learn', {resources, config, files}); }
export function coverage(rows, report) { return call('coverage', {rows, report}); }
export async function inventory(path, tests) { return call('inventory', {path, tests}); }
export function impacts(rows, previous, active, priorActive, {since, tests, env = process.env}) {
  const r = call('impacts', {rows, previous, active, priorActive, since, tests, env});
  return {...r, byTitle: new Map(Object.entries(r.byTitle))};
}
