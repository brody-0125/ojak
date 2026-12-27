// 스펙에 적지 않은 토픽 설정을 토픽 이름과 policy.yaml의 공통값으로 채운다. 다른 코드는 채운 값만 읽는다.
import { fail } from '../fail.js';
import { unreadable } from '../text.js';
import { eventSchema } from '../compatibility/compat.js';
import { isDeadLetter } from '../names.js';
import { policy } from '../policy.js';
import { highest, privacyLevel } from '../privacy.js';

const DAY = 86_400_000;

export function fillTopics(topics, byId) {
  const list = [...topics.values()], events = list.filter((t) => byId.has(t.address));
  for (const t of events) {
    const c = byId.get(t.address);
    try { t.privacy = privacyLevel(eventSchema(c)); } catch (e) { fail(unreadable(`specs/${c.file}`, c.content, undefined, `Cannot read the schema: ${e.message}`)); }
  }
  // 실패 토픽에는 그 서비스가 구독하는 이벤트가 모두 들어갈 수 있다.
  for (const t of list.filter((x) => !x.privacy)) t.privacy = highest(isDeadLetter(t.address) ? events.filter((e) => e.subscribers.some((s) => s.service === t.owner)).map((e) => e.privacy) : []);
  for (const t of list) {
    const { topicConfiguration, ...own } = t.channel?.bindings?.kafka ?? {}, { deadLetter, partitions, replicas } = policy.delivery, dead = isDeadLetter(t.address);
    const days = dead ? deadLetter.days : Math.min(policy.retention.default, policy.retention.max[t.privacy]);
    t.key = t.message?.bindings?.kafka?.key?.description;
    t.kafka = { partitions: own.partitions ?? (dead ? deadLetter.partitions : partitions.default), replicas: own.replicas ?? replicas,
      config: { 'cleanup.policy': ['delete'], 'retention.ms': days * DAY, 'compression.type': 'none', ...topicConfiguration } };
  }
}
/** 빠진 헤더 선언, 메시지 사본, 토픽 설정까지 넣은 문서. AsyncAPI를 그대로 보여 주는 도구에 준다. */
export function fillAsyncapi(catalog, doc) {
  const full = structuredClone(doc), headers = { type: 'object', required: policy.delivery.headers, properties: Object.fromEntries(policy.delivery.headers.map((h) => [h, { type: 'string' }])) };
  full.components = { ...full.components, messages: { ...full.components?.messages } };
  for (const channel of Object.values(full.channels)) {
    const topic = catalog.topics.get(channel.address);
    if (!topic?.message) continue;
    const [name] = Object.keys(topic.channel.messages), { config, ...kafka } = topic.kafka;
    channel.description ??= topic.purpose;
    channel.messages ??= { [name]: { $ref: `#/components/messages/${name}` } };
    channel.bindings = { kafka: { ...kafka, topicConfiguration: config, bindingVersion: '0.5.0' } };
    full.components.messages[name] = { headers, ...topic.message };
  }
  return full;
}
