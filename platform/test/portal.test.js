// 포털의 데이터, 검색 규칙, catalog.yaml. 레지스트리 없이 저장소의 스펙으로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { workspace } from './support.js';
import { about, readAbout } from '../lib/about.js';
import { search } from '../lib/explore.js';
import { entry, matching } from '../lib/match.js';
import { portalData } from '../lib/portal.js';
import { policy } from '../lib/policy.js';
import { pointed } from '../lib/contracts/openapi.js';
import { eventSchema } from '../lib/compatibility/compat.js';
import { lint } from '../lib/lint.js';
import { changesBetween } from '../lib/history.js';
import { operationChanges } from '../lib/proposals.js';

let w, catalog, data;
before(() => { w = workspace(); catalog = w.catalog(); data = portalData(catalog, { about: about(fileURLToPath(new URL('../catalog.yaml', import.meta.url))) }); });
after(() => w.remove());
const first = (query) => { const [r] = search(catalog, { query }).results; return r && `${r.id} ${r.name}`; };

test('붙여 쓰거나 문장으로 적거나 뜻이 같은 낱말로 적어도 찾는다', () => {
  for (const query of ['주문 취소', '주문취소', '주문을 취소하고 싶어']) assert.equal(first(query), 'order-openapi cancelOrder', query);
  for (const query of ['배송지 조회', '주소 조회', '배송지를 조회']) assert.equal(first(query), 'member-openapi getAddress', query);
  assert.ok(search(catalog, { query: '후기' }).results.some((r) => r.name === 'getProductReviews'));
  assert.equal(search(catalog, { query: '없는낱말이다' }).total, 0);
});

test('요약이 검색어와 같은 항목이 맨 앞에 온다', () => {
  const { results } = search(catalog, { query: '재고 예약' });
  assert.ok(results.length > 1);
  assert.equal(results[0].summary, '재고 예약');
});

