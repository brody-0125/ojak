// AsyncAPI에 적힌 토픽, 설정, 권한을 Kafka에 맞춘다. 스펙이 원본이고 브로커를 직접 고치지 않는다.
// 클러스터를 다른 팀과 함께 쓰므로 policy.yaml의 topicPrefix로 시작하는 토픽과 스펙에 있는 서비스의 권한만 다룬다.
import { createHash } from 'node:crypto';
import kafkajs from 'kafkajs';
import { load, save } from './cachestore.js';
import { topicCountProblems } from './events/topicmodel.js';
import { fail } from './fail.js';
import { withAdmin } from './kafka.js';
import { isTopic } from './names.js';

const { AclOperationTypes: Op, AclPermissionTypes, AclResourceTypes: Type, ConfigResourceTypes, ResourcePatternTypes } = kafkajs;

/** 토픽에 직접 적은 설정이라는 표시. 브로커의 기본값은 여기에 들지 않는다. */
const TOPIC_CONFIG = 1;
/** 발행자가 다른 방식으로 압축해 보내도 브로커가 정한 방식으로 바꿔 저장한다. */
const BROKER_COMPRESSION = { none: 'uncompressed' };

export function desired(catalog) {
  const topics = [...catalog.topics.values()].map((t) => {
    if (!t.owner) throw Object.assign(new Error(`No service publishes this topic: ${t.address}`), { expected: true });
    const [problem] = topicCountProblems(t.kafka);
    if (problem) fail(`${t.address}: ${problem.message}`);
    const config = Object.fromEntries(Object.entries(t.kafka.config).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)])), compression = config['compression.type'];
    return { name: t.address, owner: t.owner, team: t.team, partitions: t.kafka.partitions, replicas: t.kafka.replicas, config: { ...config, 'compression.type': BROKER_COMPRESSION[compression] ?? compression } };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const acls = [], allow = (service, type, name, ...ops) => { for (const op of ops) acls.push(`${service} ${type} ${name} ${op}`); };
  for (const t of catalog.topics.values()) {
    for (const p of t.publishers) allow(p, 'TOPIC', t.address, 'WRITE', 'DESCRIBE');
    for (const s of t.subscribers) allow(s.service, 'TOPIC', t.address, 'READ', 'DESCRIBE');
  }
  for (const service of new Set([...catalog.topics.values()].flatMap((t) => t.subscribers.map((s) => s.service)))) allow(service, 'GROUP', service, 'READ');
  const services = new Set([...catalog.contracts.map((c) => c.owner), ...catalog.projects.map((p) => p.name), ...acls.map((a) => a.split(' ')[0])]);
  return { topics, acls: [...new Set(acls)].sort(), services };
}

const nameOf = (types, value) => Object.keys(types).find((k) => types[k] === value);
async function current(admin, names, authenticated) {
  const existing = (await admin.listTopics()).filter(isTopic);
  const { topics } = existing.length ? await admin.fetchTopicMetadata({ topics: existing }) : { topics: [] };
  const known = existing.filter((t) => names.includes(t));
  const { resources } = known.length ? await admin.describeConfigs({ includeSynonyms: false, resources: known.map((name) => ({ type: ConfigResourceTypes.TOPIC, name })) }) : { resources: [] };
  // 인증이 없는 Kafka에서는 계정을 구분할 수 없고, 권한 기능을 끈 브로커는 조회를 거절한다. 두 경우 모두 토픽만 다룬다.
  const described = authenticated && await admin.describeAcls({ resourceType: Type.ANY, resourcePatternType: ResourcePatternTypes.ANY, permissionType: AclPermissionTypes.ANY, operation: Op.ANY })
    .catch((e) => { if (e.type !== 'SECURITY_DISABLED') throw e; });
  return {
    topics: new Map(topics.map((t) => {
      const entries = resources.find((r) => r.resourceName === t.name)?.configEntries ?? [];
      return [t.name, { partitions: t.partitions.length, metadata: t.partitions, config: Object.fromEntries(entries.map((e) => [e.configName, e.configValue])), own: entries.filter((e) => e.configSource === TOPIC_CONFIG).map((e) => ({ key: e.configName, value: e.configValue, hidden: e.isSensitive })) }];
    })),
    // 거절 규칙이나 이름의 앞부분으로 준 권한은 ojak이 만들지 않으므로 견주지 않는다.
    acls: described && described.resources.filter((r) => r.resourcePatternType === ResourcePatternTypes.LITERAL).flatMap((r) => r.acls.filter((a) => a.permissionType === AclPermissionTypes.ALLOW && a.host === '*' && a.principal.startsWith('User:'))
      .map((a) => `${a.principal.slice('User:'.length)} ${nameOf(Type, r.resourceType)} ${r.resourceName} ${nameOf(Op, a.operation)}`)),
  };
}

