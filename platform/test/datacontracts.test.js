import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCatalog } from '../lib/catalog.js';
import { checkMessages, dataContract, messageChecker } from '../lib/datacontracts.js';
import { connect, withAdmin } from '../lib/kafka.js';

const catalog = loadCatalog();
const check = (id, body) => messageChecker(catalog.byId.get(id))(Buffer.from(JSON.stringify(body)));

test('소유 팀, 등급, 개인정보 필드를 스펙에서 가져온다', async () => {
  const doc = await dataContract(catalog, catalog.topics.get('commerce.member.registered.v1'), '1');
  assert.equal(doc.team.name, '회원팀');
  assert.equal(doc.info.dataClassification, 'restricted');
  assert.deepEqual(doc.schemas[0].fields.email.tags, ['PII', 'PII_DIRECT']);
  assert.equal(doc.quality.freshness.maxStaleness, 'PT1M');
});
test('메시지: 스키마대로이면 통과하고, 필수 필드가 없으면 알린다', () => {
  const captured = { paymentId: 'pay_1', orderId: 'ord_1', amount: 1000, capturedAt: '2026-12-24T10:00:00Z' };
  assert.deepEqual(check('commerce.payment.captured.v1', captured), []);
  const { orderId, ...missing } = captured;
  assert.match(check('commerce.payment.captured.v1', missing)[0], /differs from the schema.*orderId/);
});
test('메시지: 표시하지 않은 필드의 전화번호를 찾되 값은 출력하지 않는다', () => {
  const problems = check('commerce.claim.return-approved.v1', { claimId: 'c', orderId: '010-1234-5678', approvedAt: '2026-12-24T10:00:00Z', lines: [{ skuId: 'S', quantity: 1 }] });
  assert.deepEqual(problems, ['a field that is not marked holds a value like a phone number: orderId']);
});
test('메시지: 읽을 수 없는 Protobuf를 알린다', () => assert.match(messageChecker(catalog.byId.get('commerce.wms.stock-adjusted.v1'))(Buffer.from([0xff, 0xff]))[0], /cannot read the body/));

const custom = (properties) => { const checker = messageChecker({ type: 'JSON', content: JSON.stringify({ type: 'object', properties }) }); return (body) => checker(body && Buffer.from(JSON.stringify(body))); };
test('메시지: 객체, 배열, 맵에 표시한 개인정보는 그 안의 값에도 적용한다', () => {
  const text = { type: 'string' }, direct = { 'x-privacy': 'direct' };
  const checker = custom({ contact: { type: 'object', ...direct, properties: { phone: text } }, emails: { type: 'array', ...direct, items: text }, people: { type: 'object', additionalProperties: { type: 'object', properties: { email: { ...text, ...direct }, memo: text } } }, contactMemo: text });
  assert.deepEqual(checker({ contact: { phone: '010-1234-5678' }, emails: ['a@example.com'], people: { kim: { email: 'a@example.com' } } }), []);
  assert.deepEqual(checker({ people: { kim: { memo: 'a@example.com' } }, contactMemo: '010-1234-5678' }), ['a field that is not marked holds a value like an email address: people.kim.memo', 'a field that is not marked holds a value like a phone number: contactMemo']);
});
test('메시지: 본문이 없으면 그렇게 알린다', () => assert.deepEqual(custom({})(null), ['the body is empty']));
test('메시지: 트랜잭션으로 보낸 토픽도 끝까지 읽는다', async (t) => {
  if (!process.env.KAFKA_PASSWORD) return t.skip('Kafka 비밀번호가 없다');
  const topic = `test.data-contracts.${process.pid}`;
  await withAdmin((admin) => admin.createTopics({ waitForLeaders: true, topics: [{ topic, numPartitions: 1, replicationFactor: 1 }] }));
  try {
    const producer = connect().producer({ transactionalId: topic, maxInFlightRequests: 1, idempotent: true });
    await producer.connect();
    for (const end of ['commit', 'abort']) {
      const work = await producer.transaction();
      await work.send({ topic, messages: [{ value: '{"id":"1"}', headers: { ce_time: new Date().toISOString() } }] });
      await work[end]();
    }
    await producer.disconnect();
    const contract = { type: 'JSON', content: JSON.stringify({ type: 'object', required: ['id'], properties: { id: { type: 'string' } } }) };
    const [report] = await checkMessages({ topics: new Map([[topic, { address: topic, owner: 'order' }]]), byId: new Map([[topic, contract]]) });
    assert.deepEqual([report.checked, [...report.problems.keys()]], [1, []]);
  } finally { await withAdmin((admin) => admin.deleteTopics({ topics: [topic] })); }
});
