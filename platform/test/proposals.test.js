// 사용하는 서비스가 제안을 찾아 쓰고, 고친 제안을 따라가고, 병합되거나 거둔 뒤 정리하는 과정을 명령으로 확인한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { dropGroups, registry, SOURCE, workspace } from './support.js';

const SERVICE = 'display', CONFIG = () => `${w.root}/services/${SERVICE}/ojak.yaml`;
let w, all, point, before0;
/** 적립금 API에 만료 예정 적립금을 더한 스펙 */
const draft = (field) => [{ ...point, content: point.content.replace('  /points/transactions:\n', `  /points/expiring:\n    get:\n      operationId: getExpiringPoints\n      summary: 곧 만료되는 적립금\n      responses: {'200': {description: 성공, content: {application/json: {schema: {type: object, required: [${field}], properties: {${field}: {type: integer}}}}}}}\n  /points/transactions:\n`) }];
const ojak = (...args) => { const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root, CI: '' } }); return { code: r.status, out: r.stdout + r.stderr }; };
before(async () => {
  w = workspace();
  all = w.catalog().contracts; point = all.find((c) => c.artifactId === 'point-openapi'); before0 = readFileSync(CONFIG(), 'utf8');
  await registry.publish(all);
  await registry.propose(draft('amount'), 'expiring', 'https://gitlab.example.com/point/-/merge_requests/1');
});
after(async () => { w.remove(); await dropGroups(); });

test('찾는 API가 검토 중인 제안에 있으면 읽고 쓰는 방법을 알린다', () => {
  for (const args of [['show', 'point-api', 'getExpiringPoints'], ['add', 'point-api', '--service', SERVICE, '--operations', 'getExpiringPoints']]) {
    const { code, out } = ojak(...args);
    assert.equal(code, 2);
    assert.match(out, /has no such API: getExpiringPoints[^\n]*\nThe proposal expiring in review changes point-api\. Read it with ojak show point-api --proposal expiring, and generate code with ojak add point-api --proposal expiring\./);
  }
  assert.match(ojak('search', '만료되는적립금zz').out, /Proposals in review are not searched: expiring \(point-openapi\)/);
  assert.doesNotMatch(ojak('show', 'point-api', 'nope', '--version', '1').out, /in review/);
});
test('ojak show --proposal은 그 제안의 가장 새로운 개정을 보여 준다', () => {
  assert.match(ojak('show', 'point-api', 'getExpiringPoints', '--proposal', 'expiring').out, /version proposal-expiring\.1, owned by point[\s\S]*getExpiringPoints/);
  assert.match(ojak('show', 'point-api', '--proposal', 'expring').out, /There is no proposal expring\. Proposals: expiring/);
  assert.match(ojak('show', 'order-api', '--proposal', 'expiring').out, /does not change order-openapi\. It changes: point-openapi/);
  assert.match(ojak('show', 'point-api', '--proposal', 'expiring', '--version', '1').out, /Use only one of --version and --proposal/);
});
test('고친 제안은 바뀐 내용을 보는 명령과 함께 알리고, 병합되면 정식 버전으로 옮기게 한다', async () => {
  assert.equal(ojak('add', 'point-api', '--service', SERVICE, '--operations', 'getExpiringPoints', '--proposal', 'expiring').code, 0);
  await registry.propose(draft('total'), 'expiring');
  const changed = ojak('check', SERVICE).out, [, command] = /To see what changed: ojak (.*)/.exec(changed);
  assert.match(changed, /new versions are available \(ojak update display --proposal expiring\): point-openapi\./);
  assert.match(ojak(...command.split(' ')).out, /BREAKING getExpiringPoints response\.amount/);
  assert.equal(ojak('update', SERVICE, '--proposal', 'expiring').code, 0);

  const merged = draft('total');
  await registry.publish(all.map((c) => (c === point ? merged[0] : c)), merged);
  const notice = ojak('check', SERVICE).out;
  assert.match(notice, /the proposal expiring is merged, but the code was generated before that\. To move to the published version, run ojak update display: point-openapi/);
  assert.doesNotMatch(notice, /cannot be deployed|--proposal expiring/);
});
test('거둔 제안을 쓰는 서비스에는 고칠 파일을 알린다', async () => {
  writeFileSync(CONFIG(), before0);
  const content = point.content.replace('  /points/transactions:\n', "  /points/count:\n    get:\n      operationId: countPoints\n      summary: 적립 횟수\n      responses: {'204': {description: 성공}}\n  /points/transactions:\n");
  await registry.propose([{ ...point, content }], 'count');
  assert.equal(ojak('add', 'point-api', '--service', SERVICE, '--operations', 'countPoints', '--proposal', 'count').code, 0);
  assert.match(ojak('propose', 'count', '--withdraw').out, /Withdrew the proposal count: point-openapi/);
  const { code, out } = ojak('check', SERVICE);
  assert.equal(code, 2);
  assert.match(out, /The proposal count was withdrawn\. Remove its APIs from services\/display\/ojak\.yaml, and run ojak update display/);
  assert.doesNotMatch(ojak('proposals').out, /count/);
});
