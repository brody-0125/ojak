// 이벤트 모의. AsyncAPI의 메시지 예시를 Kafka에 보낸다. 간격은 3초이고 API마다 바꿀 수 있다. 토픽 이름은 <API 이름>-<버전>-<operation>이다.
import { Kafka, logLevel } from 'kafkajs';
import { parse } from 'yaml';
import { renderText, render } from './template.js';

export const resolve = (doc, node) => {
  for (let i = 0; node?.$ref && i < 10; i++) node = node.$ref.split('/').slice(1).reduce((n, k) => n?.[k.replaceAll('~1', '/').replaceAll('~0', '~')], doc);
  return node;
};

/** 보낼 메시지의 목록. */
export function messages({ title, version, content }) {
  const doc = parse(content);
  const prefix = `${title.replace(/[ -]/g, '')}-${version.replaceAll(' ', '')}`;
  return Object.entries(doc.operations ?? {}).flatMap(([name, operation]) => {
    if (!operation || typeof operation !== 'object') throw new Error(`operation ${name} is empty`);
    const channel = resolve(doc, operation.channel);
    const list = operation.messages ?? Object.values(channel?.messages ?? {});
    // 발행 간격(초)
    const frequency = Number(operation['x-mock-frequency']);
    return list.flatMap((m) => (resolve(doc, m)?.examples ?? []).filter((e) => e.payload !== undefined).map((e) => ({
      topic: `${prefix}-${name.replaceAll('/', '-')}`,
      every: frequency >= 1 ? Math.min(frequency, 3600) * 1000 : undefined,
      payload: e.payload,
      headers: Object.fromEntries(Object.entries(e.headers ?? {}).map(([k, v]) => [k, String(v)])),
    })));
  });
}

export function eventMock(store, { brokers, username, password, interval }) {
  if (!brokers) return;
  const kafka = new Kafka({ clientId: 'seopdari', brokers: brokers.split(','), logLevel: logLevel.NOTHING, ...(username && { sasl: { mechanism: 'plain', username, password } }) });
  const producer = kafka.producer({ allowAutoTopicCreation: false }), admin = kafka.admin();
  const made = new Set();
  let connected = false;
  const failed = new Set();
  /** 토픽마다 다음에 발행할 시각 */
  const due = new Map();
  const publish = async () => {
    try {
      if (!connected) { await Promise.all([producer.connect(), admin.connect()]); connected = true; }
      // 하나가 틀려도 나머지는 발행한다.
      const all = (await store.artifacts('event')).flatMap((artifact) => {
        try { return messages(artifact); } catch (e) { console.error(`Could not read the events of ${artifact.id}: ${e.message}`); return []; }
      });
      // 모의 토픽은 이름이 실제 토픽과 겹치지 않아 여기서 만든다. 메시지는 10분만 남긴다.
      const missing = [...new Set(all.map((m) => m.topic))].filter((topic) => !made.has(topic));
      for (const topic of missing) {
        await admin.createTopics({ topics: [{ topic, configEntries: [{ name: 'retention.ms', value: '600000' }] }] })
          .then(() => made.add(topic), (e) => { if (!failed.has(topic)) console.error(`Could not create ${topic}: ${e.errors?.[0]?.type ?? e.message}`); failed.add(topic); });
      }
      const now = Date.now(), ready = all.filter((m) => made.has(m.topic) && (due.get(m.topic) ?? 0) <= now);
      for (const m of ready) due.set(m.topic, now + (m.every ?? interval));
      for (const { topic, payload, headers } of ready) {
        // {{ uuid() }} 같은 값은 보낼 때마다 새로 만든다.
        const value = typeof payload === 'string' ? renderText(payload) : JSON.stringify(render(payload));
        await producer.send({ topic, messages: [{ key: String(Date.now()), value, headers: render(headers) }] })
          // 토픽이 지워졌을 수 있다. 기록에서 빼면 다음 차례에 다시 만든다.
          .then(() => failed.delete(topic), (e) => { if (!failed.has(topic)) console.error(`Could not publish to ${topic}: ${e.message}`); failed.add(topic); made.delete(topic); });
      }
    } catch (e) {
      console.error(`Could not publish the mock events: ${e.message}`);
    }
    setTimeout(publish, Math.min(interval, 500));
  };
  publish();
}
