// CI의 검사마다 conflicts/의 변경분을 넣어, 어느 검사가 무엇을 막는지 확인한다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { dropGroups, registry, workspace } from './support.js';
import { recordDeployment } from '../lib/deployment/deployments.js';
import { blocking, impact } from '../lib/deployment/impact.js';
import { lint } from '../lib/lint.js';

let w;
before(async () => {
  const start = workspace(), catalog = start.catalog();
  await registry.publish(catalog.contracts);
  for (const p of catalog.projects) await recordDeployment(catalog, 'prod', p.name, 'test');
  start.remove();
});
after(() => dropGroups());
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());

async function gates() {
  const catalog = w.catalog(), stopped = [];
  if ((await lint(catalog)).length) stopped.push('규칙');
  if ((await registry.check(catalog.contracts)).length) stopped.push('등록');
  if ((await impact(catalog, 'prod')).some((c) => c.users.some((u) => blocking(u.problems)))) stopped.push('배포 영향');
  return stopped;
}

test('바뀐 것이 없으면 모든 검사를 통과한다', async () => assert.deepEqual(await gates(), []));
test('구독자가 남아 있는 이벤트의 발행을 멈추면 배포를 막는다', async () => {
  const file = `${w.root}/specs/asyncapi/order.yaml`, text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/  publishOrderCompleted:\n(    .*\n)+/, ''));
  assert.ok((await gates()).includes('배포 영향'));
});
const EXPECTED = {
  '01': ['등록', '배포 영향'], '02': ['등록', '배포 영향'], '03': ['등록', '배포 영향'], '04': ['등록', '배포 영향'],
  '05': ['규칙', '등록'], '06': [], '07': ['규칙'], '08': ['규칙'],
};
for (const [number, expected] of Object.entries(EXPECTED)) test(`충돌 ${number}`, async () => { w.conflict(number); assert.deepEqual(await gates(), expected); });
