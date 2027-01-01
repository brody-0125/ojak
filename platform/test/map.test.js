// 서비스 맵에 그릴 노드와 선. 화면 없이 계산하는 portal/src/lib/map/의 계산을 확인한다.
import { parse } from 'graphql';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { rootFields, selectedFields } from '../lib/contracts/graphql.js';
import { readFilter } from '../lib/filter.js';
import { translator } from '../portal/src/i18n/translate.ts';
import { around } from '../portal/src/lib/map/geometry.ts';
import { graph, roleOf } from '../portal/src/lib/map/graph.ts';
import { labelled } from '../portal/src/lib/map/source.ts';
import { mermaid } from '../portal/src/lib/map/mermaid.ts';

const t = translator('en', JSON.parse(readFileSync(new URL('../portal/src/i18n/messages/en.json', import.meta.url), 'utf8')));

const is = (field, value) => ({ field, comparison: 'EQUALS', value }), not = (field, value) => ({ field, comparison: 'NOT_EQUALS', value });
const only = (...conditions) => ({ operator: 'AND', conditions }), any = (...conditions) => ({ operator: 'OR', conditions });
const service = (id, domain, team = 'a') => ({ id, title: id, href: `/services/${id}/`, team, teamHref: null, domain });
const message = (kind, id, owner, users, more = {}) => ({ id, kind, type: { api: 'REST API', graphql: 'GraphQL query', event: 'event' }[kind], head: kind, name: id, href: '/', owner, users: users.map((u) => ({ service: u, fields: 'all fields' })), personal: false, deprecated: false, facts: [], ...more });
const data = {
  domains: { sales: 'Sales', stock: 'Stock' },
  services: [service('web', 'sales', 'front'), service('order', 'sales'), service('stock', 'stock'), service('mail', 'stock', 'front')],
  messages: [message('api', 'order.create', 'order', ['web'], { personal: true }), message('api', 'stock.reserve', 'stock', ['order']), message('api', 'stock.unused', 'stock', []), message('event', 'order.created', 'order', ['stock', 'mail'])],
};
test('The map never infers a deletion threshold from legacy days', () => {
  const previous = message('event', 'order.created', 'order', [], { personalFields: [], days: 7, format: 'JSON' });
  for (const [segmentRetention, expected] of [
    [undefined, 'Unknown'], ['compact-only', 'No time-based deletion'], [86400000, 'Segment age limit: 1 day'],
    [60000, 'Segment age limit: 1 minute'], [1500, 'Segment age limit: 1,500 milliseconds'],
  ]) {
    const source = { ...data, messages: [{ ...previous, segmentRetention }] };
    const [event] = labelled(source, t).messages;
    assert.equal(new Map(event.facts).get('Retention'), expected);
  }
});

const draw = (state) => graph(data, { focus: '', filter: only(), depth: 1, view: 'services', group: '', ...state }, t);
const ids = (g) => g.nodes.map((n) => n.id).sort(), lines = (g) => g.lines.map((l) => `${l.from} ${l.to} ${l.kind}`).sort();

test('서비스만 그리면 API와 이벤트는 선이 된다', () => {
  const g = draw({});
  assert.deepEqual(ids(g), ['mail', 'order', 'stock', 'web']);
  assert.deepEqual(lines(g), ['order mail event', 'order stock api', 'order stock event', 'web order api']);
});

test('자세히 볼수록 이벤트와 API가 노드가 되고, 쓰는 곳이 없는 API도 나온다', () => {
  assert.deepEqual(lines(draw({ view: 'events' })), ['order order.created event', 'order stock api', 'order.created mail event', 'order.created stock event', 'web order api']);
  const g = draw({ view: 'messages' });
  assert.equal(g.nodes.length, 8);
  assert.ok(lines(g).includes('stock.unused stock api'));
  // 호출은 부르는 쪽에서 제공하는 쪽으로 향한다.
  assert.ok(lines(g).includes('web order.create api') && lines(g).includes('order.create order api'));
});

