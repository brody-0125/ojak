// 저장소와 파일의 상태가 예시와 다를 때의 init, add, check
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { after, before, test } from 'node:test';
import { dropGroups, ojak, SOURCE, workspace } from './support.js';
import { checkGenerated, generate } from '../lib/generation/codegen.js';
import { recordDeployment, retireDeployment } from '../lib/deployment/deployments.js';
import { impact } from '../lib/deployment/impact.js';
import { canonical } from '../lib/specs.js';

const made = [];
before(() => { const { status, stderr } = ojak('publish'); assert.equal(status, 0, stderr); });
after(async () => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); await dropGroups(); });
function repository() {
  const dir = mkdtempSync(`${tmpdir()}/ojak-repo-`); made.push(dir);
  spawnSync('git', ['init', '-q', dir]);
  writeFileSync(`${dir}/package.json`, '{"name":"sample"}');
  return dir;
}
const run = (dir, ...args) => { const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: '' } }); return { code: r.status, text: r.stdout + r.stderr }; };

test('Windows의 Git이 줄바꿈을 CRLF로 바꿔도 스펙과 생성 파일이 바뀐 것으로 보지 않는다', async () => {
  const w = workspace();
  try {
    const before = w.catalog(), display = before.project('display');
    await generate(before, [display], { source: 'local' });
    for (const file of globSync(['specs/**/*.*', 'services/display/ojak.yaml', 'services/display/src/**/*.ts'], { cwd: w.root })) writeFileSync(`${w.root}/${file}`, readFileSync(`${w.root}/${file}`, 'utf8').replaceAll('\n', '\r\n'));
    const now = w.catalog();
    for (const c of now.own) assert.equal(canonical(c), canonical(before.byId.get(c.artifactId)), c.artifactId);
    assert.deepEqual((await checkGenerated(now, now.project('display'))).problems, []);
    assert.deepEqual((await impact(now, 'prod')).map((c) => c.id), []);
  } finally { w.remove(); }
});
test('ojak init: 이미 설정한 폴더에서 다른 값을 주면 무시하지 않고 알린다', () => {
  const dir = repository();
  assert.equal(run(dir, 'init', '--service', 'shop').code, 0);
  const text = readFileSync(`${dir}/ojak.yaml`, 'utf8');
  const other = run(dir, 'init', '--service', 'other', '--output', 'src/x');
  assert.equal(other.code, 2); assert.match(other.text, /already has an ojak\.yaml\. To change service and output, edit the file/);
  assert.equal(readFileSync(`${dir}/ojak.yaml`, 'utf8'), text);
  assert.equal(run(dir, 'init', '--service', 'shop').code, 0); // 저장소를 새로 받은 사람이 같은 명령을 다시 실행한다.
});
test('ojak init: 저장소 밖을 가리키는 output은 파일을 만들기 전에 거절한다', () => {
  const dir = repository(), found = run(dir, 'init', '--output', '../../x');
  assert.equal(found.code, 2); assert.match(found.text, /output points outside the repository/);
  assert.ok(!existsSync(`${dir}/ojak.yaml`));
});
test('ojak add: 이미 쓰는 API를 다시 추가하면 바뀐 것을 그대로 알리고, 같은 필드는 한 번만 적는다', () => {
  const dir = repository();
  run(dir, 'init', '--service', 'shop');
  assert.match(run(dir, 'add', 'order-api', '--operations', 'getOrder').text, /^Added the order integration to shop: getOrder$/m);
  assert.match(run(dir, 'add', 'order-api', '--operations', 'getOrder').text, /^shop already uses these APIs of order\. The code was generated again\.$/m);
  const narrowed = run(dir, 'add', 'order-api', '--operations', 'getOrder', '--fields', 'status, status ,orderId');
  assert.match(narrowed.text, /^Declared the fields that shop uses from getOrder of order\.$/m);
  assert.match(readFileSync(`${dir}/ojak.yaml`, 'utf8'), /getOrder: \[status, orderId\]/);
});
test('나뉜 저장소에서 스펙 파일을 지우면 영향을 알리고, 쓰는 서비스가 없을 때만 목록에서 뺀다', async () => {
  const dir = repository(), other = repository(), point = 'openapi/point.yaml';
  run(other, 'init', '--service', 'shop');
  const files = [point, 'openapi/point.overlay.yaml', 'asyncapi/point.yaml'], write = () => { for (const f of files) { mkdirSync(dirname(`${dir}/specs/${f}`), { recursive: true }); cpSync(`${SOURCE}specs/${f}`, `${dir}/specs/${f}`); } };
  const ci = (...args) => { const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: '', CI_PROJECT_PATH: 'commerce/point' } }); return { code: r.status, text: r.stdout + r.stderr }; };
  const found = () => run(other, 'search', '적립금 잔액').text.includes('point-openapi');
  write();
  assert.match(ci('impact').text, /No contract changed/);
  const w = workspace();
  try { const all = w.catalog(), order = all.project('order'); order.lock = null; await recordDeployment(all, 'prod', 'order', 'v1'); } finally { w.remove(); }

  // 스펙 하나만 지워도, 폴더를 모두 지워도 등록된 계약을 지금의 스펙으로 보지 않는다.
  for (const f of files.slice(0, 2)) rmSync(`${dir}/specs/${f}`);
  for (const step of ['one', 'all']) {
    if (step === 'all') rmSync(`${dir}/specs`, { recursive: true });
    const { code, text } = ci('impact');
    assert.match(text, /### point-openapi: BREAKING if deployed[^]*\| order \| 주문팀 \| 1 \| BREAKING: whole contract no longer provided \|/, step);
    assert.equal(code, 1, step);
  }
  assert.match(ci('publish').text, /point-openapi is no longer in specs\/, but deployed services still use it: order\./);
  assert.ok(found());

  await retireDeployment('prod', 'order', 'v1');
  assert.match(ci('publish').text, /Removed from search and the portal, because their files are no longer in specs\/: point-openapi\./);
  assert.ok(!found());
  assert.match(run(other, 'show', 'point-api').text, /getPointBalance/); // 등록된 버전은 그대로 읽는다.
  assert.match(ci('impact').text, /No contract changed/);
  assert.doesNotMatch(ci('publish').text, /Removed from search/);

  write();
  assert.equal(ci('publish').code, 0);
  assert.ok(found());
});
