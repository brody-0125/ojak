// 시나리오가 함께 쓰는 도구. HTTP 응답은 OpenAPI로, 이벤트는 JSON Schema와 Protobuf로 검사한다.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { Kafka, logLevel, Partitioners } from 'kafkajs';
import protobuf from 'protobufjs';
import { parse } from 'yaml';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SPECS = `${ROOT}specs`;
const PORT = { 'storefront-bff': 8080, display: 8081, order: 8082, payment: 8083, wms: 8084, inventory: 8085, shipping: 8086, promotion: 8095, point: 8097, claim: 8098, settlement: 8100 };
const host = (service) => process.env[`${service.toUpperCase().replaceAll('-', '_')}_HOST`] ?? `http://localhost:${PORT[service]}`;

// 고객과 단말은 게이트웨이로 들어오고, 서비스 키로 부르는 호출은 서비스로 바로 간다.
const GATEWAY = process.env.GATEWAY_HOST ?? 'http://localhost:8000';
const EDGE = { 'storefront-bff': `${GATEWAY}/storefront`, wms: `${GATEWAY}/wms`, display: `${GATEWAY}/display` };
const address = (service, { caller, direct }) => (caller || direct ? host(service) : EDGE[service] ?? host(service));

const makeAjv = (Type) => { const a = new Type({ strict: false, allErrors: true }); addFormats(a); a.addFormat('int32', true); a.addFormat('int64', true); return a; };
const jsonAjv = makeAjv(Ajv);