test('포털의 검색은 ojak search와 같은 항목을 같은 순서로 찾는다', () => {
  // 브라우저에서도 실행하므로 다른 파일을 가져오지 않아야 한다.
  assert.doesNotMatch(readFileSync(new URL('../lib/match.js', import.meta.url), 'utf8'), /^\s*import\b|\bimport\(|\brequire\(/m);
  const { items, synonyms } = data.search;
  // 서비스와 팀은 포털에서만 찾는다.
  const all = items.filter((x) => !['Service', 'Team'].includes(x.type)).map((item) => entry(item, () => `${item.fields.flat().join(' ').toLowerCase()} ${item.text}`));
  for (const query of ['', '주문 취소', '주문취소', '후기', '재고', 'address', 'averagerating', '결제 완료 이벤트', '이벤트', 'order event', '적립금 차감']) {
    const { found, partial } = matching(all, query, synonyms), cli = search(catalog, { query, limit: 10_000 });
    assert.deepEqual([found.map((x) => `${x.item.id} ${x.item.name}`), partial], [cli.results.map((r) => `${r.id} ${r.name}`), Boolean(cli.partial)], query);
  }
});

test('GraphQL 항목마다 부르는 서비스와 고른 필드를 적는다. 배포 기록에서 온 쿼리도 같다', () => {
  const page = (d) => d.graphql.find((q) => q.id === 'display.page'), names = (q) => q.users.map((u) => u.service).sort();
  assert.deepEqual([page(data).type, names(page(data))], ['query', ['app', 'web']]);
  assert.ok(page(data).users[0].fields.includes('sections[].heading'));
  assert.deepEqual(names(data.graphql.find((q) => q.id === 'display.publishPage')), ['backoffice']);
  // 다른 저장소의 서비스는 쿼리 파일의 경로가 아니라 내용을 배포 기록에 남긴다.
  const read = (p) => ({ ...p, queries: p.queries.map((q) => ({ ...q, files: q.files.map((f) => ({ file: f, text: readFileSync(`${catalog.root}/${f}`, 'utf8') })) })) });
  assert.deepEqual(page(portalData({ ...catalog, projects: catalog.projects.map(read) })), page(data));
});

test('catalog.yaml의 정보를 서비스에 붙이고, 등록되지 않은 서비스를 알린다', () => {
  const order = data.services.find((s) => s.id === 'order');
  assert.deepEqual([order.domain, typeof order.description, order.links], ['ordering', 'string', []]);
  assert.deepEqual(data.unknown, []);
  assert.deepEqual(portalData(catalog, { about: readAbout('services: { ghost: { description: x } }') }).unknown, ['ghost']);
});

test('catalog.yaml이 없거나 비어 있으면 빈 값을 쓰고, 잘못 적으면 위치를 알린다', () => {
  const empty = { editUrl: undefined, gitlabUrl: undefined, install: undefined, teams: {}, domains: {}, services: {}, synonyms: [] };
  assert.deepEqual([readAbout(''), about('/none/catalog.yaml')], [empty, empty]);
  for (const [content, message] of [
    ['service: {}', /unknown name: service\. Allowed names/], ['services: { order: { team: a } }', /services\.order has an unknown name: team/], ['services: { order: { domain: a } }', /not under domains: a/], ['services: { order: }', /services\.order must be/],
    ['services: { order: { links: [{ title: a, url: "javascript:alert(1)" }] } }', /starts with http/], ['editUrl: "javascript:alert(1)"', /editUrl must start with http/], ['domains: { a: { description: b } }', /domains\.a needs a title/],
    ['synonyms: [[one]]', /two or more single words/], ['synonyms: [[a b, c]]', /two or more single words/], ['services: []', /list of names/],
    ['services: { order: { contacts: a } }', /services\.order\.contacts must be a list of GitLab user names/], ['services: { order: { contacts: [a b] } }', /services\.order\.contacts must be/], ['teams: { t: { contacts: [a, a] } }', /teams\.t\.contacts has the same person twice/],
    ['gitlabUrl: gitlab', /gitlabUrl must start with http/], ['people: {}', /unknown name: people/],
  ]) assert.throws(() => readAbout(content), (e) => e.expected && message.test(e.message), content);
});

test('담당자는 서비스, 팀, 승인자의 순서로 찾고, GitLab 사용자 이름이나 이메일로 적는다', () => {
  const approval = { teams: { 주문팀: ['order-dev1', 'deploy-bot'], 결제팀: ['pay1'] }, bots: ['deploy-bot'] };
  const at = (text) => { const d = portalData(catalog, { about: readAbout(text), approval }); return { of: (id) => d.services.find((s) => s.id === id).contacts, team: d.teamInfo, unknown: d.unknown }; };
  const plain = at('');
  assert.deepEqual(plain.of('order'), [{ user: 'order-dev1', url: null }]);
  assert.deepEqual(plain.team.회원팀, { contacts: [], links: [] });
  const written = at('gitlabUrl: https://gitlab.example.com/\nteams: { 결제팀: { contacts: [kim, lee@example.com] }, 없는팀: {} }\nservices: { order: { contacts: [park] } }');
  const user = (name) => ({ user: name, url: `https://gitlab.example.com/${name}` });
  assert.deepEqual(written.of('order'), [user('park')]);
  assert.deepEqual(written.of('payment'), [user('kim'), { email: 'lee@example.com' }]);
  assert.deepEqual(written.team.주문팀.contacts, [user('order-dev1')]);
  assert.deepEqual(written.unknown, ['없는팀']);
});

test('앞 버전과 견주어 바뀐 필드와 호환되지 않는 변경을 찾는다', () => {
  const schema = (properties, required = []) => ({ type: 'JSON', content: JSON.stringify({ type: 'object', properties, required }) }), text = { type: 'string' };
  const event = changesBetween(schema({ id: text, gone: text, lines: { type: 'array', items: { type: 'object', properties: { sku: text } } } }, ['gone']), schema({ id: { type: 'integer' }, box: { type: 'object', properties: { a: text } }, lines: { type: 'array', items: { type: 'object', properties: { sku: text, count: text } } } }))[''];
  assert.equal(event.breaking, true);
  assert.deepEqual(event.details.map((d) => `${d.part} ${d.kind} ${d.path}`), ['body Added box', 'body Added lines[].count', 'body Changed id', 'body Removed gone']);
  assert.deepEqual(changesBetween(schema({ id: text }), schema({ id: text })), {});

  const op = (operationId, response, extra = {}) => ({ get: { operationId, summary: operationId, responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: response } } } } }, ...extra } });
  const spec = (paths) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', info: { title: 't', version: '1' }, paths }) });
  const changes = changesBetween(spec({ '/a': op('a', { x: text }), '/b': op('b', { x: text }), '/c': op('c', { x: text }), '/d': op('d', {}) }), spec({ '/a': op('a', { x: text, y: text }, { parameters: [{ name: 'page', in: 'query', required: true, schema: { type: 'integer' } }] }), '/b': op('b', { x: text }, { description: '새 설명' }), '/c': op('c', { x: text }), '/e': op('e', {}) }));
  assert.deepEqual(Object.keys(changes).sort(), ['a', 'b', 'e']);
  assert.deepEqual(changes.a, { kind: 'Changed', breaking: true, details: [{ part: 'parameter', kind: 'Added', path: 'page' }, { part: 'response', kind: 'Added', path: 'y' }] });
  assert.deepEqual([changes.b, changes.e], [{ kind: 'Changed', breaking: false, details: [] }, { kind: 'Added', breaking: false, details: [] }]);
});

