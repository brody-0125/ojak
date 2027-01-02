// 스펙에 적지 않은 토픽 설정을 토픽 이름과 policy.yaml의 공통값으로 채운다. 다른 코드는 채운 값만 읽는다.
import { fail } from '../fail.js';
import { unreadable } from '../text.js';
import { eventSchema } from '../compatibility/compat.js';
import { pointed } from '../contracts/openapi.js';
import { isDeadLetter } from '../names.js';
import { policy } from '../policy.js';
import { highest, privacyLevel } from '../privacy.js';

const DAY = 86_400_000;

// Kafka CreateTopics uses signed INT32 for partitions and signed INT16 for replicas.
export function topicCountProblems({ partitions, replicas }) {
  const problems = [];
  for (const [key, value, max] of [['partitions', partitions, 2147483647], ['replicas', replicas, 32767]]) {
    if (!Number.isInteger(value) || value < 1) problems.push({ key, message: `${key} must be a whole number: ${value}` });
    else if (value > max) problems.push({ key, message: `${key} must not exceed ${max}: ${value}` });
  }
  return problems;
}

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
  const channels = Object.values(full.channels).map((channel) => ({ channel, topic: catalog.topics.get(channel.address) })).filter(({ topic }) => topic?.message);
  const aliases = Map.groupBy(channels.filter(({ channel }) => !channel.messages), ({ topic }) => Object.keys(topic.channel.messages)[0]);
  const messages = new Map(Object.entries(full.components.messages));
  for (const { channel, topic } of channels) {
    const [name] = Object.keys(topic.channel.messages), { config, ...kafka } = topic.kafka;
    channel.description ??= topic.purpose;
    channel.bindings = { kafka: { ...kafka, topicConfiguration: config, bindingVersion: '0.5.0' } };
    if (channel.messages) {
      // Enrich the referenced local component, not the channel's message identifier.
      const message = pointed(full, Object.values(channel.messages)[0].$ref);
      if (message && !Object.hasOwn(message, 'headers')) message.headers = headers;
      continue;
    }
    // Use the topic address when independent producers reuse an alias or it is
    // already occupied by an authored component. Reserve other imported aliases.
    let component = name;
    if (aliases.get(name).length > 1 || messages.has(name)) {
      component = topic.address;
      for (let suffix = 2; messages.has(component) || aliases.has(component); suffix++) component = `${topic.address}-${suffix}`;
    }
    // Component keys are JSON Pointer segments, while channel identifiers are local.
    const ref = encodeURIComponent(component.replaceAll('~', '~0').replaceAll('/', '~1'));
    channel.messages = { [name]: { $ref: `#/components/messages/${ref}` } };
    messages.set(component, { headers, ...topic.message });
  }
  full.components.messages = Object.fromEntries(messages);
  return full;
}
