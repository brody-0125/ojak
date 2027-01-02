// GraphQL과 이벤트 모의의 예시. 인프라가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import kafkajs from 'kafkajs';
import { parse } from 'yaml';
import { eventMock, graphqlMock, mockReaders } from '../lib/mockexamples.js';
import { channelSchemas, problemsOf } from '../seopdari/event-test.js';
import { messages } from '../seopdari/events.js';
import { contracts } from '../lib/specs.js';
import { mockAcls } from '../lib/mockacls.js';

const all = contracts();

test('GraphQL 예시는 Query와 Mutation의 필드마다 하나씩 만든다', () => {
  const mock = graphqlMock(all.find((c) => c.type === 'GRAPHQL'));
  const { operations } = parse(mock.examples);
  assert.deepEqual(Object.keys(operations), ['page', 'productPage', 'savePageDraft', 'publishPage']);
  assert.equal(operations.publishPage.default.response.body.data.publishPage.status, 'DRAFT');
});

test('이벤트 모의는 JSON 이벤트만 만들고 실제 토픽 이름을 쓰지 않는다', () => {
  const mocks = all.filter((c) => c.type === 'ASYNCAPI').map((c) => eventMock(c, all)).filter(Boolean);
  const topics = mocks.flatMap((m) => m.topics);
  assert.ok(topics.includes('orderevents-1.0.0-publishOrderConfirmed'));
  assert.ok(topics.every((t) => /^[a-z]+events-[\w.]+-\w+$/.test(t)), topics.join());
  assert.equal(mocks.some((m) => m.service === 'wms'), false, 'Protobuf 이벤트는 뺀다');
  const order = parse(mocks.find((m) => m.service === 'order').schema);
  assert.equal(typeof order.channels.publishOrderConfirmed.messages.OrderConfirmed.examples[0].payload.orderId, 'string');
});

test('only JSON messages produce mock topics and subscriptions', () => {
  const member = all.find((c) => c.artifactId === 'member-asyncapi');
  const registered = 'memberevents-1.0.0-publishMemberRegistered', withdrawn = 'memberevents-1.0.0-publishMemberWithdrawn';
  for (const [type, fallback, included] of [
    ['Application/JSON', 'application/avro', true], ['application/vendor+JSON; charset=utf-8', undefined, true],
    [undefined, 'APPLICATION/JSON', true], [undefined, undefined, true], [undefined, 'application/avro', false],
    ['multipart/mixed; boundary=json', 'application/json', false], ['application/json-seq', undefined, false], ['application/*+json', undefined, false],
  ]) {
    const header = fallback ? `defaultContentType: ${fallback}\n` : '';
    const content = header + member.content.replace('      contentType: application/json\n', type ? `      contentType: ${type}\n` : '');
    const spec = { ...member, content };
    assert.deepEqual(eventMock(spec, all).topics, included ? [registered, withdrawn] : [withdrawn], type);
    const readers = mockReaders(all.map((c) => c === member ? spec : c));
    assert.equal(readers.notification.includes(registered), included, type);
    assert.ok(readers.notification.includes(withdrawn));
  }
  const wms = all.find((c) => c.artifactId === 'wms-asyncapi');
  for (const field of ['', '      contentType: application/json\n']) {
    const content = wms.content.replace('      contentType: application/protobuf\n', field);
    assert.equal(eventMock({ ...wms, content }, all), undefined);
  }
});

test('서비스 계정은 자기가 구독하는 이벤트의 모의 토픽만 읽는다', () => {
  const spec = (owner, action, type = 'application/json') => ({ type: 'ASYNCAPI', owner, content: `asyncapi: 3.0.0
info: {title: ${owner}, version: 1.0.0}
channels: {c: {address: commerce.a.v1, messages: {M: {contentType: ${type}, payload: {type: object}}}}}
operations: {op: {action: ${action}, channel: {$ref: '#/channels/c'}}}` });
  assert.deepEqual(mockReaders([spec('a', 'send'), spec('b', 'receive'), spec('c', 'send', 'application/x-protobuf')]), { b: ['aevents-1.0.0-op'] });
  assert.deepEqual(mockReaders([spec('a', 'send', 'application/x-protobuf'), spec('b', 'receive')]), {});
});