test('스펙이 없는 서비스의 팀은 policy.yaml의 approval.services에서 찾는다', () => {
  const at = (services) => portalData(catalog, { approval: { teams: { 프론트팀: ['front-dev1'] }, services } }), team = (d, id) => d.services.find((s) => s.id === id).team;
  assert.equal(team(at({}), 'app'), undefined);
  assert.ok(at({}).gaps.some((g) => g.kind === 'serviceWithoutTeam' && g.id === 'app'));
  const given = at({ app: '프론트팀' });
  assert.deepEqual([team(given, 'app'), given.services.find((s) => s.id === 'app').contacts.length, team(given, 'order')], ['프론트팀', 1, team(at({}), 'order')]);
  assert.ok(!given.gaps.some((g) => g.kind === 'serviceWithoutTeam' && g.id === 'app'));
});

test('바뀐 필드는 설명과 허용 값처럼 바뀐 항목의 이전 값과 새 값을 함께 알려 준다', () => {
  const schema = (price, required = []) => ({ type: 'JSON', content: JSON.stringify({ type: 'object', properties: { price }, required }) });
  const changed = (before, after, required) => changesBetween(schema(before), schema(after, required))[''].details[0].values;
  assert.deepEqual(changed({ type: 'integer', description: '원' }, { type: 'integer', description: '센트' }), [{ name: 'description', before: '원', after: '센트' }]);
  assert.deepEqual(changed({ type: 'string', enum: ['A'] }, { type: 'string', enum: ['A', 'B'], default: 'A' }, ['price']), [{ name: 'enum', before: 'A', after: 'A, B' }, { name: 'required', before: 'false', after: 'true' }, { name: 'default', after: 'A' }]);
  assert.equal(changed({ type: 'string', description: 'a' }, { type: 'string', description: 'b'.repeat(500) })[0].after.length, 203, '긴 값은 줄인다');
  assert.equal(changed({ oneOf: [{ type: 'string' }, { type: 'integer' }] }, { oneOf: [{ type: 'string' }, { type: 'number' }] }), undefined, '여러 모양은 짝짓지 않는다');
});

test('제안에서 더하고 고치고 뺀 API를 찾는다. 참조하는 스키마가 바뀌어도 고친 것이다', () => {
  const spec = (paths, type) => JSON.stringify({ paths, components: { schemas: { Item: { type } } } });
  const op = (operationId, schema = { type: 'string' }) => ({ get: { operationId, summary: `${operationId} summary`, responses: { 200: { content: { 'application/json': { schema } } } } } });
  const item = { $ref: '#/components/schemas/Item' };
  const changes = operationChanges(spec({ '/a': op('same'), '/b': op('uses', item), '/c': op('gone') }, 'string'), spec({ '/a': op('same'), '/b': op('uses', item), '/d': op('fresh') }, 'integer'));
  assert.deepEqual(changes.map((c) => [c.kind, c.id]), [['Changed', 'uses'], ['Added', 'fresh'], ['Removed', 'gone']]);
});

