// 여러 에이전트와 명령이 같은 저장소를 동시에 바꾸거나, 도중에 끊길 때
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { dropGroups, ojak, SOURCE, workspace } from './support.js';
import { checkGenerated } from '../lib/generation/codegen.js';
import { withLock } from '../lib/lock.js';

let w, temporary;
before(() => { const { status, stderr } = ojak('publish'); assert.equal(status, 0, stderr); w = workspace(); temporary = mkdtempSync(`${tmpdir()}/ojak-test-`); });
after(async () => { w.remove(); rmSync(temporary, { recursive: true, force: true }); await dropGroups(); });

const FILE = 'services/display/ojak.yaml';
const start = (...args) => {
  const child = spawn('node', [`${SOURCE}platform/ojak.js`, ...args], { env: { ...process.env, OJAK_ROOT: w.root, TMPDIR: temporary } });
  let text = ''; child.stdout.on('data', (d) => { text += d; }); child.stderr.on('data', (d) => { text += d; });
  return { child, done: new Promise((end) => { child.on('close', (code) => end({ code, text })); }), text: () => text };
};
const manifest = () => readFileSync(`${w.root}/${FILE}`, 'utf8');

test('같은 서비스에 API를 동시에 추가해도 모두 남고, 실패한 요청이 다른 변경을 되돌리지 않는다', async () => {
  const add = (target, operation) => start('add', `${target}-api`, '--service', 'display', '--operations', operation).done;
  const [shipping, point, wrong] = await Promise.all([add('shipping', 'getShipment'), add('point', 'getPointBalance'), add('member', 'nope')]);
  assert.deepEqual([shipping.code, point.code, wrong.code], [0, 0, 2], `${shipping.text}\n${point.text}\n${wrong.text}`);
  assert.match(manifest(), /getShipment: all/); assert.match(manifest(), /getPointBalance: all/);
  const now = w.catalog();
  assert.deepEqual((await checkGenerated(now, now.project('display'))).problems, []);
});
test('ojak update가 도는 동안 추가한 API의 코드도 남는다', async () => {
  const update = start('update', 'display'); await new Promise((r) => { setTimeout(r, 100); });
  const [first, added] = await Promise.all([update.done, start('add', 'member-api', '--service', 'display', '--operations', 'getAddress').done]);
  assert.equal(first.code, 0, first.text);
  const now = w.catalog(), display = now.project('display');
  assert.equal(added.code === 0, display.apis.some((a) => a.service === 'member'), added.text);
  assert.deepEqual((await checkGenerated(now, display)).problems, []);
});
test('코드를 만드는 도중에 끊으면 ojak.yaml을 되돌리고 임시 폴더와 잠금을 남기지 않는다', async () => {
  const original = manifest(), run = start('add', 'order-api', '--service', 'display', '--operations', 'getOrder');
  for (let i = 0; i < 400 && manifest() === original; i += 1) await new Promise((r) => { setTimeout(r, 10); });
  assert.notEqual(manifest(), original);
  run.child.kill('SIGINT');
  assert.equal((await run.done).code, 130);
  assert.equal(manifest(), original);
  assert.ok(!existsSync(`${w.root}/services/display/src/infrastructure/client/order`));
  assert.deepEqual(readdirSync(temporary).filter((name) => name.startsWith('ojak-') && !name.endsWith('.lock')), []);
  const again = await start('update', 'display').done; // 남은 잠금은 주인이 없으므로 바로 가져온다.
  assert.equal(again.code, 0, again.text);
});
test('잠금: 순서대로 실행하고, 실패해도 다음 일을 하며, 남은 잠금은 가져온다', async () => {
  const path = `${temporary}/t.lock`, order = [];
  writeFileSync(path, '999999999');
  const slow = (name, ms, fails) => withLock(path, async () => { order.push(`${name} 시작`); await new Promise((r) => { setTimeout(r, ms); }); order.push(`${name} 끝`); if (fails) throw new Error(name); });
  const results = await Promise.allSettled([slow('a', 60), slow('b', 5, true), slow('c', 1)]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.deepEqual(order, ['a 시작', 'a 끝', 'b 시작', 'b 끝', 'c 시작', 'c 끝']);
  assert.ok(!existsSync(path));
});

test('끝난 프로세스의 잠금을 여러 프로세스가 함께 넘겨받아도 한 번에 하나만 실행한다', async () => {
  const dead = spawn(process.execPath, ['-e', '0']);
  await new Promise((done) => { dead.once('exit', done); });
  const code = `
    import { closeSync, openSync, rmSync } from 'node:fs';
    const { withLock } = await import(process.argv[1]);
    process.stdout.write('ready');
    await new Promise((done) => process.stdin.once('data', done));
    await withLock(process.argv[2], async () => {
      let clash = false;
      try { closeSync(openSync(process.argv[3], 'wx')); } catch { clash = true; }
      await new Promise((done) => setTimeout(done, 30));
      if (clash) process.exitCode = 1; else rmSync(process.argv[3], { force: true });
    });
    process.exit();`;
  for (let round = 0; round < 8; round += 1) {
    const dir = mkdtempSync(join(tmpdir(), 'ojak-lock-')), lock = join(dir, 'a.lock');
    writeFileSync(lock, String(dead.pid));
    const kids = Array.from({ length: 6 }, () => spawn(process.execPath, ['--input-type=module', '-e', code, new URL('../lib/lock.js', import.meta.url).href, lock, join(dir, 'inside')]));
    await Promise.all(kids.map((kid) => new Promise((done) => { kid.stdout.once('data', done); })));
    const ends = kids.map((kid) => new Promise((done) => { kid.once('exit', done); }));
    for (const kid of kids) kid.stdin.end('go');
    assert.deepEqual(await Promise.all(ends), [0, 0, 0, 0, 0, 0]);
    rmSync(dir, { recursive: true, force: true });
  }
});
