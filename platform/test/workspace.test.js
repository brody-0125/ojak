import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readText } from '../lib/text.js';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadCatalog } from '../lib/catalog.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const example = repo + 'examples/commerce/';
test('The example uses the same platform and discovers deployed and external services', () => {
  assert.equal(realpathSync(example + 'platform'), realpathSync(repo + 'platform'));
  const catalog = loadCatalog(example);
  assert.equal(catalog.project('order').name, 'order');
  assert.equal(catalog.project('catalog').external, true);
  assert.equal(catalog.project('app').external, true);
  assert.ok(catalog.byId.has('commerce.order.confirmed.v1'));
  for (const path of ['tools/run-local.sh', 'auth/realm.json', 'specs/proto', 'services/spring/gradlew']) assert.ok(existsSync(example + path), path);
});
test('Every locked generated file is shipped and matches the service lockfile', () => {
  const { projects } = loadCatalog(example);
  const local = projects.filter((project) => !project.external);
  assert.ok(local.length);
  for (const project of local) {
    assert.ok(project.lock, `${project.name} needs an ojak.lock.json`);
    for (const [relative, hash] of Object.entries(project.lock.files)) {
      const path = realpathSync(join(example, project.dir, relative));
      assert.ok(path.startsWith(realpathSync(example) + '/'), relative);
      assert.equal(createHash('sha256').update(readText(path)).digest('hex'), hash, path);
    }
  }
});

test('CLI minimum version matches the package and local development pin', () => {
  const minimum = readFileSync(repo + '.nvmrc', 'utf8').trim();
  assert.equal(JSON.parse(readFileSync(repo + 'platform/package.json')).engines.node, '>=' + minimum);
  for (const [version, status] of [['22.23.3', 2], [minimum, 0]]) {
    const src = 'Object.defineProperty(process,"versions",{value:{...process.versions,node:"' + version + '"}})';
    const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(src), repo + 'platform/ojak.js', '--version'], { cwd: example, encoding: 'utf8' });
    assert.equal(r.status, status, r.stderr);
  }
});

function checkout(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ojak checkout-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'examples/commerce');
  for (const d of ['platform', '.git', 'examples/commerce/tools', 'examples/commerce/specs']) {
    mkdirSync(join(base, d), { recursive: true });
  }
  const prepare = join(dir, 'tools/prepare-workspace.sh');
  copyFileSync(example + 'tools/prepare-workspace.sh', prepare);
  writeFileSync(join(base, 'platform/ojak.js'), '', { mode: 0o644 });
  writeFileSync(join(base, 'platform/policy.yaml'), '');
  const run = () => spawnSync('bash', [prepare], { cwd: base, encoding: 'utf8' });
  return { base, dir, run };
}

test('Recover missing or flattened archive links and executable permissions without replacing unrelated files', (t) => {
  const { base, dir, run } = checkout(t);
  const link = join(dir, 'platform');
  writeFileSync(link, 'local changes');
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(link, 'utf8'), 'local changes');
  writeFileSync(link, '../../platform');
  assert.equal(run().status, 0);
  assert.equal(realpathSync(link), join(base, 'platform'));
  assert.ok(statSync(join(base, 'platform/ojak.js')).mode & 0o100);
  assert.equal(run().status, 0);
  rmSync(link);
  assert.equal(run().status, 0);
  assert.equal(realpathSync(link), join(base, 'platform'));
});

test('A separately installed CLI locates the checkout and refuses incomplete examples', (t) => {
  const { base, dir, run } = checkout(t);
  const runCLI = (cwd) => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { ROOT } from "${new URL('../lib/catalog.js', import.meta.url)}"; process.stdout.write(ROOT);`],
  { cwd, env: { ...process.env, OJAK_ROOT: '' }, encoding: 'utf8' });
  const failed = runCLI(base);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /prepare-workspace\.sh/);
  assert.equal(run().status, 0);
  for (const cwd of [base, join(base, 'platform'), join(dir, 'specs')]) {
    const result = runCLI(cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, dir + '/');
  }
});