test('도메인과 팀으로 묶어 그린다', () => {
  assert.deepEqual(lines(draw({ view: 'domains' })), ['sales stock api', 'sales stock event']);
  assert.deepEqual(draw({ view: 'domains' }).nodes.map((n) => [n.name, n.sub]), [['Sales', '2 services'], ['Stock', '2 services']]);
  assert.deepEqual(Object.fromEntries(draw({ view: 'messages', group: 'domain' }).nodes.map((n) => [n.id, n.group]))['order.created'], 'sales');
});

test('고른 것에서 정한 거리까지만 그리고, 이웃 카드에 관계를 적는다', () => {
  const g = draw({ focus: 'order' }), sub = (x) => Object.fromEntries(x.nodes.map((n) => [n.id, n.sub]));
  assert.deepEqual(sub(g), { order: '', web: 'calls order', stock: 'called by, subscribes to', mail: 'subscribes to order' });
  assert.deepEqual(ids(draw({ focus: 'web' })), ['order', 'web']);
  assert.deepEqual(ids(draw({ focus: 'web', depth: 2 })), ['mail', 'order', 'stock', 'web']);
  assert.deepEqual(sub(draw({ focus: 'order.created' })), { order: 'publishes this event', stock: 'subscribes to this event', mail: 'subscribes to this event', 'order.created': '' });
  assert.deepEqual(ids(draw({ focus: 'stock.unused' })), ['stock', 'stock.unused']);
  assert.deepEqual(ids(draw({ filter: only(is('domain', 'stock')) })), ['mail', 'order', 'stock']);
});

test('종류와 개인정보로 거르고, 도메인을 넘는 관계를 표시한다', () => {
  assert.deepEqual(lines(draw({ filter: only(is('type', 'event')) })), ['order mail event', 'order stock event']);
  assert.deepEqual(lines(draw({ filter: only(is('personal', true)) })), ['web order api']);
  // 남은 관계가 없는 서비스는 그리지 않는다. 쓰는 곳이 없는 API를 보는 화면에서는 제공하는 서비스를 남긴다.
  assert.deepEqual(ids(draw({ filter: only(is('personal', true)) })), ['order', 'web']);
  assert.ok(ids(draw({ filter: only(is('type', 'api')), view: 'messages' })).includes('stock.unused'));
  assert.deepEqual(draw({ view: 'messages' }).lines.filter((l) => l.cross).map((l) => `${l.from} ${l.to}`).sort(), ['order stock.reserve', 'order.created mail', 'order.created stock']);
});

test('AND와 OR를 섞은 필터로 관계를 고른다', () => {
  // 팀과 도메인은 관계의 양 끝 중 하나만 맞아도 남긴다.
  assert.deepEqual(lines(draw({ filter: only(is('team', 'front'), is('type', 'event')) })), ['order mail event']);
  assert.deepEqual(lines(draw({ filter: any(is('personal', true), is('type', 'event')) })), ['order mail event', 'order stock event', 'web order api']);
  assert.deepEqual(lines(draw({ filter: only(any(is('team', 'front'), is('domain', 'stock')), not('type', 'event')) })), ['order stock api', 'web order api']);
  // 제외한 팀은 거리를 넓혀도 나오지 않는다.
  for (const depth of [1, 3]) assert.deepEqual(ids(draw({ filter: only(not('team', 'front')), depth })), ['order', 'stock']);
  assert.deepEqual(ids(draw({ filter: only(is('team', 'front')), depth: 2 })), ['mail', 'order', 'stock', 'web']);
  // 카드를 고르면 서비스를 고르는 조건은 쓰지 않고, 관계를 고르는 조건만 쓴다.
  assert.deepEqual(ids(draw({ focus: 'order', filter: only(is('team', 'front'), is('type', 'event')) })), ['mail', 'order', 'stock']);
});