test('화면의 ojak add 명령은 고른 필드를 넣고, 셸이 읽는 글자를 막는다', async () => {
  const source = readFileSync(new URL('../portal/src/lib/command.ts', import.meta.url), 'utf8');
  const { addApi } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`);
  assert.equal(addApi('catalog', 'getProduct'), 'ojak add catalog-api --operations getProduct');
  assert.equal(addApi('catalog', 'getProduct', ['name']), 'ojak add catalog-api --operations getProduct --fields name');
  // zsh는 따옴표가 없는 []를 파일 이름 패턴으로 읽는다.
  assert.equal(addApi('catalog', 'getProduct', ['name', 'skus[].price']), "ojak add catalog-api --operations getProduct --fields 'name,skus[].price'");
  assert.equal(addApi('a;b', 'c$(d)', ["e';f"]), 'ojak add ab-api --operations cd --fields ef');
});

test('API마다 고를 수 있는 필드와 서버에서만 부르는지를 적는다', () => {
  const api = (name) => data.apis.find((a) => a.operation === name), { fields, serverOnly } = api('getProduct');
  assert.ok(fields.includes('name') && fields.includes('skus[].price'));
  assert.equal(serverOnly, true);
  assert.ok(data.apis.some((a) => a.service === 'storefront-bff' && !a.serverOnly));
});

test('모의 서버 호출 화면은 헤더를 포함해 명세의 파라미터를 예시로 채운다', () => {
  const params = (name) => data.apis.find((a) => a.operation === name).mock.params;
  const key = params('cancelOrder').find((p) => p.name === 'Idempotency-Key');
  assert.deepEqual({ in: key.in, required: key.required, filled: key.value !== '' }, { in: 'header', required: true, filled: true });
  for (const { id, mock } of data.apis) assert.ok(mock.responses[0].status < 400, id);
  assert.deepEqual(data.apis.find((a) => a.operation === 'getOrder').mock.responses.map((r) => r.status), [200, 401, 404]);
  for (const { id, mock } of data.apis)
    for (const p of mock.params) if (p.required) assert.ok(p.value, `${id}: ${p.name}`);
});

test('portal keeps same-named GraphQL root fields and consumers distinct', async () => {
  const schema = `schema { query: ReadRoot mutation: WriteRoot subscription: WatchRoot }
    type ReadRoot { status: ReadStatus unique: String }
    type WriteRoot { status: WriteStatus }
    type WatchRoot { status: WatchStatus }
    type ReadStatus { value: String }
    type WriteStatus { success: Boolean }
    type WatchStatus { update: Int }`;
  const original = catalog.byId.get('display-graphql'), contract = { ...original, content: schema };
  const queries = {
    app: ['query Read { alias: status { value } unique }'],
    web: ['mutation Write { status { success } }'],
    backoffice: ['subscription Watch { status { update } }', 'query Read { status { value } }'],
  };
  const projects = catalog.projects.map((p) => ({ ...p, queries: p.queries.filter((q) => q.id !== contract.artifactId).concat(queries[p.name] ? [{ id: contract.artifactId, files: queries[p.name].map((text, i) => ({ file: `${i}.graphql`, text })) }] : []) }));
  const fixture = { ...catalog, projects, contracts: catalog.contracts.map((c) => c === original ? contract : c), byId: new Map(catalog.byId).set(contract.artifactId, contract) };
  const { answer } = await import('../lib/portal-api.js');
  const { validateSchema, buildSchema } = await import('graphql');
  assert.deepEqual(validateSchema(buildSchema(schema)), []);
  const snapshot = portalData(fixture), rows = snapshot.graphql.filter((q) => q.service === 'display');
  const api = async (path, params = {}) => { const r = await answer(snapshot, {}, path, new URLSearchParams(params)); return [r.status, JSON.parse(r.body)]; };
  const failures = [], check = (label, got, expected) => { try { assert.deepEqual(got, expected); } catch { failures.push({ label, got, expected }); } };
  const expected = { query: [['app', ['value']], ['backoffice', ['value']]], mutation: [['web', ['success']]], subscription: [['backoffice', ['update']]] };
  const ids = ['display.query.status', 'display.mutation.status', 'display.subscription.status'];
  check('unique snapshot IDs', new Set(rows.map((q) => q.id)).size, 4);
  const [listStatus, list] = await api('/operations', { kind: 'graphql', service: 'display' });
  check('list status', listStatus, 200);
  check('list IDs', list.items.map((q) => q.id).sort(), [...ids, 'display.unique'].sort());
  for (const [i, kind] of ['query', 'mutation', 'subscription'].entries()) {
    const q = rows.find((r) => r.type === kind && r.operation === 'status');
    check(`${kind} ID`, q?.id, ids[i]);
    check(`${kind} callers`, q?.users.map((u) => [u.service, u.fields]).sort(), expected[kind]);
    const [status, detail] = await api(`/operations/${ids[i]}`);
    check(`${kind} detail status`, status, 200);
    check(`${kind} detail type`, detail.type, kind);
    check(`${kind} detail callers`, detail.users?.map((u) => [u.service, u.fields]).sort(), expected[kind]);
    const items = snapshot.search.items.filter((s) => s.ref === ids[i]);
    check(`${kind} search entry`, items.length, 1);
    check(`${kind} search fields`, items[0]?.fields.map(([name]) => name), [kind === 'query' ? 'value' : kind === 'mutation' ? 'success' : 'update']);
  }
  check('ambiguous legacy ID is rejected', (await api('/operations/display.status'))[0], 404);
  check('unique legacy ID unchanged', (await api('/operations/display.unique'))[0], 200);
  const [, searchResult] = await api('/search', { q: 'status', type: 'operation', limit: '100' });
  check('search targets all roots', searchResult.items.filter((q) => q.service === 'display' && q.name === 'status').map((q) => q.id).sort(), [...ids].sort());
  // Load the actual TypeScript navigation and index modules without the Astro bundler.
  const moduleUrl = (file, replacements = []) => {
    let source = stripTypeScriptTypes(readFileSync(new URL(`../portal/src/lib/catalog/${file}.ts`, import.meta.url), 'utf8'));
    for (const [from, to] of replacements) source = source.replace(from, to);
    return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  };
  const storeUrl = moduleUrl('store', [["'./slug'", JSON.stringify(moduleUrl('slug'))]]);
  const { within } = await import(storeUrl);
  const { link, queryAnchor } = await import(moduleUrl('links', [["'./store'", JSON.stringify(storeUrl)]]));
  within(snapshot, () => {
    for (const [i, kind] of ['query', 'mutation', 'subscription'].entries()) {
      const row = rows.find((q) => q.type === kind && q.operation === 'status'), anchor = `${kind}.status`;
      check(`${kind} anchor`, queryAnchor?.(row), anchor);
      check(`${kind} link`, link.query(row), `/services/display/graphql/#${anchor}`);
      check(`${kind} indexed operation link`, link.operation(ids[i]), `/services/display/graphql/#${anchor}`);
    }
    check('unique anchor unchanged', link.operation('display.unique'), '/services/display/graphql/#unique');
  });
  assert.equal(failures.length, 0, JSON.stringify(failures, null, 2));
});

