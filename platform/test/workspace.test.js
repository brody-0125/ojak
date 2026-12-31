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
import { updateHint } from '../lib/workspace.js';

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

function multiApp(t) {
  const root = mkdtempSync(join(tmpdir(), 'ojak-multi-app-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, value) => writeFileSync(join(root, file), value);
  for (const dir of ['specs', 'apps/shop', 'backend/billing/api', 'backend/billing/domain', 'shared/client', 'build-logic']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  put('apps/shop/ojak.yaml', 'service: checkout\nlanguage: typescript\noutput: src/api\n');
  put('backend/billing/api/ojak.yaml', 'service: billing\nlanguage: kotlin\noutput: src/main/kotlin\n');
  const yaml = [
    'apps:',
    '  checkout:',
    '    manifest: apps/shop/ojak.yaml',
    '  billing:',
    '    manifest: backend/billing/api/ojak.yaml',
    '    modules: [backend/billing/domain]',
    '    deploymentUnit: billing-api',
    'libraries:',
    '  shared-client: shared/client',
    'buildOnly:',
    '  conventions: build-logic',
    '',
  ].join('\n');
  return { root, yaml, put, configure: (text) => put('ojak.workspace.yaml', text), catalog: () => loadCatalog(root) };
}

test('An explicit workspace separates application identity, modules, libraries and build logic', (t) => {
  const w = multiApp(t);
  const original = w.catalog();
  assert.equal(original.workspace, undefined);
  const serviceIds = original.projects.map((p) => p.name).sort();
  w.configure(w.yaml);
  const catalog = w.catalog();
  assert.deepEqual(catalog.workspace, {
    apps: [
      { id: 'billing', manifest: 'backend/billing/api/ojak.yaml', directory: 'backend/billing/api', modules: ['backend/billing/domain'], deploymentUnit: 'billing-api' },
      { id: 'checkout', manifest: 'apps/shop/ojak.yaml', directory: 'apps/shop', modules: [], deploymentUnit: 'checkout' },
    ],
    libraries: [{ id: 'shared-client', directory: 'shared/client' }],
    buildOnly: [{ id: 'conventions', directory: 'build-logic' }],
  });
  assert.deepEqual(catalog.projects.map((p) => p.name).sort(), serviceIds);
  assert.deepEqual(catalog.projects.map((p) => p.file), original.projects.map((p) => p.file));
  assert.deepEqual([...catalog.owned], [...original.owned]);
  assert.deepEqual([...catalog.byId], [...original.byId]);
  assert.equal(catalog.local('shared-client'), undefined);
  assert.equal(catalog.local('conventions'), undefined);
  assert.equal(loadCatalog(w.root, [], [], true).workspace, undefined);
});

test('Invalid explicit workspace mappings fail before a catalog is returned', (t) => {
  const w = multiApp(t);
  const cases = [
    [w.yaml.replace('manifest: apps/shop/ojak.yaml', 'manifest: apps/renamed/ojak.yaml'), /checkout.*existing file/],
    [w.yaml.replace('manifest: apps/shop/ojak.yaml', 'manifest: backend/billing/api/ojak.yaml'), /checkout.*billing/],
    [w.yaml.replace('modules: [backend/billing/domain]', 'modules: [shared/client]'), /shared\/client.*billing.*shared-client/],
    [w.yaml.replace('shared-client: shared/client', 'checkout: shared/client'), /checkout.*already declared/],
    [w.yaml.replace('shared-client: shared/client', 'shared-client: ../outside'), /shared-client.*repository-relative/],
    [w.yaml.replace('modules: [backend/billing/domain]', 'modules: [backend/billing/domain, backend/billing/domain]'), /backend\/billing\/domain.*already mapped/],
    [w.yaml.replace('  checkout:\n    manifest: apps/shop/ojak.yaml\n', ''), /checkout.*not listed/],
    [w.yaml.replace('deploymentUnit: billing-api', 'type: ignored'), /billing.*unknown.*type/],
    [w.yaml.replace('modules: [backend/billing/domain]', 'modules: null'), /billing.*must be a list/],
    [w.yaml.replace('deploymentUnit: billing-api', 'deploymentUnit: null'), /billing.*must be a name/],
    [w.yaml.replace('shared-client: shared/client', 'shared-client: shared/missing'), /shared-client.*existing directory/],

    [w.yaml.replace('  conventions: build-logic', '  conventions: build-logic\n  conventions: build-logic'), /keys must be unique|duplicate/i],
  ];
  for (const [fixture, expected] of cases) {
    w.configure(fixture);
    assert.throws(w.catalog, expected);
  }
});

test('Workspace identities do not change when app directories move together with their manifests', (t) => {
  const w = multiApp(t);
  w.configure(w.yaml);
  const original = w.catalog().workspace.apps.find((a) => a.id === 'checkout');
  mkdirSync(join(w.root, 'apps/new-shop'), { recursive: true });
  w.put('apps/new-shop/ojak.yaml', readFileSync(join(w.root, 'apps/shop/ojak.yaml'), 'utf8'));
  rmSync(join(w.root, 'apps/shop'), { recursive: true });
  w.configure(w.yaml.replace('apps/shop/ojak.yaml', 'apps/new-shop/ojak.yaml'));
  const moved = w.catalog().workspace.apps.find((a) => a.id === 'checkout');
  assert.equal(moved.id, original.id);
  assert.equal(moved.deploymentUnit, original.deploymentUnit);
  assert.equal(moved.directory, 'apps/new-shop');
});

test('An invalid workspace is reported by the CLI before local generation', (t) => {
  const w = multiApp(t);
  mkdirSync(join(w.root, 'platform'));
  copyFileSync(repo + 'platform/policy.yaml', join(w.root, 'platform/policy.yaml'));
  w.configure(w.yaml.replace('manifest: apps/shop/ojak.yaml', 'manifest: missing/ojak.yaml'));
  const result = spawnSync(process.execPath, [repo + 'platform/ojak.js', 'update', 'checkout', '--local'], {
    cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /ojak\.workspace\.yaml: apps\.checkout\.manifest must point to an existing file/);
  assert.ok(!existsSync(join(w.root, 'apps/shop/ojak.lock.json')));
  assert.ok(!existsSync(join(w.root, 'apps/shop/src')));
});

function workspaceCommands(t) {
  const w = multiApp(t);
  mkdirSync(join(w.root, 'platform'));
  copyFileSync(repo + 'platform/policy.yaml', join(w.root, 'platform/policy.yaml'));
  // No contracts or generator invocations are needed to test project selection.
  w.put('backend/billing/api/ojak.yaml', 'service: billing\nlanguage: typescript\noutput: src/api\nconfiguration: none\n');
  w.put('apps/shop/ojak.yaml', 'service: checkout\nlanguage: typescript\noutput: src/api\nconfiguration: none\n');
  w.configure(w.yaml);
  const run = (dir, ...args) => spawnSync(process.execPath, [repo + 'platform/ojak.js', ...args], {
    cwd: join(w.root, dir), encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root },
  });
  return { ...w, run: (dir, ...args) => run(dir, 'update', ...args, '--local'), update: (dir, ...args) => run(dir, 'update', ...args), check: (dir, ...args) => run(dir, 'check', ...args) };
}

for (const [dir, workspace] of [['backend/billing/api', true], ['backend/billing/domain', true], ['backend/billing/api', false]]) {
  test('An inferred service named all stays local in ' + dir + (workspace ? '' : ' without a workspace'), (t) => {
    const w = workspaceCommands(t);
    w.put('backend/billing/api/ojak.yaml', 'service: all\nlanguage: typescript\noutput: src/api\nconfiguration: none\n');
    if (workspace) w.configure(w.yaml.replace('  billing:', '  all:'));
    else rmSync(join(w.root, 'ojak.workspace.yaml'));

    const sibling = 'apps/shop/ojak.lock.json';
    const first = w.run(dir);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /all:/);
    assert.ok(!existsSync(join(w.root, sibling)));

    const stale = JSON.stringify({ contracts: {}, files: { 'src/api/missing.ts': 'missing' } });
    w.put(sibling, stale);
    const check = w.check(dir);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(w.run(dir).status, 0);
    assert.equal(readFileSync(join(w.root, sibling), 'utf8'), stale);

    const wide = w.check(dir, 'all');
    assert.equal(wide.status, 1, wide.stdout + wide.stderr);
    assert.match(wide.stdout, /checkout: A generated file is missing/);
    const update = w.run(dir, 'all');
    assert.equal(update.status, 0, update.stderr);
    assert.match(update.stdout, /checkout:/);
    assert.notEqual(readFileSync(join(w.root, sibling), 'utf8'), stale);
  });
}

for (const dir of ['apps/shop', '.', 'shared/client']) {
  test('check recovery targets the requested service from ' + dir, (t) => {
    const w = workspaceCommands(t);
    const stale = JSON.stringify({ contracts: {}, files: { 'src/api/missing.ts': 'missing' } });
    w.put('backend/billing/api/ojak.lock.json', stale);
    const sibling = 'apps/shop/ojak.lock.json';
    if (dir !== '.') w.put(sibling, stale);
    const result = w.check(dir, 'billing');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /Run ojak update billing and commit/);
    assert.doesNotMatch(result.stdout, /Run ojak update (and|all|checkout) /);
    const repair = w.update(dir, 'billing');
    assert.equal(repair.status, 0, repair.stderr);
    assert.equal(w.check(dir, 'billing').status, 0);
    if (dir === '.') assert.ok(!existsSync(join(w.root, sibling)));
    else assert.equal(readFileSync(join(w.root, sibling), 'utf8'), stale);
  });
}

test('update hints keep source flags on the same app', () => {
  for (const flags of ['--local', '--proposal expiring']) {
    assert.equal(updateHint('billing', flags), 'ojak update billing ' + flags);
    assert.equal(updateHint('all', flags), 'ojak update ' + flags + ' from a directory that selects only the service named "all"');
  }
});

test('workspace-wide checks suggest updates only for the failing apps', (t) => {
  const w = workspaceCommands(t);
  w.put('backend/billing/api/ojak.lock.json', JSON.stringify({ contracts: {}, files: { 'src/api/missing.ts': 'missing' } }));
  const result = w.check('apps/shop', 'all');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Run ojak update billing and commit/);
  assert.doesNotMatch(result.stdout, /Run ojak update (and|all|checkout) /);
});

