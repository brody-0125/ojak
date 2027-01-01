// AsyncAPI와 스키마에 적힌 소유자, 목적, 등급, 최신성을 Apicurio의 데이터 계약(ODCS v3.1을 바탕으로 한 형식)으로 옮겨 레지스트리에 등록하고, 실제 메시지를 계약에 견준다.
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import protobuf from 'protobufjs';
import { randomUUID } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { parseJsonNumbers } from './specs.js';
import { eventSchema, mainMessage, resolve } from './compatibility/compat.js';
import { connect, withAdmin } from './kafka.js';
import { policy } from './policy.js';
import { privacyFields, privacyLevel } from './privacy.js';
import { createDataContract, dataContractText, GROUP, latest, updateDataContract } from './registry.js';

const CLASSIFICATION = { none: 'internal', indirect: 'confidential', direct: 'restricted' };
const eventTopics = (catalog) => [...catalog.topics.values()].filter((t) => catalog.byId.has(t.address));

export async function dataContract(catalog, topic, schemaVersion) {
  const contract = catalog.byId.get(topic.address), schema = eventSchema(contract), fields = privacyFields(schema);
  return {
    apiVersion: 'v3.1.0', kind: 'DataContract', id: `${topic.address}-contract`,
    info: { title: topic.address, version: '1.0.0', description: topic.purpose, status: 'active', dataClassification: CLASSIFICATION[privacyLevel(schema)] },
    team: { name: topic.team, domain: topic.owner },
    schemas: [{ name: topic.address, type: contract.type === 'PROTOBUF' ? 'protobuf' : 'json', location: `${GROUP}/${topic.address}:${schemaVersion}`,
      fields: Object.fromEntries(fields.filter((f) => f.level !== 'none').map((f) => [f.path, { pii: true, tags: ['PII', f.level === 'direct' ? 'PII_DIRECT' : 'PII_INDIRECT'] }])) }],
    quality: { completeness: (schema.required ?? []).map((field) => ({ field, threshold: 1 })), freshness: { maxStaleness: policy.delivery.freshness } },
  };
}

/** 내용이 같으면 새 버전을 만들지 않는다. */
export async function publishDataContracts(catalog) {
  const result = { created: 0, updated: 0, unchanged: 0 };
  for (const topic of eventTopics(catalog)) {
    const doc = await dataContract(catalog, topic, await latest(topic.address));
    const found = await dataContractText(doc.id), old = typeof found === 'string' ? parse(found) : found;
    if (!old) { await createDataContract(stringify(doc)); result.created++; continue; }
    const [major, minor] = old.info.version.split('.').map(Number);
    if (stringify({ ...old, info: { ...old.info, version: '' } }) === stringify({ ...doc, info: { ...doc.info, version: '' } })) { result.unchanged++; continue; }
    doc.info.version = `${major}.${minor + 1}.0`;
    await updateDataContract(doc.id, stringify(doc));
    result.updated++;
  }
  return result;
}

const LOOKS_PERSONAL = [['an email address', /[\w.+-]+@[\w-]+\.[a-z]{2,}/i], ['a phone number', /(?<!\d)01[016789]-?\d{3,4}-?\d{4}(?!\d)/], ['a resident registration number', /(?<!\d)\d{6}-[1-4]\d{6}(?!\d)/]];
const leaves = (value, path = '') => (Array.isArray(value) ? value.flatMap((v) => leaves(v, `${path}[]`))
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k)) : [[path, value]]);

/** 표시한 필드와 그 안의 값에 맞는 정규식. privacyFields의 {}는 이름을 정하지 않은 필드, []는 배열의 항목이다. */
const inside = (path) => new RegExp(`^${path.split('{}').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\.?[^.[\\]]+')}(?:[.[]|$)`);

/** 메시지 하나를 읽고 구조와 개인정보 표시를 확인하는 함수를 만든다. */
export function messageChecker(contract) {
  const json = contract.type === 'JSON' && parseJsonNumbers(contract.content);
  const schema = json ? resolve(json.value, json.value) : eventSchema(contract);
  const marked = privacyFields(schema).filter((f) => f.level !== 'none').map((f) => inside(f.path));
  let read;
  if (contract.type === 'PROTOBUF') {
    const { root, package: name } = protobuf.parse(contract.content, { keepCase: true });
    root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
    const type = mainMessage(root, name);
    read = (value) => { const m = type.decode(value); return [type.toObject(m, { enums: String, longs: String }), null]; };
  } else {
    const ajv = new Ajv({ strict: false, allErrors: true });
    addFormats(ajv);
    const validate = json.rounded ? null : ajv.compile(schema);
    read = (value) => {
      const { value: body, rounded } = parseJsonNumbers(value);
      // Keep checking unmarked personal data even when no numeric verdict is possible.
      if (!validate) return [body, 'uses unsupported JSON number precision in the event schema'];
      if (rounded) return [body, 'uses unsupported JSON number precision in the event body'];
      return [body, validate(body) ? null : `differs from the schema: ${ajv.errorsText(validate.errors)}`];
    };
  }
  return (value) => {
    if (!value) return ['the body is empty'];
    let body, error;
    try { [body, error] = read(value); } catch (e) { return [`cannot read the body: ${e.message}`]; }
    const problems = error ? [error] : [];
    for (const [path, leaf] of leaves(body)) {
      if (typeof leaf !== 'string' || marked.some((m) => m.test(path))) continue;
      for (const [name, pattern] of LOOKS_PERSONAL) if (pattern.test(leaf)) problems.push(`a field that is not marked holds a value like ${name}: ${path}`); // 값은 출력하지 않는다.
    }
    return problems;
  };
}