test('REST portal and mock preparation honor operation parameter overrides', async () => {
  const { withExamples } = await import('../lib/mockexamples.js');
  const { parameters } = await import('../lib/parameters.js');
  const { answer: portalAnswer } = await import('../lib/portal-api.js');
  const { answer: mockAnswer } = await import('../seopdari/mock.js');
  const id = 'point-openapi', original = catalog.byId.get(id), doc = structuredClone(catalog.docs.get(id));
  const parameter = (name, at, required, description, example) => ({ name, in: at, required, description, schema: { type: 'integer', minimum: 0 }, example });
  const old = parameter('limit', 'query', true, 'shared limit', 10);
  const next = parameter('limit', 'query', false, 'operation limit', 20);
  const header = parameter('limit', 'header', false, 'same name, different location', 30);
  const other = parameter('offset', 'query', false, 'shared offset', 40);
  doc.components ??= {};
  doc.components.parameters = { ...doc.components.parameters, SharedLimit: old, OverrideLimit: next };
  const ref = (name) => ({ $ref: '#/components/parameters/' + name });
  const cases = [
    ['inline', old, next, old, next],
    ['sharedRef', ref('SharedLimit'), next, old, next],
    ['operationRef', old, ref('OverrideLimit'), old, next],
    ['bothRefs', ref('SharedLimit'), ref('OverrideLimit'), old, next],
    ['tightened', next, old, next, old],
    ['noOverride', old, undefined, old, old],
  ];
  const operation = (operationId, params) => ({
    operationId, ...(params && { parameters: params }),
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } } },
  });
  for (const [key, shared, override] of cases) {
    doc.paths['/parameters/' + key] = { parameters: [shared, header, other], get: operation('getParams_' + key, override && [override]), post: operation('postParams_' + key) };
  }
  const contract = { ...original, content: JSON.stringify(doc) };
  const fixture = { ...catalog, docs: new Map(catalog.docs).set(id, doc), byId: new Map(catalog.byId).set(id, contract), contracts: catalog.contracts.map((c) => c === original ? contract : c) };
  const snapshot = portalData(fixture), prepared = withExamples(doc), generated = parameters(doc, 'typescript').doc;
  const shape = (p) => [p.name, p.in, Boolean(p.required), p.description, p.schema];
  const examples = (p) => [...shape(p), p.examples?.default?.value];
  const inputs = (p) => [p.name, p.in, Boolean(p.required), String(p.example)];
  const sorted = (rows) => rows.toSorted((a, b) => (a[0] + ':' + a[1]).localeCompare(b[0] + ':' + b[1]));
  const failures = [];
  let checks = 0;
  const check = (label, actual, expected) => {
    checks++;
    try { assert.deepEqual(actual, expected); } catch { failures.push({ label, actual, expected }); }
  };
  for (const [key, , , shared, effective] of cases) {
    const path = '/parameters/' + key;
    for (const [method, selected] of [['get', effective], ['post', shared]]) {
      const op = snapshot.apis.find((a) => a.operation === method + 'Params_' + key), expected = [selected, header, other];
      const name = key + ':' + method;
      check(name + ' metadata', sorted(op.parameters.map(shape)), sorted(expected.map(shape)));
      const api = await portalAnswer(snapshot, {}, '/operations/' + op.id, new URLSearchParams());
      check(name + ' API status', api.status, 200);
      check(name + ' JSON API', sorted(JSON.parse(api.body).parameters.map(shape)), sorted(expected.map(shape)));
      check(name + ' mock inputs', sorted(op.mock.params.map((p) => [p.name, p.in, p.required, p.value])), sorted(expected.map(inputs)));
      check(name + ' prepared contract', sorted(prepared.paths[path][method].parameters.map(examples)), sorted(expected.map((p) => [...shape(p), p.example])));
      check(name + ' generator', sorted(generated.paths[path][method].parameters.map(shape)), sorted(expected.map(shape)));
      check(name + ' mock omitted query', mockAnswer(prepared, method, path, new URLSearchParams(), {}, '').status, selected.required ? 400 : 200);
      check(name + ' mock supplied query', mockAnswer(prepared, method, path, new URLSearchParams({ limit: '20' }), {}, '').status, 200);
    }
  }
  check('source document intact', doc.paths['/parameters/bothRefs'].parameters[0], ref('SharedLimit'));
  console.log('REST parameter override checks: ' + (checks - failures.length) + '/' + checks);
  assert.deepEqual(failures, []);
});

