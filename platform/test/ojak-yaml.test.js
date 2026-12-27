// ojak.yaml에 잘못 적은 이름과 경로를 어디에서 어떻게 고칠지 알리는가
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { SOURCE, workspace } from './support.js';
import { checkGenerated, generate, guidance } from '../lib/generation/codegen.js';

let w;
beforeEach(() => { w?.remove(); w = workspace(); });
after(() => w.remove());
const FILE = 'services/shipping/ojak.yaml', shipping = () => w.catalog().project('shipping');
const make = () => generate(w.catalog(), [shipping()], { source: 'local' });
const lock = () => readFileSync(`${w.root}/services/shipping/ojak.lock.json`, 'utf8');

test('없는 필드는 파일, 계약, API와 가까운 이름을 알리고 아무 파일도 고치지 않는다', async () => {
  const original = readFileSync(`${w.root}/${FILE}`, 'utf8'), locked = lock();
  for (const [from, to, message] of [
    ['[recipient,', '[recipent,', /^services\/shipping\/ojak\.yaml: order-openapi: getShippingAddress: This field is not in the spec: recipent\. Did you mean recipient\? Available fields: recipient, /],
    ['[claimId,', '[claimid,', /^services\/shipping\/ojak\.yaml: commerce\.claim\.return-approved\.v1: This field is not in the spec: claimid\. Did you mean claimId\?/],
    ['packages[].tracking_number', 'packages[].trackingnumber', /outbound-shipped\.v1: This field is not in the spec: packages\[?\]?\.trackingnumber\. Did you mean tracking_number\?/],
  ]) {
    w.edit(FILE, from, to);
    await assert.rejects(make, (e) => message.test(e.message) || assert.fail(e.message));
    assert.equal(lock(), locked);
    writeFileSync(`${w.root}/${FILE}`, original);
  }
});
test('구독하지 않는 이벤트의 필드는 만들 때와 확인할 때 모두 알린다', async () => {
  cpSync(`${SOURCE}/services/shipping/go.mod`, `${w.root}/services/shipping/go.mod`);
  w.edit(FILE, 'return-approved', 'return-aproved');
  const expected = 'Fields are declared for an event that is not subscribed: commerce.claim.return-aproved.v1. Did you mean commerce.claim.return-approved.v1? Correct or remove it in services/shipping/ojak.yaml';
  assert.ok((await checkGenerated(w.catalog(), shipping())).problems.includes(expected));
  assert.ok(guidance((await make())[0]).includes(expected));
});
test('구독하지 않은 다른 이벤트의 필드를 적으면 구독하는 명령을, 서비스 이름에 -api를 붙이면 바른 이름을 알려 준다', async () => {
  cpSync(`${SOURCE}/services/shipping/go.mod`, `${w.root}/services/shipping/go.mod`);
  w.edit(FILE, 'events:\n', 'events:\n  commerce.review.published.v1: all\n');
  assert.match((await checkGenerated(w.catalog(), shipping())).problems.join('\n'), /not subscribed: commerce\.review\.published\.v1\. To receive it, run ojak request subscribe commerce\.review\.published\.v1 --service shipping\. If you do not need it, remove it from services\/shipping\/ojak\.yaml/);
  w.edit(FILE, '\n  order:\n', '\n  order-api:\n');
  await assert.rejects(make, /Write the name of the service, order, instead of order-api/);
});
test('절대 경로는 프로젝트 안의 폴더로 바꾸어 쓰지 않는다', async () => {
  const locked = lock();
  w.edit(FILE, 'output: internal/generated', 'output: /tmp/ojak-absolute');
  await assert.rejects(make, /point outside the repository: \/tmp\/ojak-absolute/);
  assert.ok(!existsSync(`${w.root}/services/shipping/tmp`));
  assert.equal(lock(), locked);
});
test('[]를 따옴표로 묶으라는 안내는 그 문제일 때만 붙인다', () => {
  const original = readFileSync(`${w.root}/${FILE}`, 'utf8'), HINT = /quote a field such as/;
  w.edit(FILE, 'language: go', 'language: go\nlanguage: go');
  assert.throws(() => w.catalog(), (e) => /ojak\.yaml:3 .*Map keys must be unique/.test(e.message) && !HINT.test(e.message));
  writeFileSync(`${w.root}/${FILE}`, original.replace('"packages[].tracking_number"', 'packages[].tracking_number'));
  assert.throws(() => w.catalog(), HINT);
});