const specs = {};
function spec(service) {
  return specs[service] ??= (() => {
    const document = parse(readFileSync(`${SPECS}/openapi/${service}.yaml`, 'utf8'));
    const ajv = makeAjv(document.openapi.startsWith('3.1') ? Ajv2020 : Ajv);
    ajv.addSchema({ $id: service, components: document.components });
    const operations = Object.entries(document.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({
      method: method.toUpperCase(), pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`), op,
    }))).sort((a, b) => a.pattern.source.split('[^/]+').length - b.pattern.source.split('[^/]+').length);
    return { ajv, operations };
  })();
}

/** 스펙에 없는 상태 코드나 구조로 답하면 실패한다. */
function check(service, method, path, status, body) {
  const { ajv, operations } = spec(service);
  const found = operations.find((o) => o.method === method && o.pattern.test(path.split('?')[0]));
  if (!found) throw new Error(`스펙에 없는 API: ${service} ${method} ${path}`);
  const response = found.op.responses[status];
  if (!response) throw new Error(`스펙에 없는 응답: ${service} ${method} ${path} ${status} ${JSON.stringify(body)}`);
  const schema = Object.values(response.content ?? {})[0]?.schema;
  if (!schema) { if (body !== undefined) throw new Error(`본문이 없어야 함: ${service} ${method} ${path}`); return; }
  const validate = ajv.compile(schema.$ref ? { $ref: `${service}${schema.$ref}` } : schema);
  if (!validate(body)) throw new Error(`스펙과 다른 응답: ${service} ${method} ${path} ${status} ${ajv.errorsText(validate.errors)} ${JSON.stringify(body)}`);
}

/** options: caller(서비스 키), member, token(고객 JWT), device(단말 토큰), key(멱등 키), trace(추적 번호), body, unchecked(스펙과 비교하지 않음), direct(게이트웨이를 거치지 않음) */
export async function call(service, method, path, options = {}) {
  const headers = {};
  if (options.caller) headers['x-service-key'] = `temp-${options.caller}-key`;
  if (options.member) headers['x-member-id'] = options.member;
  if (options.token ?? options.device) headers.authorization = `Bearer ${options.token ?? options.device}`;
  if (options.key !== null && method === 'POST') headers['idempotency-key'] = options.key ?? randomUUID();
  if (options.trace) headers.traceparent = `00-${options.trace}-${randomBytes(8).toString('hex')}-01`;
  if (options.body) headers['content-type'] = 'application/json';
  const response = await fetch(`${address(service, options)}/api/v1${path}`, { method, headers, body: options.body && JSON.stringify(options.body) });
  const text = await response.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!options.unchecked) check(options.as ?? service, method, path, response.status, body);
  return { status: response.status, body };
}

export async function graphql(queryId, variables, caller) {
  const response = await fetch(`${address('display', { caller })}/graphql`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(caller && { 'x-service-key': `temp-${caller}-key` }) }, body: JSON.stringify({ queryId, variables }),
  });
  return response.json();
}

/** 고객이 브라우저로 로그인하는 과정(authorization code와 PKCE)을 그대로 따라 액세스 토큰을 받는다. 비밀번호는 인증 서버의 로그인 화면에만 보낸다. */
export async function login(email, password) {
  const base = `${process.env.AUTH_URL ?? 'http://localhost:8180'}/realms/commerce/protocol/openid-connect`, client = { client_id: 'storefront-web', redirect_uri: 'http://localhost:5173/signed-in' };
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await fetch(`${base}/auth?${new URLSearchParams({ ...client, response_type: 'code', scope: 'openid', code_challenge: challenge, code_challenge_method: 'S256' })}`);
  const action = /action="([^"]+)"/.exec(await page.text())?.[1].replaceAll('&amp;', '&');
  if (!action) throw new Error(`로그인 화면을 열지 못했습니다: ${page.status}`);
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const back = await fetch(action, { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams({ username: email, password }) });
  const code = back.headers.get('location') && new URL(back.headers.get('location')).searchParams.get('code');
  if (!code) throw new Error(`로그인하지 못했습니다: ${email} ${back.status}`);
  const reply = await fetch(`${base}/token`, { method: 'POST', body: new URLSearchParams({ ...client, grant_type: 'authorization_code', code, code_verifier: verifier }) });
  return (await reply.json()).access_token;
}

export const newTrace = () => randomBytes(16).toString('hex');

export async function eventually(what, probe, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try { last = await probe(); if (last) return last; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`시간 초과: ${what} (마지막: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
}

const { KAFKA_BROKERS = 'localhost:9092', KAFKA_SASL_MECHANISM: mechanism = 'plain', KAFKA_CA_FILE } = process.env;
const kafkaAs = (user) => new Kafka({
  clientId: 'e2e', brokers: KAFKA_BROKERS.split(','), logLevel: logLevel.NOTHING, sasl: mechanism === 'none' ? undefined : { mechanism, username: user, password: `temp-${user}-kafka` },
  ssl: KAFKA_CA_FILE ? { ca: [readFileSync(KAFKA_CA_FILE, 'utf8')] } : process.env.KAFKA_SSL === 'true',
});

/** 모의 PG를 직접 호출한다. */
export async function pg(path, body, key = randomUUID()) {
  const response = await fetch(`${process.env.PG_HOST ?? 'http://localhost:8090'}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) });
  return response.json();
}

/** 구현하지 않은 catalog와 member를 대신하거나 잘못된 이벤트를 만들 때, 토픽을 소유한 서비스의 계정으로 발행한다. */
export async function publish(topic, key, body, id = randomUUID()) {
  const owner = topic.split('.')[1], producer = kafkaAs(owner).producer();
  validateEvent(topic, Buffer.from(JSON.stringify(body)));
  await producer.connect();
  await producer.send({ topic, messages: [{ key, value: JSON.stringify(body), headers: { ce_id: id, ce_type: topic, ce_source: owner, ce_time: new Date().toISOString(), traceparent: `00-${newTrace()}-${randomBytes(8).toString('hex')}-01` } }] });
  await producer.disconnect();
  return id;
}

const protoRoot = new protobuf.Root();
protoRoot.resolvePath = (_, target) => (target.startsWith('google/') ? target : `${SPECS}/proto/${target.replace(`${SPECS}/proto/`, '')}`);
protoRoot.loadSync(readdirSync(`${SPECS}/proto/commerce/wms/v1`).map((f) => `commerce/wms/v1/${f}`));

const validators = {};
function validateEvent(topic, value) {
  const name = topic.replace('commerce.', '');
  if (name.startsWith('wms.')) {
    const type = name.slice(4, -3).split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
    const message = protoRoot.lookupType(`commerce.wms.v1.${type}`);
    return message.toObject(message.decode(value), { enums: String, longs: Number, defaults: true });
  }
  const validate = validators[name] ??= jsonAjv.compile(JSON.parse(readFileSync(`${SPECS}/json-schema/${name}.schema.json`, 'utf8')));
  const body = JSON.parse(value);
  if (!validate(body)) throw new Error(`스키마와 다른 이벤트: ${topic} ${jsonAjv.errorsText(validate.errors)} ${value}`);
  return body;
}

/** 지금부터 발행되는 모든 이벤트를 모으고 검사한다. */
export async function recordEvents() {
  const kafka = kafkaAs('admin'), admin = kafka.admin();
  await admin.connect();
  const topics = (await admin.listTopics()).filter((t) => t.startsWith('commerce.'));
  const partitions = new Map((await admin.fetchTopicMetadata({ topics })).topics.map((t) => [t.name, t.partitions])), choose = Partitioners.DefaultPartitioner();
  await admin.disconnect();
  const consumer = kafka.consumer({ groupId: `e2e-${randomUUID()}` });
  const events = [], problems = [], deadLetters = [];
  await consumer.connect();
  await consumer.subscribe({ topics, fromBeginning: false });
  consumer.on(consumer.events.CRASH, (e) => problems.push(`이벤트 수신 중단: ${e.payload.error.message}`));
  const joined = new Promise((resolve) => consumer.on(consumer.events.GROUP_JOIN, resolve));
  await consumer.run({ eachMessage: async ({ topic, partition, message }) => {
    const headers = Object.fromEntries(Object.entries(message.headers).map(([k, v]) => [k, v?.toString()]));
    if (topic.includes('dead-letter')) return void deadLetters.push({ topic, key: message.key?.toString(), id: headers.ce_id });
    try {
      for (const h of ['ce_id', 'ce_type', 'ce_source', 'ce_time']) if (!headers[h]) throw new Error(`헤더 없음: ${topic} ${h}`);
      const trace = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/.exec(headers.traceparent ?? '')?.[1];
      if (!trace) throw new Error(`traceparent가 없거나 잘못됨: ${topic} ${headers.traceparent}`);
      // 발행 서비스의 언어가 달라도 같은 키는 같은 파티션으로 가야 한다. 기준은 Java 클라이언트와 같은 murmur2다.
      const expected = choose({ topic, partitionMetadata: partitions.get(topic), message });
      if (partition !== expected) throw new Error(`키의 파티션이 다름: ${topic} ${headers.ce_source}가 ${expected}번이 아닌 ${partition}번으로 보냄`);
      events.push({ topic, trace, name: topic.slice('commerce.'.length).replace(/\.v1$/, ''), key: message.key?.toString(), id: headers.ce_id, body: validateEvent(topic, message.value) });
    } catch (e) { problems.push(e.message); }
  } });
  await joined;
  await new Promise((r) => setTimeout(r, 1000));
  return {
    problems, events, deadLetters,
    of: (name, key) => events.filter((e) => e.name === name && (key === undefined || e.key === key)),
    stop: () => consumer.disconnect(),
  };
}

/** 러스트 단말을 실행하고 출력을 돌려준다. */
export function terminal(args, input) {
  const binary = process.env.TERMINAL_BIN ?? `${ROOT}terminal/target/debug/terminal`;
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['--queue', `/tmp/terminal-${randomUUID()}.jsonl`, ...args], { env: { ...process.env, WMS_URL: `${EDGE.wms}/api/v1` } });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(output) : reject(new Error(`단말 종료 ${code}: ${output}`))));
    child.stdin.end(input ?? '');
  });
}

/** 단말 하나는 작업자 한 명이 쓴다. 두 작업자가 함께 일하는 상황에서는 단말을 다르게 준다. */
export async function deviceToken(worker, deviceId = 'pda-99') {
  return (await call('wms', 'POST', '/device-sessions', { key: null, body: { deviceId, deviceKey: `temp-${deviceId}`, workerBadge: worker } })).body.token;
}