test('portal AsyncAPI enrichment keeps each topic message under its own reference', async () => {
  const pairs = [
    ['member', 'MemberWithdrawn', 'memberWithdrawn'],
    ['catalog', 'CatalogProductChanged', 'catalogProductChanged'],
  ];
  const failures = [], cases = [];
  for (const variant of ['original', 'distinct-aliases', 'shared-alias', 'shared-alias-reversed', 'local-component']) {
    const fixture = workspace();
    try {
      const rename = (service, name, alias) => fixture.edit(`specs/asyncapi/${service}.yaml`, `      ${name}:\n        $ref:`, `      ${alias}:\n        $ref:`);
      if (variant !== 'original' && variant !== 'local-component') {
        for (const [service, name] of pairs) rename(service, name, variant === 'distinct-aliases' ? service + 'Event' : 'event');
      }
      if (variant === 'shared-alias-reversed') {
        const path = `${fixture.root}/specs/asyncapi/cart.yaml`, document = parse(readFileSync(path, 'utf8'));
        document.channels = Object.fromEntries(Object.entries(document.channels).reverse());
        writeFileSync(path, stringify(document));
      }
      if (variant === 'local-component') {
        rename('order', 'OrderCancelledV2', 'PaymentCaptured');
        rename('payment', 'PaymentCaptured', 'paymentAlias');
        const path = `${fixture.root}/specs/asyncapi/payment.yaml`, document = parse(readFileSync(path, 'utf8'));
        document.components.messages.PaymentCaptured.headers = { type: 'object', properties: { customHeader: { type: 'string' } } };
        writeFileSync(path, stringify(document));
      }
      const source = fixture.catalog(), problems = await lint(source);
      assert.deepEqual(problems, [], variant);
      const data = portalData(source), service = variant === 'local-component' ? 'payment' : 'cart';
      const doc = parse(data.services.find(s => s.id === service).specs.find(s => s.type === 'asyncapi').content);
      const names = variant === 'local-component' ? ['paymentCaptured', 'orderCancelled'] : pairs.map(p => p[2]);
      const references = {};
      for (const name of names) {
        const channel = doc.channels[name], ref = Object.values(channel.messages)[0].$ref;
        const message = pointed(doc, ref), topic = source.topics.get(channel.address);
        const expectedHeaders = topic.message.headers ?? { type: 'object', required: policy.delivery.headers, properties: Object.fromEntries(policy.delivery.headers.map(h => [h, { type: 'string' }])) };
        references[name] = ref;
        try {
          assert.equal(message.name, channel.address);
          assert.deepEqual(message.bindings.kafka.key, topic.message.bindings.kafka.key);
          assert.deepEqual(message.headers, expectedHeaders);
          assert.deepEqual(message.payload, eventSchema(source.byId.get(channel.address)));
        } catch (error) { failures.push({ variant, name, message: error.message }); }
      }
      cases.push({ variant, references });
      if (variant === 'local-component') {
        assert.equal(doc.channels.paymentCaptured.messages.paymentAlias.$ref, '#/components/messages/PaymentCaptured');
        try {
          assert.equal(doc.components.messages.PaymentCaptured.name, 'commerce.payment.captured.v1');
          assert.equal(Object.hasOwn(doc.components.messages, 'paymentAlias'), false);
        } catch (error) { failures.push({ variant, name: 'authored component', message: error.message }); }
      }
    } finally { fixture.remove(); }
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(cases[2].references, cases[3].references, 'shared aliases use consistent references in either channel order');
  assert.deepEqual(cases[0].references, { memberWithdrawn: '#/components/messages/MemberWithdrawn', catalogProductChanged: '#/components/messages/CatalogProductChanged' });
  assert.deepEqual(cases[1].references, { memberWithdrawn: '#/components/messages/memberEvent', catalogProductChanged: '#/components/messages/catalogEvent' });
});

test('portal retains every nested GraphQL list dimension and disjoint consumer fields', async () => {
  const schema = `type Query { page: Page! rootGrid: [[Cell!]!]! }
    type Page { grid: [[Cell!]!]! single: [Cell!]! scalar: [[String!]!]! plain: Cell }
    type Cell { name: String! other: Int }`;
  const original = catalog.byId.get('display-graphql'), contract = { ...original, content: schema };
  const queries = {
    app: 'query { page { grid { name } single { name } scalar plain { name } } rootGrid { name } }',
    web: 'query { page { grid { other } } }',
  };
  const projects = catalog.projects.map((p) => ({ ...p, queries: p.queries.filter((q) => q.id !== contract.artifactId).concat(queries[p.name] ? [{ id: contract.artifactId, files: [{ file: 'page.graphql', text: queries[p.name] }] }] : []) }));
  const fixture = { ...catalog, projects, contracts: catalog.contracts.map((c) => c === original ? contract : c), byId: new Map(catalog.byId).set(contract.artifactId, contract) };
  const { answer } = await import('../lib/portal-api.js');
  const snapshot = portalData(fixture);
  for (const [operation, expected] of [
    ['page', [['app', ['grid[][].name', 'single[].name', 'scalar', 'plain.name']], ['web', ['grid[][].other']]]],
    ['rootGrid', [['app', ['name']]]],
  ]) {
    const id = 'display.' + operation, row = snapshot.graphql.find((q) => q.id === id);
    const read = (operation) => operation.users.map((u) => [u.service, u.fields]).sort();
    const response = await answer(snapshot, {}, '/operations/' + id, new URLSearchParams());
    assert.equal(response.status, 200);
    assert.deepEqual(read(row), expected);
    assert.deepEqual(read(JSON.parse(response.body)), expected);
  }
});

test('GraphQL caller search keeps root-specific shape and usage', () => {
  const schema = `schema { query: ReadRoot mutation: WriteRoot }
    type ReadRoot { status: ReadStatus }
    type WriteRoot { status: WriteStatus }
    type ReadStatus { value: String }
    type WriteStatus { success: Boolean }`;
  const original = catalog.byId.get('display-graphql'), contract = { ...original, content: schema };
  const file = 'root-search-fixture.graphql';
  writeFileSync(w.root + '/' + file, 'query { status { value } }');
  const project = { ...catalog.projects.find(p => p.name === 'app'), queries: [{ id: contract.artifactId, files: [file] }] };
  const fixture = { ...catalog, contracts: [contract], byId: new Map(catalog.byId).set(contract.artifactId, contract), local: name => name === project.name ? project : catalog.local(name) };
  const rows = search(fixture, { any: [['status']], kind: 'graphql', caller: project.name }).results;
  assert.deepEqual(rows.map(row => [row.address, row.fields, row.used ?? false]).sort(), [
    ['ReadRoot.status: ReadStatus', ['value'], true],
    ['WriteRoot.status: WriteStatus', ['success'], false],
  ]);
});

for (const openapi of ['3.0.3', '3.1.1']) {
  test(`OpenAPI ${openapi} history keeps parameter locations across both versions`, () => {
    const p = (location, type, required = false, name = 'ref') => ({ in: location, name, required, schema: { type } });
    const contract = (parameters, shared = []) => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, info: { title: 'example', version: '1' },
      components: { parameters: { Header: p('header', 'integer', true) } },
      paths: { '/x': { parameters: shared, get: { operationId: 'x', parameters, responses: { 200: { description: 'OK' } } } } },
    }) });
    const q = p('query', 'string'), h = { $ref: '#/components/parameters/Header' };
    const both = contract([q, h]), one = contract([q]);
    const compare = (a, b) => changesBetween(a, b).x?.details ?? [];
    const detail = (kind, path) => ({ part: 'parameter', kind, path });
    assert.deepEqual(compare(both, contract([h, q])), []);
    assert.deepEqual(compare(one, both), [detail('Added', 'header:ref')]);
    assert.deepEqual(compare(both, one), [detail('Removed', 'header:ref')]);
    assert.deepEqual(compare(both, contract([q, h], [p('query', 'boolean')])), []);
    const edit = changesBetween(both, contract([p('query', 'boolean'), h])).x;
    assert.equal(edit.breaking, true);
    assert.deepEqual(edit.details, [{ ...detail('Changed', 'query:ref'), values: [{ name: 'type', before: 'string', after: 'boolean' }] }]);
    assert.deepEqual(compare(both, contract([p('query', 'string', true), h])), [
      { ...detail('Changed', 'query:ref'), values: [{ name: 'required', before: 'false', after: 'true' }] },
    ]);
    assert.deepEqual(compare(contract([p('cookie', 'string')]), one), [detail('Added', 'query:ref'), detail('Removed', 'cookie:ref')]);
    assert.deepEqual(compare(both, contract([q, h, p('query', 'string', false, 'page')])), [detail('Added', 'page')]);
    const literal = p('query', 'string', false, 'query:ref');
    assert.deepEqual(compare(contract([h]), contract([h, q, literal])), [
      detail('Added', 'query:query:ref'), detail('Added', 'query:ref'),
    ]);
  });
}