/** ojak이 다루는 권한. 서비스 계정이 우리 토픽이나 자기 이름의 소비자 그룹에 가진 것만이다. */
function scope(acl, services) {
  const [account, type, name] = acl.split(' ');
  if (type === 'TOPIC' && isTopic(name)) return services.has(account) ? 'ours' : 'unknown';
  return type === 'GROUP' && name === account && services.has(account) ? 'ours' : 'outside';
}

export const plan = (catalog) => withAdmin((admin, options) => planWith(admin, catalog, options));
export async function planWith(admin, catalog, { authenticated = true } = {}) {
  const want = desired(catalog), have = await current(admin, want.topics.map((t) => t.name), authenticated);
  const steps = [];
  for (const t of want.topics) {
    const now = have.topics.get(t.name);
    if (!now) { steps.push({ kind: 'create', topic: t }); continue; }
    // The policy default is for creation. ISR size is not the assigned replica count.
    if (catalog.topics.get(t.name)?.channel?.bindings?.kafka?.replicas != null) {
      let different = 0, unknown = 0;
      for (const partition of now.metadata) {
        const ids = partition?.replicas;
        if (partition?.partitionErrorCode !== 0 || !Number.isInteger(partition.partitionId) || partition.partitionId < 0 ||
            !Array.isArray(ids) || !ids.length ||
            ids.some((id) => !Number.isInteger(id) || id < 0) || new Set(ids).size !== ids.length) unknown++;
        else if (ids.length !== t.replicas) different++;
      }
      if (different || unknown || !now.partitions) steps.push({ kind: 'replicas', topic: t, different, unknown, total: now.partitions });
    }
    if (t.partitions < now.partitions) steps.push({ kind: 'error', text: `${t.name}: partitions cannot be reduced from ${now.partitions} to ${t.partitions}` });
    if (t.partitions > now.partitions) steps.push({ kind: 'partitions', topic: t, from: now.partitions });
    const changes = Object.entries(t.config).filter(([k, v]) => now.config[k] !== v).map(([k, v]) => ({ key: k, from: now.config[k], to: v }));
    // 설정을 바꾸는 요청은 토픽의 설정 전체를 바꾼다. 스펙에 없는 설정은 지금 값을 함께 보내야 지워지지 않는다.
    const others = now.own.filter((c) => !(c.key in t.config)), hidden = others.filter((c) => c.hidden);
    if (changes.length && hidden.length) steps.push({ kind: 'error', text: `${t.name}: the values of ${hidden.map((c) => c.key).join(', ')} cannot be read, so settings are not changed. Changing them as is would remove those settings. Apply ${changes.map((c) => `${c.key}=${c.to}`).join(', ')} yourself with a Kafka administration tool` });
    else if (changes.length) steps.push({ kind: 'config', topic: t, changes, others });
  }
  for (const name of have.topics.keys()) if (!want.topics.some((t) => t.name === name)) steps.push({ kind: 'undeclared', name });
  if (!have.acls) return [...steps, { kind: 'skipped', count: want.acls.length, reason: authenticated ? 'The broker does not use authorization' : 'Kafka has no authentication' }];
  for (const acl of want.acls) if (!have.acls.includes(acl)) steps.push({ kind: 'grant', acl });
  for (const acl of have.acls.filter((x) => !want.acls.includes(x))) {
    const whose = scope(acl, want.services);
    if (whose !== 'outside') steps.push({ kind: whose === 'ours' ? 'revoke' : 'unknown', acl });
  }
  return steps;
}

export function describe(s) {
  switch (s.kind) {
    case 'create': return `+ topic ${s.topic.name} (partitions ${s.topic.partitions}, replicas ${s.topic.replicas}, ${Object.entries(s.topic.config).map(([k, v]) => `${k}=${v}`).join(', ')}, owner ${s.topic.team})`;
    case 'partitions': return `~ topic ${s.topic.name} partitions from ${s.from} to ${s.topic.partitions}. A key may move to another partition, so ordering can be mixed for a while`;
    case 'config': return `~ topic ${s.topic.name} ${s.changes.map((c) => `${c.key}: ${c.from} to ${c.to}`).join(', ')}${s.others.length ? `. Settings not in the spec are kept: ${s.others.map((c) => `${c.key}=${c.value}`).join(', ')}` : ''}`;
    case 'replicas': {
      const counts = s.total ? `${s.different} partition(s) differ; unknown: ${s.unknown}` : 'partition metadata unknown';
      return `? topic ${s.topic.name}: expected ${s.topic.replicas} ${s.topic.replicas === 1 ? 'replica' : 'replicas'} per partition; ${counts}. Check for reassignment. Ojak does not move replicas`;
    }
    case 'undeclared': return `? topic ${s.name}: not in the specs. It is not deleted automatically`;
    case 'grant': return `+ grant ${s.acl}`;
    case 'revoke': return `- grant ${s.acl}`;
    case 'unknown': return `? grant ${s.acl}: account not in the specs. Not revoked`;
    case 'skipped': return `? ${s.count} grant(s): ${s.reason}, so they are not applied`;
    default: return `! ${s.text}`;
  }
}

