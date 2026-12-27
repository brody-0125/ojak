// 이벤트 계약 시험. 정해진 시간 동안 토픽에 새로 들어온 메시지를 읽어 AsyncAPI의 payload 스키마와 맞는지 본다.
// 결과에는 메시지의 값을 남기지 않는다.
import { randomUUID } from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';
import { parse } from 'yaml';
import { resolve } from './events.js';
import { validate } from './tester.js';

const TIMEOUT = 10_000;
const MAX_MESSAGES = 100;

/** 토픽에 해당하는 API와 payload 스키마. 스펙에 없는 토픽은 빈 목록이다. */
export function channelSchemas(content, topic) {
  const doc = parse(content);
  return Object.entries(doc.operations ?? {}).flatMap(([name, operation]) => {
    const channel = resolve(doc, operation.channel);
    if (channel?.address !== topic) return [];
    const list = (operation.messages ?? Object.values(channel.messages ?? {})).map((m) => resolve(doc, m));
    return [{ name, components: doc.components, payloads: list.map((m) => m?.payload).filter(Boolean), formats: list.map((m) => m?.payload?.schemaFormat).filter(Boolean) }];
  });
}

/** 읽은 메시지. 시간이 지나거나 100개를 읽으면 끝난다. */
async function consume({ brokers, username, password }, topic, timeout) {
  const kafka = new Kafka({ clientId: 'seopdari', brokers: brokers.split(','), logLevel: logLevel.NOTHING, ...(username && { sasl: { mechanism: 'plain', username, password } }) });
  const consumer = kafka.consumer({ groupId: `seopdari-test-${randomUUID()}`, allowAutoTopicCreation: false });
  const values = [];
  try {
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: false });
    let full;
    const enough = new Promise((done) => { full = done; });
    const joined = new Promise((done) => consumer.on(consumer.events.GROUP_JOIN, done));
    await consumer.run({ eachMessage: async ({ message }) => { if (values.push(message.value?.toString() ?? '') >= MAX_MESSAGES) full(); } });
    await joined;
    await Promise.race([enough, new Promise((done) => setTimeout(done, timeout))]);
  } finally {
    await consumer.disconnect().catch(() => {});
  }
  return values.slice(0, MAX_MESSAGES);
}

export async function problemsOf({ payloads, formats, components }, text) {
  if (formats.length || !payloads.length) return ['Only JSON Schema payloads can be tested'];
  let body;
  try { body = JSON.parse(text); } catch { return ['A message is not valid JSON']; }
  return validate({ openapi: '3.0', components }, payloads.length > 1 ? { anyOf: payloads } : payloads[0], body);
}

export async function runEventTest(connection, content, topic, { timeout = TIMEOUT } = {}) {
  const schemas = channelSchemas(content, topic);
  const values = await consume(connection, topic, Math.min(timeout, TIMEOUT));
  const cases = [];
  for (const schema of schemas) {
    const found = new Set(values.length ? [] : ['No message arrived on the topic while the test was running']);
    for (const text of values) for (const problem of await problemsOf(schema, text)) found.add(problem);
    cases.push({ operationName: schema.name, success: !found.size, testStepResults: (found.size ? [...found].slice(0, 20) : ['']).map((message) => ({ success: !found.size, message })) });
  }
  return { success: cases.length > 0 && cases.every((c) => c.success), testCaseResults: cases };
}