test('check recovery never turns the inferred service named all into a selector', (t) => {
  const w = workspaceCommands(t);
  w.put('backend/billing/api/ojak.yaml', 'service: all\nlanguage: typescript\noutput: src/api\nconfiguration: none\n');
  w.configure(w.yaml.replace('  billing:', '  all:'));
  w.put('backend/billing/api/ojak.lock.json', JSON.stringify({ contracts: {}, files: { 'src/api/missing.ts': 'missing' } }));
  const dir = 'backend/billing/domain';
  const result = w.check(dir);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /ojak update .*directory.*only.*"all"/);
  assert.doesNotMatch(result.stdout, /ojak update all/);
  assert.equal(w.update(dir).status, 0);
  assert.equal(w.check(dir).status, 0);
  assert.ok(!existsSync(join(w.root, 'apps/shop/ojak.lock.json')));
});

test('Update from a declared sibling module targets only its own application', (t) => {
  const w = workspaceCommands(t);
  const result = w.run('backend/billing/domain');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /billing:/);
  assert.doesNotMatch(result.stdout, /checkout:/);
  assert.ok(existsSync(join(w.root, 'backend/billing/api/ojak.lock.json')));
  assert.ok(!existsSync(join(w.root, 'apps/shop/ojak.lock.json')));
});

