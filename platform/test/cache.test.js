// 디스크 사본이 판정을 오래된 값으로 만들지 않는지 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { dropGroups, linkJars, registry, SOURCE, workspace } from './support.js';
import { recordDeployment } from '../lib/deployment/deployments.js';

const ENV = 'prod', ID = 'inventory-openapi';
let w;
before(async () => {
  w = workspace();
  const catalog = w.catalog();
  await registry.publish(catalog.contracts);
  await Promise.all(catalog.projects.map((p) => recordDeployment({ ...catalog, project: (n) => ({ ...catalog.project(n), lock: null }) }, ENV, p.name, 'v1')));
});
after(async () => { await dropGroups(); w.remove(); });

const cacheDir = () => mkdtempSync(`${tmpdir()}/ojak-cache-`);
const run = (cache, args, env = {}) => spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { encoding: 'utf8', env: { ...process.env, XDG_CACHE_HOME: cache, ...env } });
const usersOf = (cache, env) => run(cache, ['users', ID, '--env', ENV], env);
const copies = (cache) => globSync(`${cache}/ojak/bodies/*.json`);

test('다른 사용자가 남긴 배포 기록이 바로 보인다', async () => {
  const cache = cacheDir(), first = usersOf(cache);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(copies(cache).length, '배포 기록의 사본이 있어야 한다');
  await recordDeployment({ ...w.catalog(), project: (n) => ({ ...w.catalog().project(n), lock: null }) }, ENV, 'order', 'from-another-computer', { rolling: true });
  const again = usersOf(cache), fresh = usersOf(cacheDir());
  assert.equal(again.stdout, fresh.stdout);
  assert.notEqual(again.stdout, first.stdout);
});
test('사본은 본인만 읽을 수 있다', () => {
  const cache = cacheDir();
  usersOf(cache);
  assert.equal(statSync(`${cache}/ojak/bodies`).mode & 0o777, 0o700);
  assert.equal(statSync(copies(cache)[0]).mode & 0o777, 0o600);
});
test('깨진 사본은 다시 읽는다', () => {
  const cache = cacheDir(), first = usersOf(cache);
  for (const file of copies(cache)) writeFileSync(file, readFileSync(file, 'utf8').replace(/"body"/, '"bodx"'));
  const again = usersOf(cache);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, first.stdout);
  assert.ok(copies(cache).every((f) => readFileSync(f, 'utf8').includes('"body"')));
});
test('사본이 있어도 권한이 없는 계정과 연결할 수 없는 레지스트리에서는 판정하지 않는다', () => {
  const cache = cacheDir();
  assert.equal(usersOf(cache).status, 0);
  for (const env of [{ OJAK_CLIENT_SECRET: 'wrong' }, { REGISTRY_URL: 'http://127.0.0.1:1' }]) {
    const denied = usersOf(cache, env);
    assert.notEqual(denied.status, 0, JSON.stringify(env));
    assert.equal(denied.stdout, '');
  }
});
test('레지스트리를 새로 만들어 버전 번호가 겹쳐도 이전 본문을 쓰지 않는다', async () => {
  const cache = cacheDir(), impactOf = (dir) => run(dir, ['impact', '--env', ENV]);
  const before = impactOf(cache);
  assert.equal(before.stderr, '');
  await dropGroups();
  // 만든 시각은 초 단위일 수 있다.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const next = workspace();
  next.edit('specs/openapi/inventory.yaml', 'quantity', 'amount');
  const catalog = next.catalog();
  await registry.publish(catalog.contracts);
  await Promise.all(catalog.projects.map((p) => recordDeployment({ ...catalog, project: (n) => ({ ...catalog.project(n), lock: null }) }, ENV, p.name, 'v1')));
  next.remove();
  const again = impactOf(cache);
  assert.equal(again.stdout, impactOf(cacheDir()).stdout);
  assert.notEqual(again.stdout, before.stdout);
});
test('30일 동안 쓰지 않은 사본은 지운다', () => {
  const cache = cacheDir();
  usersOf(cache);
  const [old] = copies(cache), past = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  utimesSync(old, past, past);
  const script = `const { sweep } = await import(${JSON.stringify(`${SOURCE}platform/lib/cachestore.js`)}); sweep(Date.now() + 2 * 24 * 60 * 60 * 1000);`;
  const done = spawnSync('node', ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, XDG_CACHE_HOME: cache } });
  assert.equal(done.status, 0, done.stderr);
  assert.ok(!copies(cache).includes(old));
});
test('생성기에 줄 내용이 같으면 전에 만든 결과를 다시 쓰고, 달라지거나 사본이 깨지면 다시 만든다', () => {
  const cache = cacheDir(), root = w.root, lock = `${root}/services/spring/order/ojak.lock.json`, tools = mkdtempSync(`${tmpdir()}/ojak-tools-`);
  linkJars(cache);
  symlinkSync(process.execPath, `${tools}/node`); // java가 없는 PATH
  const update = (env) => run(cache, ['update', 'order'], { OJAK_ROOT: root, ...env });
  const first = update(); assert.equal(first.status, 0, first.stderr);
  const made = readFileSync(lock, 'utf8'), again = update({ PATH: tools });
  assert.equal(again.status, 0, again.stderr); assert.equal(readFileSync(lock, 'utf8'), made);
  const [one] = globSync(`${cache}/ojak/generated/*.json`);
  writeFileSync(one, `${readFileSync(one, 'utf8')} `);
  assert.notEqual(update({ PATH: tools }).status, 0);
  assert.equal(update().status, 0); assert.equal(readFileSync(lock, 'utf8'), made);
});