test('선택한 메시지가 필터에서 제외되면 이웃과 사용처가 없는 메시지도 그리지 않는다', () => {
  const sample = { ...data, messages: [...data.messages, message('graphql', 'stock.page', 'stock', ['web'], { personal: true })] };
  for (const m of sample.messages) {
    for (const view of ['services', 'events', 'messages']) {
      for (const depth of [1, 2, 3]) {
        const at = (filter) => graph(sample, { view, depth, focus: m.id, filter, group: '' }, t);
        for (const filter of [only(not('type', m.kind)), only(is('personal', !m.personal))]) {
          assert.deepEqual(at(filter), { nodes: [], lines: [] }, [m.id, view, depth, JSON.stringify(filter)].join(' '));
        }
        const included = at(only(is('type', m.kind), is('domain', 'other'), not('team', 'a')));
        assert.ok(ids(included).includes(m.id));
        assert.ok(included.lines.every((l) => l.kind === m.kind));
      }
    }
  }
});

test('선택 뒤에 적용한 필터와 주소에서 복원한 필터가 같은 관계를 표시하고 내보낸다', () => {
  const selected = { focus: 'order.created', view: 'events', depth: 1 };
  const original = draw(selected);
  assert.equal(original.lines.length, 3);
  for (const personal of [false, true]) {
    const filter = only(is('personal', personal), any(is('team', 'other'), is('type', 'event')));
    const current = draw({ ...selected, filter });
    const url = new URLSearchParams({ ...selected, filter: JSON.stringify(filter) }).toString();
    const query = new URLSearchParams(url);
    const restored = draw({ focus: query.get('focus'), view: query.get('view'), depth: Number(query.get('depth')), filter: readFilter(query.get('filter')) });
    assert.deepEqual(current, personal ? { nodes: [], lines: [] } : original);
    assert.deepEqual(restored, current);
    if (personal) assert.deepEqual(around(restored.nodes).box, { x: 0, y: 0, w: 1, h: 1 });
    assert.equal(mermaid(restored), personal ? 'flowchart LR\n' : mermaid(original));
  }
  assert.deepEqual(lines(draw({ ...selected, focus: 'order', filter: only(is('type', 'api')) })), ['order stock api', 'web order api']);
});

test('Mermaid로 복사한 글에서 스펙의 글이 문법이 되지 않는다', () => {
  const evil = structuredClone(data);
  evil.messages[0].name = 'a"] --> x["<img src=x>\n%%';
  const text = mermaid(graph(evil, { focus: '', filter: only(), depth: 1, view: 'messages', group: 'domain' }, t), data.domains);
  assert.match(text, /^flowchart LR\n {2}subgraph g0\["Sales"\]/);
  assert.match(text, /\[\["a#34;\] --#62; x\[#34;#60;img src=x#62; %% \(order\.create\)"\]\]/);
});

test('GraphQL은 호출로 그리되 REST와 다른 선과 노드로 나눈다', () => {
  const both = { ...data, messages: [...data.messages, message('graphql', 'stock.page', 'stock', ['order', 'web'])] };
  const at = (state) => graph(both, { focus: '', filter: only(), depth: 1, view: 'services', group: '', ...state }, t);
  assert.deepEqual(lines(at({ filter: only(is('type', 'graphql')) })), ['order stock graphql', 'web stock graphql']);
  assert.deepEqual(lines(at({ filter: only(not('type', 'event')) })), ['order stock api', 'order stock graphql', 'web order api', 'web stock graphql']);
  assert.deepEqual(lines(at({ filter: only(is('type', 'api')) })), ['order stock api', 'web order api']);
  const g = at({ focus: 'stock.page' });
  assert.deepEqual(Object.fromEntries(g.nodes.map((n) => [n.id, n.sub])), { stock: 'provides this GraphQL query', order: 'calls this GraphQL query', web: 'calls this GraphQL query', 'stock.page': '' });
  assert.match(mermaid(g), /\{\{"stock\.page \(stock\.page\)"\}\}[\s\S]*-->\|GraphQL\|/);
});