for (const openapi of ['3.0.3', '3.1.1']) {
  test(`OpenAPI ${openapi} history reads parameter content after applying overrides`, () => {
    const param = schema => ({ name: 'ref', in: 'query', schema });
    const query = (media, schema) => ({ name: 'ref', in: 'query', content: { [media]: { schema } } });
    const header = { name: 'ref', in: 'header', schema: { type: 'string' } };
    const doc = (input, type, shared = []) => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, info: { title: 'example', version: '1' },
      components: { parameters: { Input: input }, schemas: { Value: { type } } },
      paths: { '/x': { parameters: shared, get: {
        operationId: 'x', parameters: [header, { $ref: '#/components/parameters/Input' }],
        responses: { 200: { description: 'OK' } },
      } } },
    }) });
    const ref = { $ref: '#/components/schemas/Value' };
    const baseline = changesBetween(doc(param(ref), 'string'), doc(param(ref), 'integer')).x;
    assert.deepEqual(baseline.details, [{ part: 'parameter', kind: 'Changed', path: 'query:ref',
      values: [{ name: 'type', before: 'string', after: 'integer' }] }]);
    for (const media of ['application/json', 'application/vnd.test+json', 'text/plain']) {
      const input = query(media, ref);
      const before = doc(input, 'string', [param({ type: 'boolean' })]);
      const after = doc(input, 'integer', [param({ type: 'boolean' })]);
      assert.deepEqual(changesBetween(before, after).x, baseline);
      assert.deepEqual(changesBetween(before, before), {});
      const renamed = doc(query('application/xml', ref), 'string');
      assert.deepEqual(changesBetween(before, renamed).x.details, []);
    }
    const empty = query('application/json', undefined);
    assert.deepEqual(changesBetween(doc(empty, 'string'), doc(empty, 'string')), {});
  });
}