test('Implicit update from shared and unassigned directories requires an explicit app', (t) => {
  const w = workspaceCommands(t);
  for (const dir of ['shared/client', 'build-logic', 'backend']) {
    const result = w.run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /billing.*checkout/);
  }
  assert.ok(!existsSync(join(w.root, 'apps/shop/ojak.lock.json')));
  assert.ok(!existsSync(join(w.root, 'backend/billing/api/ojak.lock.json')));
  const selected = w.run('shared/client', 'checkout');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /checkout:/);
  assert.doesNotMatch(selected.stdout, /billing:/);
  assert.ok(existsSync(join(w.root, 'apps/shop/ojak.lock.json')));
  assert.ok(!existsSync(join(w.root, 'backend/billing/api/ojak.lock.json')));
});

test('Overlapping app directory declarations require explicit selection instead of guessing', (t) => {
  const w = workspaceCommands(t);
  w.configure(w.yaml.replace('manifest: apps/shop/ojak.yaml', 'manifest: apps/shop/ojak.yaml\n    modules: [backend/billing]'));
  const result = w.run('backend/billing/domain');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /billing.*checkout/);
});

test('Root update remains workspace-wide and explicit app paths stay stable', (t) => {
  const w = workspaceCommands(t);
  const root = w.run('.');
  assert.equal(root.status, 0, root.stderr);
  assert.match(root.stdout, /billing:/);
  assert.match(root.stdout, /checkout:/);
  const nested = w.run('apps/shop');
  assert.equal(nested.status, 0, nested.stderr);
  assert.match(nested.stdout, /checkout:/);
  assert.doesNotMatch(nested.stdout, /billing:/);
});