/** 적용하면 Kafka가 바뀌는 항목. 알려 주기만 하는 항목은 다른 팀이 토픽을 만들기만 해도 달라지므로 해시에 넣지 않는다. */
const CHANGES = ['create', 'partitions', 'config', 'grant', 'revoke', 'error'];
const changesOf = (steps) => steps.filter((s) => CHANGES.includes(s.kind)).map(describe).sort();
/** 계획의 해시. 같은 변경이면 읽은 순서와 상관없이 같다. */
export function hashOf(steps) {
  const lines = changesOf(steps), hash = createHash('sha256').update(JSON.stringify(lines)).digest('hex').slice(0, 12);
  save('topic-plans', hash, lines);
  return hash;
}
/** 확인한 계획과 지금 계획이 다르면 달라진 항목을 알리고 멈춘다. 확인한 계획을 다른 컴퓨터에서 만들었으면 지금 계획을 모두 보인다. */
function sameAs(reviewed, steps) {
  const now = hashOf(steps);
  if (now === reviewed) return;
  const lines = changesOf(steps), before = load('topic-plans', reviewed), list = (title, items) => (items.length ? `\n${title}:\n${items.map((l) => `  ${l}`).join('\n')}` : '');
  const differing = before ? `${list('New since the reviewed plan', lines.filter((l) => !before.includes(l)))}${list('No longer in the plan', before.filter((l) => !lines.includes(l)))}`
    : `\nThe reviewed plan is not saved on this computer, so the differing items are not known.${list('Changes in the current plan', lines) || ' The current plan has no changes.'}`;
  fail(`The plan is not ${reviewed} any more, so nothing was applied. Review the current plan with ojak topics, then apply it with --plan ${now}.${differing}`, undefined, 'CONFLICT');
}

const acl = (text) => {
  const [service, type, name, op] = text.split(' ');
  return { principal: `User:${service}`, host: '*', permissionType: AclPermissionTypes.ALLOW, operation: Op[op], resourceType: Type[type], resourceName: name, resourcePatternType: ResourcePatternTypes.LITERAL };
};
/** 토픽은 만들고 바꾸기만 한다. 지우면 메시지를 되돌릴 수 없으므로 사람이 한다. 권한 회수도 실행 중인 서비스를 멈출 수 있어 revoke를 켰을 때만 한다. plan을 주면 다시 계산한 계획의 해시가 그 값일 때만 적용한다. */
export const apply = (catalog, options) => withAdmin((admin, connection) => applyWith(admin, catalog, { ...options, ...connection }));
export async function applyWith(admin, catalog, { revoke = false, plan: reviewed, authenticated } = {}) {
  if (catalog.stale) throw Object.assign(new Error('The registry cannot be reached, so saved contracts were read. Topics and grants are not changed from old contracts'), { expected: true });
  const steps = await planWith(admin, catalog, { authenticated }), of = (kind) => steps.filter((s) => s.kind === kind);
  if (reviewed) sameAs(reviewed, steps);
  const errors = of('error');
  if (errors.length) throw Object.assign(new Error(errors.map((e) => e.text).join('\n')), { expected: true });
  const entries = (config) => Object.entries(config).map(([name, value]) => ({ name, value }));
  if (of('create').length) await admin.createTopics({ waitForLeaders: true, topics: of('create').map(({ topic: t }) => ({ topic: t.name, numPartitions: t.partitions, replicationFactor: t.replicas, configEntries: entries(t.config) })) });
  if (of('partitions').length) await admin.createPartitions({ topicPartitions: of('partitions').map(({ topic: t }) => ({ topic: t.name, count: t.partitions })) });
  if (of('config').length) await admin.alterConfigs({ validateOnly: false, resources: of('config').map(({ topic: t, others }) => ({ type: ConfigResourceTypes.TOPIC, name: t.name, configEntries: entries({ ...Object.fromEntries(others.map((c) => [c.key, c.value])), ...t.config }) })) });
  if (of('grant').length) await admin.createAcls({ acl: of('grant').map((s) => acl(s.acl)) });
  if (revoke && of('revoke').length) await admin.deleteAcls({ filters: of('revoke').map((s) => acl(s.acl)) });
  return steps;
}