test('선의 양 끝에서 API를 제공하거나 이벤트를 발행하는 쪽이 Provider다', () => {
  assert.deepEqual(['api', 'graphql', 'event'].map((kind) => [roleOf(kind, 'from'), roleOf(kind, 'to')]), [['Consumer', 'Provider'], ['Consumer', 'Provider'], ['Provider', 'Consumer']]);
});

const SCHEMA = `type Query { page(slug: String!, size: Int = 10): Page old: String @deprecated }
type Mutation { publish(slug: String!): Page! }
type Page { id: ID! title: String! sections: [Section!]! }
interface Section { id: ID! }
type Banner implements Section { id: ID! image: Image! }
type Image { url: String! }`;

test('GraphQL 스키마에서 조회와 변경 항목을 읽는다', () => {
  assert.deepEqual(rootFields(SCHEMA).map((f) => [f.type, f.name, f.returns, f.deprecated]), [['query', 'page', 'Page', false], ['query', 'old', 'String', true], ['mutation', 'publish', 'Page!', false]]);
  assert.deepEqual(rootFields(SCHEMA)[0].args.map((a) => [a.name, a.type, a.required]), [['slug', 'String!', true], ['size', 'Int', false]]);
});

test('쿼리 파일에서 부르는 항목과 고른 필드를 찾는다', () => {
  const read = (text) => Object.fromEntries(selectedFields(SCHEMA, parse(text)));
  assert.deepEqual(read('query A { home: page(slug: "a") { __typename name: title sections { id ... on Banner { image { url } } } } }'), { page: ['title', 'sections[].id', 'sections[].image.url'] });
  assert.deepEqual(read('mutation B { publish(slug: "a") { ...P } } fragment P on Page { id ...P }'), { publish: ['id'] });
  // 배포한 뒤에 없어진 필드도 이름은 남긴다.
  assert.deepEqual(read('{ page(slug: "a") { gone { x } } removed }'), { page: ['gone.x'], removed: [] });
});

test('the flow projection preserves parallel relationships, routes and stable identities', async () => {
  const { project } = await import('../portal/src/lib/map/flow.ts');
  const more = message('graphql', 'stock.page', 'stock', ['order']);
  const fixture = { ...data, messages: [...data.messages, more] };
  for (const view of ['services', 'events', 'messages', 'domains', 'teams']) {
    const g = graph(fixture, { focus: '', filter: only(), depth: 1, view, group: '' }, t);
    const placed = {
      ...around(g.nodes.map((n, i) => ({ ...n, x: 100 * i, y: 120, w: 81, h: 24 }))),
      edges: g.lines.map((l) => ({ ...l, points: [{ x: 2, y: 4 }, { x: 3, y: 7 }] })),
      tagged: true,
    };
    const original = structuredClone(placed);
    const { nodes, edges } = project(placed);
    assert.equal(new Set(nodes.map(n => n.id)).size, placed.nodes.length);
    assert.equal(new Set(edges.map(e => e.id)).size, placed.edges.length);
    assert.deepEqual(nodes.map(n => n.data.card), placed.nodes);
    assert.deepEqual(edges.map(e => e.data.line), placed.edges);
    const ids = new Map(nodes.map(n => [n.id, n.data.card.id]));
    assert.deepEqual(edges.map(e => [ids.get(e.source), ids.get(e.target), e.type]), g.lines.map(l => [l.from, l.to, l.kind]));
    for (const n of nodes) {
      assert.equal(n.position.x + n.width / 2, n.data.card.x);
      assert.equal(n.position.y + n.height / 2, n.data.card.y);
    }
    const reversed = project({ ...placed, nodes: placed.nodes.toReversed(), edges: placed.edges.toReversed() });
    assert.deepEqual(reversed.nodes.map(n => n.id).reverse(), nodes.map(n => n.id));
    assert.deepEqual(reversed.edges.map(e => e.id).reverse(), edges.map(e => e.id));
    assert.deepEqual(placed, original);
  }
});