const seconds = (duration) => { const [, h = 0, m = 0, s = 0] = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(duration); return h * 3600 + m * 60 + Number(s); };

/** 토픽마다 파티션 끝에서 최근 메시지를 읽는다. 소비자 그룹의 위치는 저장하지 않는다. */
export async function checkMessages(catalog, { sample = 200 } = {}) {
  const topics = eventTopics(catalog), ends = new Map(), report = new Map(topics.map((t) => [t.address, { address: t.address, owner: t.owner, checked: 0, problems: new Map(), slowest: 0, limit: seconds(policy.delivery.freshness) }]));
  await withAdmin(async (admin) => {
    // 신청만 하고 아직 만들지 않은 토픽은 메시지가 없는 토픽으로 본다.
    const existing = new Set(await admin.listTopics());
    await Promise.all(topics.filter((t) => existing.has(t.address)).map(async (t) => {
      for (const p of await admin.fetchTopicOffsets(t.address)) if (Number(p.high) > Number(p.low)) ends.set(`${t.address}/${p.partition}`, { topic: t.address, partition: p.partition, from: Math.max(Number(p.low), Number(p.high) - sample), to: Number(p.high) });
    }));
  });
  if (!ends.size) return [...report.values()];
  const checkers = new Map(topics.map((t) => [t.address, messageChecker(catalog.byId.get(t.address))]));
  const consumer = connect().consumer({ groupId: `ojak-data-${randomUUID()}` }), left = new Set(ends.keys());
  try {
    await consumer.connect();
    await consumer.subscribe({ topics: [...new Set([...ends.values()].map((e) => e.topic))], fromBeginning: true });
    await new Promise((done, failed) => {
      const stop = (message) => failed(Object.assign(new Error(message), { expected: true }));
      const timer = setTimeout(() => stop(`Could not read all messages: ${[...left].join(', ')}`), 60_000);
      const read = (topic, partition, offset) => {
        const key = `${topic}/${partition}`;
        if (left.has(key) && Number(offset) >= ends.get(key).to - 1) left.delete(key);
        if (!left.size) { clearTimeout(timer); done(); }
      };
      // 트랜잭션의 끝 표시처럼 메시지로 오지 않는 위치가 파티션의 끝일 수 있어, 읽은 묶음의 마지막 위치도 본다.
      consumer.on(consumer.events.END_BATCH_PROCESS, ({ payload: p }) => read(p.topic, p.partition, p.lastOffset));
      consumer.on(consumer.events.CRASH, ({ payload: p }) => { if (!p.restart) { clearTimeout(timer); stop(`Could not read messages: ${p.error.message}`); } });
      consumer.run({ autoCommit: false, eachMessage: async ({ topic, partition, message }) => {
        const key = `${topic}/${partition}`, r = report.get(topic);
        if (!left.has(key) || Number(message.offset) >= ends.get(key).to) return;
        r.checked++;
        for (const p of checkers.get(topic)(message.value)) r.problems.set(p, (r.problems.get(p) ?? 0) + 1);
        const made = Date.parse(message.headers?.ce_time?.toString());
        if (Number.isNaN(made)) r.problems.set('the ce_time header is missing', (r.problems.get('the ce_time header is missing') ?? 0) + 1);
        else r.slowest = Math.max(r.slowest, (Number(message.timestamp) - made) / 1000);
        read(topic, partition, message.offset);
      } }).catch(failed);
      for (const e of ends.values()) consumer.seek({ topic: e.topic, partition: e.partition, offset: String(e.from) });
    });
  } finally { await consumer.disconnect(); }
  for (const r of report.values()) if (r.slowest > r.limit) r.problems.set(`published ${r.slowest.toFixed(0)} seconds after creation (promised ${r.limit} seconds)`, 1);
  return [...report.values()];
}
