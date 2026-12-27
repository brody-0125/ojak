// 틀린 스펙을 보냈을 때 레지스트리나 ojak의 내부 오류가 아니라 고칠 곳을 알리는지 본다. 레지스트리가 떠 있어야 한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { parse, stringify } from 'yaml';
import { registry, workspace } from './support.js';
import { callMock, checkDraft, show } from '../lib/explore.js';
import { classify } from '../lib/fail.js';

let w, catalog;
before(() => { w = workspace(); catalog = w.catalog(); });
after(() => w.remove());

const refused = async (id, content) => { const e = await checkDraft(catalog, { id, content }).then(() => assert.fail('통과했다'), (x) => x); return [e.message, classify(e)]; };
const OPERATION = ['paths', '/members/me', 'get'];
const at = (doc, path) => path.reduce((node, key) => node[key], doc);
const DRAFTS = {
  '없는 스키마를 가리키는 $ref': [(doc) => { delete doc.components.schemas.Member; }, /refers to a schema that does not exist: #\/components\/schemas\/Member/],
  '정의하지 않은 인증 방식': [(doc) => { at(doc, OPERATION).security = [{ servicekey: [] }]; }, /security names servicekey, which is not in components\.securitySchemes/],
  '인증 방식의 정의가 없음': [(doc) => { delete doc.components.securitySchemes; }, /security names \w+, which is not in components\.securitySchemes/],
  '목록이 아닌 scope': [(doc) => { at(doc, OPERATION).security = [{ serviceKey: 'read' }]; }, /must be a list of security requirements/],
  '이름이 없는 파라미터': [(doc) => { at(doc, OPERATION).parameters = [{ in: 'header', schema: { type: 'string' } }]; }, /parameters\.0 needs a name/],
  '헤더 이름이 없는 apiKey': [(doc) => { delete doc.components.securitySchemes.serviceKey.name; }, /securitySchemes\.serviceKey\.name is missing/],
};
for (const [name, [change, message]] of Object.entries(DRAFTS)) test(`초안의 위치와 고칠 것을 알린다: ${name}`, async () => {
  const doc = parse(catalog.byId.get('member-openapi').content);
  change(doc);
  const [text, { code, retryable }] = await refused('member-openapi', stringify(doc));
  assert.match(text, message);
  assert.match(text, /^specs\/openapi\/member\.yaml:\d+ /);
  assert.deepEqual([code, retryable], ['INVALID_INPUT', false]);
});
test('레지스트리가 읽지 못하는 초안은 다시 시도할 수 없는 입력 오류다', async () => {
  const id = 'commerce.order.confirmed.v1', schema = JSON.parse(catalog.byId.get(id).content);
  const draft = JSON.stringify({ ...schema, $schema: 'draft-7', description: '바뀐 설명' });
  await registry.publish(catalog.contracts); // 시험용 group에 지금 버전이 있어야 레지스트리가 초안을 판정한다.
  // ojak publish가 그룹에 둔 VALIDITY 규칙이 있으면 레지스트리는 위반으로 답하고, 없으면 읽지 못한다고 답한다. 어느 쪽도 장애로 알리지 않는다.
  const result = await checkDraft(catalog, { id, content: draft }).catch((e) => e);
  if (result instanceof Error) {
    assert.match(result.message, /could not read this contract: .*JSON Schema version: draft-7/);
    assert.deepEqual([classify(result).code, classify(result).retryable], ['INVALID_INPUT', false]);
  } else {
    assert.equal(result.safe, false);
    assert.match(result.contracts[0].registryViolations.join('\n'), /\$schema/);
  }
  assert.equal(typeof await registry.latest(id), 'string');
});
test('예시의 계약은 모두 읽을 수 있다', async () => { assert.equal((await checkDraft(catalog, { id: 'member-openapi', content: catalog.byId.get('member-openapi').content })).safe, true); });

test('이벤트 문서와 이벤트에는 operation이 없다고 알린다', async () => {
  const open = async () => catalog, ask = (args) => show(open, args).then(() => assert.fail('통과했다'), (e) => [e.expected, e.message]);
  const event = 'commerce.order.confirmed.v1';
  assert.deepEqual(await ask({ id: event, operation: 'getOrder' }), [true, `${event} is an event contract and has no operation getOrder. Leave out the operation`]);
  assert.match((await ask({ id: 'point-asyncapi', caller: 'payment' }))[1], /describes every event of point\. Give the ID of one event, such as commerce\./);
  assert.equal((await show(open, { id: event, operation: event })).format, 'json-schema'); // 검색 결과의 이름은 ID와 같다.
});
test('본문을 받지 않는 API에 body를 주면 모의 서버의 연결 오류가 아니라 입력 오류로 알린다', async () => {
  await assert.rejects(callMock(catalog, { id: 'order-openapi', operation: 'getOrder', params: { orderId: 'ord_1' }, body: {} }), /getOrder is a GET request and takes no body/);
});