test('Check from a module is app-scoped while root and shared checks remain conservative', (t) => {
  const w = workspaceCommands(t);
  w.put('apps/shop/ojak.lock.json', JSON.stringify({ contracts: {}, files: { 'src/api/missing.ts': 'missing' } }));
  const { check } = w;
  const selected = check('backend/billing/domain');
  assert.equal(selected.status, 0, selected.stdout + selected.stderr);
  assert.doesNotMatch(selected.stdout, /checkout: A generated file is missing/);
  for (const dir of ['.', 'shared/client', 'backend']) {
    const result = check(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /checkout: A generated file is missing/);
  }
});

function jvmApplications(t, language = 'java') {
  const root = mkdtempSync(join(tmpdir(), 'ojak-jvm-apps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ext = language === 'java' ? 'java' : 'kt', put = (file, content) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  put('build.gradle', language === 'kotlin' ? 'plugins { id "org.jetbrains.kotlin.jvm" }\n' : '');
  put('settings.gradle', "rootProject.name='two-apps'\ninclude ':checkout', ':billing', ':billing-out'\nproject(':checkout').projectDir=file('modules/checkout')\nproject(':billing').projectDir=file('modules/billing')\nproject(':billing-out').projectDir=file('modules/billing/out')\n");
  for (const [name, pkg] of [['checkout', 'com.checkout.bootstrap'], ['billing', 'org.billing.bootstrap']]) {
    put(`modules/${name}/build.gradle`, '');
    const type = name === 'checkout' ? 'CheckoutApplication' : 'BillingApplication';
    put(`modules/${name}/src/main/${language}/${type}.${ext}`, language === 'java' ? `package ${pkg}; public class ${type} {}\n` : `package ${pkg}\nclass ${type}\n`);
  }
  put('modules/billing/out/build.gradle', '');
  return { root, put, run: (...args) => spawnSync(process.execPath, [repo + 'platform/ojak.js', 'init', '--service', 'billing', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: root },
  }), manifest: () => readFileSync(join(root, 'ojak.yaml'), 'utf8') };
}

test('JVM init refuses an ambiguous application root before creating any files', (t) => {
  const w = jvmApplications(t);
  const result = w.run();
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr + result.stdout, /modules\/billing.*modules\/checkout/);
  assert.ok(!existsSync(join(w.root, 'ojak.yaml')));
  assert.ok(!existsSync(join(w.root, 'AGENTS.md')));
});

for (const language of ['java', 'kotlin']) {
  test(`JVM init requires a package for blank sibling modules in a multi-app ${language} build`, (t) => {
    const w = jvmApplications(t, language);
    const failed = w.run('--output', 'modules/billing/out');
    assert.notEqual(failed.status, 0, failed.stdout + failed.stderr);
    assert.match(failed.stderr + failed.stdout, /--package/);
    assert.ok(!existsSync(join(w.root, 'ojak.yaml')));
    const explicit = w.run('--output', 'modules/billing/out', '--package', 'org.billing.out');
    assert.equal(explicit.status, 0, explicit.stdout + explicit.stderr);
    assert.match(w.manifest(), /package: org\.billing\.out\.client/);
    assert.match(w.manifest(), new RegExp(`output: modules/billing/out/src/main/${language}`));
    assert.ok(!existsSync(join(w.root, 'modules/checkout/ojak.yaml')));
    const saved = w.manifest();
    const repeated = w.run();
    assert.equal(repeated.status, 0, repeated.stdout + repeated.stderr);
    assert.equal(w.manifest(), saved);
  });
}

test('JVM init resolves a selected application source module without borrowing another namespace', (t) => {
  const w = jvmApplications(t);
  const result = w.run('--output', 'modules/billing');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(w.manifest(), /package: org\.billing\.bootstrap\.client/);
  assert.match(w.manifest(), /output: modules\/billing\/src\/main\/java/);
});