test('JSON query examples reach the mock form as one JSON value per field', async () => {
  const { withExamples } = await import('../lib/mockexamples.js');
  const id = 'catalog-openapi', doc = structuredClone(catalog.docs.get(id));
  const route = Object.values(doc.paths).find((p) => p.get?.operationId === 'getProduct');
  const query = (name, media, required = false) => ({ name, in: 'query', required, content: { 'application/json': media } });
  doc.components ??= {};
  doc.components.examples = { ...doc.components.examples, Filter: { value: { limit: 7 } } };
  const filter = query('filter', { examples: { first: { $ref: '#/components/examples/Filter' } } }, true);
  doc.components.parameters = { ...doc.components.parameters, Filter: filter };
  (route.parameters ??= []).push(query('filter', { example: 'shadowed' }));
  (route.get.parameters ??= []).push({ $ref: '#/components/parameters/Filter' },
    query('missing', { schema: { type: 'integer' } }), query('size', { schema: { type: 'integer', minimum: 3 } }, true));
  const samples = [false, 0, '', 'a+b & 한글', [2, 5], null];
  samples.forEach((example, i) => route.get.parameters.push(query('sample' + i, { example })));

  const form = portalData({ ...catalog, docs: new Map(catalog.docs).set(id, doc) })
    .apis.find((api) => api.id === 'catalog.getProduct').mock.params;
  const params = new URLSearchParams();
  for (const p of form) if (p.in === 'query' && p.value) params.append(p.name, p.value);
  const decoded = new URLSearchParams(params.toString());
  assert.deepEqual(decoded.getAll('filter'), ['{"limit":7}']);
  assert.equal(decoded.has('limit'), false);
  assert.equal(decoded.has('missing'), false);
  assert.equal(JSON.parse(decoded.get('size')), 3);
  samples.forEach((value, i) => assert.deepEqual(decoded.getAll('sample' + i), [JSON.stringify(value)]));

  const path = Object.keys(doc.paths).find((key) => doc.paths[key] === route);
  const prepared = withExamples(doc, { filter: '{"limit":9}' }).paths[path].get.parameters;
  assert.equal(prepared.find((p) => p.name === 'filter').examples.default.value, '{"limit":9}');
  assert.deepEqual(doc.components.examples.Filter.value, { limit: 7 });
});

for (const openapi of ['3.0.3', '3.1.1']) {
  test(`OpenAPI ${openapi} operation details show effective inputs and media schemas`, async () => {
    const { answer } = await import('../lib/portal-api.js');
    const id = 'catalog-openapi', doc = structuredClone(catalog.docs.get(id));
    doc.openapi = openapi;
    const header = (name) => ({ name, in: 'header', required: true, schema: { type: 'string' } });
    const limit = { type: 'integer', minimum: 1 };
    doc.components.schemas.Limit = limit;
    doc.components.parameters = {
      ...doc.components.parameters, Ignored: header('aCcEpT'),
      Filter: { name: 'Accept', in: 'query', required: true, description: 'Page size', content: { 'application/json': { schema: { $ref: '#/components/schemas/Limit' } } } },
    };
    const ref = (name) => ({ $ref: '#/components/parameters/' + name });
    const route = doc.paths['/products/{productId}'];
    (route.parameters ??= []).push(ref('Ignored'), { name: 'Accept', in: 'query', schema: { type: 'string' } });
    (route.get.parameters ??= []).push(header('Content-Type'), header('Authorization'), ref('Filter'), header('X-Accept'),
      { name: 'count', in: 'query', content: { 'text/plain': { schema: limit } } },
      { name: 'hint', in: 'query', content: { 'text/plain': {} } });

    const original = structuredClone(doc);
    const snapshot = portalData({ ...catalog, docs: new Map(catalog.docs).set(id, doc) });
    const operation = snapshot.apis.find((a) => a.id === 'catalog.getProduct');
    const response = await answer(snapshot, {}, '/operations/catalog.getProduct', new URLSearchParams());
    assert.equal(response.status, 200);
    const expected = [
      ['productId', 'path', true, undefined, { type: 'string' }],
      ['Accept', 'query', true, 'Page size', limit],
      ['X-Accept', 'header', true, undefined, { type: 'string' }],
      ['count', 'query', false, undefined, limit],
      ['hint', 'query', false, undefined, undefined],
    ];
    for (const params of [operation.parameters, JSON.parse(response.body).parameters]) {
      assert.deepEqual(params.map((p) => [p.name, p.in, p.required, p.description, p.schema]), expected);
    }
    assert.deepEqual(doc, original);
  });
}
