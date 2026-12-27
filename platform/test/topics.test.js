// 다른 팀과 함께 쓰는 클러스터에서 우리 토픽과 권한만 바꾸는지, 연결 정보를 짐작하지 않는지 본다. Kafka는 필요 없다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { workspace } from './support.js';
import { kafkaConfig } from '../lib/kafka.js';
import { applyWith, describe, desired, hashOf, planWith } from '../lib/topics.js';

const READ = 3, WRITE = 4, DENY = 2, ALLOW = 3, TOPIC = 2, GROUP = 3, LITERAL = 3, PREFIXED = 4;
let w, catalog;
before(() => { w = workspace(); catalog = w.catalog(); });
after(() => w.remove());

const acl = (account, name, { type = TOPIC, operation = READ, permissionType = ALLOW, pattern = LITERAL, host = '*' } = {}) => ({ resourceType: type, resourceName: name, resourcePatternType: pattern, acls: [{ principal: `User:${account}`, host, operation, permissionType }] });
/** 토픽은 이미 모두 있고 권한은 주어진 것만 있는 클러스터. 지운 권한을 모아 둔다. */
function cluster(acls) {
  const removed = [], topics = desired(catalog).topics;
  return { removed, listTopics: async () => [...topics.map((t) => t.name), 'settlement.daily'],
    fetchTopicMetadata: async ({ topics: names }) => ({ topics: names.map((name) => ({ name, partitions: Array(topics.find((t) => t.name === name).partitions) })) }),
    describeConfigs: async () => ({ resources: topics.map((t) => ({ resourceName: t.name, configEntries: Object.entries(t.config).map(([configName, configValue]) => ({ configName, configValue, configSource: 1, isSensitive: false })) })) }),
    describeAcls: async () => ({ resources: acls }), createAcls: async () => {}, deleteAcls: async ({ filters }) => { removed.push(...filters.map((f) => `${f.principal} ${f.resourceName}`)); } };
}
const OTHERS = [
  acl('settlement', 'settlement.daily'), acl('settlement', 'settlement', { type: GROUP }), // 다른 팀의 토픽과 소비자 그룹
  acl('analytics', 'commerce.order.confirmed.v1'), // 우리 토픽을 읽지만 스펙에 없는 계정
  acl('order', 'settlement.daily'), acl('order', 'order-batch', { type: GROUP }), // 우리 서비스의 권한이지만 ojak이 만들지 않은 것
  acl('cart', 'commerce.', { pattern: PREFIXED }), acl('cart', 'commerce.wms.outbound-shipped.v1', { permissionType: DENY }), acl('cart', 'commerce.wms.outbound-shipped.v1', { host: '10.0.0.1' }),
];
const STALE = acl('cart', 'commerce.wms.outbound-shipped.v1', { operation: WRITE });

test('다른 팀의 권한과 ojak이 만들지 않은 권한은 --revoke로도 지우지 않는다', async () => {
  const admin = cluster([...OTHERS, STALE]);
  await applyWith(admin, catalog, { revoke: true });
  assert.deepEqual(admin.removed, ['User:cart commerce.wms.outbound-shipped.v1']);
});
test('회수할 권한은 계획에 보여 주기만 하고 --revoke가 있어야 지운다', async () => {
  const admin = cluster([...OTHERS, STALE]), steps = await applyWith(admin, catalog);
  assert.deepEqual(admin.removed, []);
  assert.deepEqual(steps.filter((s) => s.kind === 'revoke').map((s) => s.acl), ['cart TOPIC commerce.wms.outbound-shipped.v1 WRITE']);
  assert.deepEqual((await planWith(admin, catalog)).filter((s) => s.kind === 'unknown').map((s) => s.acl), ['analytics TOPIC commerce.order.confirmed.v1 READ']);
});
test('확인한 계획과 같을 때만 적용하고, 다르면 달라진 항목을 알리고 아무것도 바꾸지 않는다', async () => {
  const admin = cluster([...OTHERS, STALE]), hash = hashOf(await planWith(admin, catalog));
  const later = acl('order', 'commerce.wms.outbound-shipped.v1', { operation: WRITE }), changed = cluster([...OTHERS, later]);
  const created = []; changed.createAcls = async (r) => { created.push(r); };
  await assert.rejects(applyWith(changed, catalog, { revoke: true, plan: hash }), (e) => {
    assert.equal(e.kind, 'CONFLICT');
    assert.match(e.message, /New since the reviewed plan:\n {2}- grant order TOPIC commerce\.wms\.outbound-shipped\.v1 WRITE\nNo longer in the plan:\n {2}- grant cart TOPIC/);
    return true;
  });
  await assert.rejects(applyWith(admin, catalog, { plan: '0123456789ab' }), /not saved on this computer[^]*Changes in the current plan:\n {2}/);
  assert.deepEqual([changed.removed, admin.removed, created], [[], [], []]);
  await applyWith(admin, catalog, { revoke: true, plan: hash });
  assert.deepEqual(admin.removed, ['User:cart commerce.wms.outbound-shipped.v1']);
});
test('계획의 해시는 읽은 순서나 알려 주기만 하는 항목에 따라 달라지지 않고, 토픽 설정이 바뀌면 달라진다', async () => {
  const of = async (admin) => hashOf(await planWith(admin, catalog)), one = await of(cluster([...OTHERS, STALE]));
  assert.equal(await of(cluster([STALE, ...[...OTHERS].reverse()])), one);
  assert.equal(await of(cluster([...OTHERS.filter((o) => o.acls[0].principal !== 'User:analytics'), STALE])), one); // 스펙에 없는 계정의 권한은 적용할 항목이 아니다.
  assert.notEqual(await of(configured([])), await of(cluster([])));
});
test('저장해 둔 옛 계약으로는 적용하지 않는다', async () => {
  const admin = cluster([STALE]);
  await assert.rejects(applyWith(admin, { ...catalog, stale: true }, { revoke: true }), /saved contracts/);
  assert.deepEqual(admin.removed, []);
});