test('모의 서버는 실제 토픽에 쓰지 못하고, 서비스는 모의 토픽을 읽기만 한다', () => {
  const { CREATE, WRITE, DESCRIBE } = kafkajs.AclOperationTypes, { LITERAL, PREFIXED } = kafkajs.ResourcePatternTypes;
  const acls = mockAcls(all), real = all.filter((c) => c.type === 'ASYNCAPI').flatMap((c) => Object.values(parse(c.content).channels ?? {}).map((x) => x.address));
  const writes = acls.filter((a) => [CREATE, WRITE].includes(a.operation));
  assert.ok(writes.length && writes.every((a) => a.principal === 'User:seopdari' && a.resourcePatternType === PREFIXED));
  assert.equal(real.some((topic) => writes.some((a) => topic.startsWith(a.resourceName))), false);
  for (const topic of real) assert.ok(acls.some((a) => a.principal === 'User:seopdari' && a.resourceName === topic && a.operation === DESCRIBE), topic);
  const services = acls.filter((a) => a.principal !== 'User:seopdari');
  assert.ok(services.length && services.every((a) => a.resourcePatternType === LITERAL && !real.includes(a.resourceName)));
});

test('이벤트 모의: 이벤트 계약 시험과 발행 간격에 필요한 것을 남긴다', async () => {
  const content = `asyncapi: 3.0.0
info: { title: t, version: 1.0.0 }
channels:
  made: { address: commerce.made.v1, messages: { Made: { $ref: '#/components/messages/Made' } } }
operations:
  publishMade: { action: send, x-mock-frequency: 10, channel: { $ref: '#/channels/made' } }
components:
  schemas: { Id: { type: string } }
  messages:
    Made:
      payload: { type: object, required: [id], properties: { id: { $ref: '#/components/schemas/Id' } } }
      examples: [{ name: one, payload: { id: A-1 } }]
`;
  const mock = eventMock({ owner: 'shop', content }, []);
  const [schema] = channelSchemas(mock.schema, 'commerce.made.v1');
  assert.deepEqual(await problemsOf(schema, '{"id":"x"}'), []);
  assert.notDeepEqual(await problemsOf(schema, '{}'), []);
  assert.deepEqual(messages({ title: mock.title, version: mock.version, content: mock.schema }).map((m) => [m.every, m.payload]), [[10_000, { id: 'A-1' }]]);
});
test('섶다리: 경로에 넣은 값의 /는 경로를 나누지 않고 응답에 그대로 들어간다', async () => {
  const { createApp } = await import('../seopdari/app.js');
  const value = { id: '{{request.path[1]}}' }, spec = { info: { title: 'x', version: '1' }, paths: { '/items/{id}': { get: { responses: { 200: { content: { 'application/json': { examples: { default: { value } } } } } } } } } };
  const server = createApp({ store: { mock: async () => ({ id: 'x:1', spec }) }, origins: [] }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const get = async (path) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/rest/x/1${path}`); return [r.status, r.status === 200 ? (await r.json()).id : undefined]; };
    assert.deepEqual(await get('/items/a%2Fb'), [200, 'a/b']);
    assert.deepEqual(await get('/items/%ED%95%9C'), [200, '한']);
    assert.deepEqual(await get('/items/a/b'), [404, undefined]);
  } finally { server.close(); }
});

test('mock HTTP requests use the effective operation-level required flag', async () => {
  const { withExamples } = await import('../lib/mockexamples.js');
  const { createApp } = await import('../seopdari/app.js');
  const response = { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object' } } } } };
  const shared = { name: 'limit', in: 'query', required: true, schema: { type: 'integer' }, example: 10 };
  const source = {
    openapi: '3.1.0', info: { title: 'parameter-test', version: '1' },
    paths: { '/items': { parameters: [shared], get: { operationId: 'getItems', parameters: [{ ...shared, required: false, example: 20 }], responses: response }, post: { operationId: 'postItems', responses: response } } },
  };
  const spec = withExamples(source);
  const server = createApp({ store: { mock: async () => ({ id: 'parameter-test:1', spec }) }, origins: [] }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/rest/parameter-test/1/items';
    const statuses = [];
    for (const [method, suffix] of [['GET', ''], ['GET', '?limit=20'], ['POST', ''], ['POST', '?limit=10']]) {
      const r = await fetch(base + suffix, { method });
      statuses.push(r.status);
      await r.text();
    }
    assert.deepEqual(statuses, [200, 200, 400, 200]);
  } finally { server.close(); }
});

// Each case uses the generated APIExamples document, not a hand-built response map.
const collisionSDL = (query = 'Query', mutation = 'Mutation') => `schema { query: ${query} mutation: ${mutation} }
type ${query} { status(code: Int): Int!, health: Boolean! }
type ${mutation} { status(code: Int): Boolean!, reset: Int! }`;
const getMock = (content = collisionSDL()) => graphqlMock({ owner: 'root-fixture', content });
const example = (value, code) => ({ ...(code === undefined ? {} : { request: { body: { variables: { code } } } }), response: { body: { data: { status: value } } } });

for (const [queryRoot, mutationRoot] of [['Query', 'Mutation'], ['ReadRoot', 'WriteRoot']]) {
  test(`GraphQL mock preserves same-named fields of ${queryRoot} and ${mutationRoot}`, async () => {
    const { answerGraphql } = await import('../seopdari/graphql.js');
    const mock = getMock(collisionSDL(queryRoot, mutationRoot)), { operations } = parse(mock.examples);
    const call = (query) => {
      const answer = answerGraphql({ content: mock.schema, examples: operations }, { query });
      return [answer.status, JSON.parse(answer.body).data];
    };
    assert.deepEqual([call('{ alias: status health }'), call('mutation { status reset }')], [[200, { alias: 1, health: true }], [200, { status: true, reset: 1 }]]);
    assert.deepEqual(Object.keys(operations), [`${queryRoot}.status`, 'health', `${mutationRoot}.status`, 'reset']);
  });
}

test('GraphQL selects default and argument-matched examples only within the current root', async () => {
  const { answerGraphql } = await import('../seopdari/graphql.js');
  const examples = { 'Query.status': { default: example(1), matched: example(42, 7) }, 'Mutation.status': { default: example(true), matched: example(false, 7) }, health: { default: { response: { body: { data: { health: false } } } } } };
  const call = (query, variables) => {
    const answer = answerGraphql({ content: collisionSDL(), examples }, { query, variables });
    return [answer.status, answer.status === 200 ? JSON.parse(answer.body).data : answer.body];
  };
  assert.deepEqual([call('{ status }'), call('mutation { status }'), call('query Q($code: Int) { alias: status(code: $code) }', { code: 7 }), call('mutation { status(code: 7) }'), call('{ status(code: 99) health }')], [[200, { status: 1 }], [200, { status: true }], [200, { alias: 42 }], [200, { status: false }], [200, { status: 1, health: false }]]);
});

test('GraphQL rejects ambiguous bare examples without falling back across roots', async () => {
  const { answerGraphql } = await import('../seopdari/graphql.js');
  const examples = { status: { default: example(true) }, 'Mutation.status': { default: example(false) }, health: { default: { response: { body: { data: { health: true } } } } } };
  const call = (query) => answerGraphql({ content: collisionSDL(), examples }, { query });
  const query = call('{ status }');
  assert.equal(query.status, 400);
  assert.match(query.body, /Query\.status/);
  assert.deepEqual(JSON.parse(call('mutation { status }').body).data, { status: false });
  assert.deepEqual(JSON.parse(call('{ health }').body).data, { health: true });
});

test('GraphQL supports both unique bare and explicit qualified authored keys', async () => {
  const { answerGraphql } = await import('../seopdari/graphql.js');
  const content = 'type Query { status: Int!, health: Boolean! }';
  const examples = { status: { default: example(4) }, 'Query.health': { default: { response: { body: { data: { health: true } } } } } };
  const result = answerGraphql({ content, examples }, { query: '{ alias: status health }' });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body).data, { alias: 4, health: true });
});

for (const [queryRoot, mutationRoot] of [['Query', 'Mutation'], ['ReadRoot', 'WriteRoot']]) {
  test(`GraphQL HTTP upload and mock serve ${queryRoot} and ${mutationRoot} independently`, async (t) => {
    const { createApp } = await import('../seopdari/app.js');
    const mock = getMock(collisionSDL(queryRoot, mutationRoot));
    let record;
    const store = {
      saveArtifact: async (value) => { record = { ...value, examples: {} }; },
      saveExamples: async ({ title, version, examples }) => { if (record?.title !== title || record?.version !== version) return false; record.examples = examples; return true; },
      artifact: async (title, version) => record?.title === title && record?.version === version ? record : undefined,
    };
    const server = createApp({ store, verify: async () => ({ roles: ['manager'], client: 'fixture' }), origins: [] });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); server.closeAllConnections(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [content, main] of [[mock.schema, true], [mock.examples, false]]) {
      const body = new FormData(); body.set('file', new Blob([content]), 'artifact');
      const r = await fetch(`${base}/api/artifact/upload?mainArtifact=${main}`, { method: 'POST', body });
      assert.equal(r.status, 201, await r.text());
    }
    const url = `${base}/graphql/${encodeURIComponent(mock.title)}/${mock.version}`;
    const query = await fetch(`${url}?query=${encodeURIComponent('{ alias: status health }')}`);
    const mutation = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'mutation { status reset }' }) });
    assert.deepEqual([query.status, await query.json(), mutation.status, await mutation.json()], [200, { data: { alias: 1, health: true } }, 200, { data: { status: true, reset: 1 } }]);
  });
}