/** 보관 기간이 스펙과 다르고 스펙에 없는 설정도 있는 토픽. 브로커의 기본값(5)도 함께 나온다. */
function configured(entry) {
  const changed = [], name = 'commerce.order.confirmed.v1', admin = cluster([]);
  const own = [{ configName: 'retention.ms', configValue: '1', configSource: 1 }, { configName: 'max.message.bytes', configValue: '2000000', configSource: 1 }, { configName: 'segment.bytes', configValue: '1073741824', configSource: 5 }, ...entry];
  return { ...admin, name, changed, alterConfigs: async ({ resources }) => { changed.push(...resources); },
    describeConfigs: async () => ({ resources: (await admin.describeConfigs()).resources.map((r) => (r.resourceName !== name ? r : { ...r, configEntries: [...r.configEntries.filter((e) => e.configName !== 'retention.ms'), ...own] })) }) };
}
test('토픽 설정을 바꿀 때 스펙에 없는 설정은 지금 값으로 남기고 계획에 적는다', async () => {
  const admin = configured([]), [step] = (await applyWith(admin, catalog)).filter((s) => s.kind === 'config');
  const sent = Object.fromEntries(admin.changed[0].configEntries.map((e) => [e.name, e.value]));
  assert.deepEqual(sent, { ...step.topic.config, 'max.message.bytes': '2000000' });
  assert.match(describe(step), /are kept: max\.message\.bytes=2000000$/);
});
test('값을 읽을 수 없는 설정이 있으면 토픽 설정을 바꾸지 않고 알린다', async () => {
  const admin = configured([{ configName: 'secret.setting', configValue: null, configSource: 1, isSensitive: true }]);
  await assert.rejects(applyWith(admin, catalog), /values of secret\.setting cannot be read/);
  assert.deepEqual(admin.changed, []);
});

test('Kafka 연결: TLS와 SCRAM을 쓸 수 있고, 비밀번호가 없으면 짐작하지 않고 멈춘다', () => {
  const env = { KAFKA_USERNAME: 'ojak', KAFKA_PASSWORD: 'secret', KAFKA_SSL: 'true', KAFKA_SASL_MECHANISM: 'scram-sha-512', KAFKA_BROKERS: 'a:9093,b:9093' };
  const { ssl, sasl, brokers } = kafkaConfig(env);
  assert.deepEqual([ssl, sasl, brokers], [true, { mechanism: 'scram-sha-512', username: 'ojak', password: 'secret' }, ['a:9093', 'b:9093']]);
  assert.throws(() => kafkaConfig({}), /KAFKA_PASSWORD/);
  // 이 컴퓨터의 Kafka면 up.sh가 만드는 예시용 계정을 알린다. 다른 주소면 알리지 않는다.
  assert.throws(() => kafkaConfig({}), /platform\/local\/up\.sh starts, use KAFKA_PASSWORD=temp-admin-kafka/);
  assert.throws(() => kafkaConfig({ KAFKA_BROKERS: 'kafka.example.com:9092' }), (e) => !e.message.includes('up.sh'));
  assert.throws(() => kafkaConfig({ ...env, KAFKA_SASL_MECHANISM: 'gssapi' }), /plain, scram-sha-256/);
  assert.throws(() => kafkaConfig({ ...env, KAFKA_SSL: 'yes' }), /true or false/);
  assert.throws(() => kafkaConfig({ ...env, KAFKA_CA_FILE: fileURLToPath(import.meta.url) }), /no PEM certificate/);
});
test('Kafka 연결: 인증이 없는 Kafka는 none이라고 적었을 때만 쓰고, TLS는 따로 고른다', () => {
  assert.deepEqual([kafkaConfig({ KAFKA_SASL_MECHANISM: 'none' })].map(({ ssl, sasl }) => [ssl, sasl]), [[false, undefined]]);
  assert.equal(kafkaConfig({ KAFKA_SASL_MECHANISM: 'none', KAFKA_SSL: 'true' }).ssl, true);
  assert.equal(kafkaConfig({ KAFKA_PASSWORD: 'secret' }).sasl.mechanism, 'plain');
});
test('인증이나 권한 기능이 없는 Kafka에는 토픽만 적용하고, 권한은 적용하지 않았다고 알린다', async () => {
  const refuse = { ...cluster([]), describeAcls: async () => { throw Object.assign(new Error('Security features are disabled'), { type: 'SECURITY_DISABLED' }); }, createAcls: async () => assert.fail('권한을 만들었다') };
  for (const [options, reason] of [[{ authenticated: false }, /no authentication/], [{ authenticated: true }, /does not use authorization/]]) {
    const steps = await applyWith(refuse, catalog, options);
    assert.deepEqual(steps.map((s) => s.kind), ['skipped']);
    assert.match(describe(steps[0]), reason);
  }
});
