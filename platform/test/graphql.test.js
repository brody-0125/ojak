// GraphQL 쿼리의 영향 확인. 스키마를 한 곳씩 바꾸고, 쿼리를 쓰는 서비스에 알리는 내용을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'graphql';
import { queryProblems, selectedFields } from '../lib/contracts/graphql.js';

const SCHEMA = `scalar DateTime
interface Node { id: ID! }
union Block = Banner | Shelf
enum Kind { A B }
input Filter { kind: Kind, words: [String!], limit: Int! }
type Banner implements Node { id: ID!, title: String!, at: DateTime! }
type Shelf implements Node { id: ID!, items: [Item!]!, size: Int }
type Item { name: String!, kind: Kind!, parent: Item }
type Query { page(id: ID!, filter: Filter): [Block!]!, node(id: ID!): Node, item(name: String = "x"): Item! }
`;
const PAGE = 'query Page($filter: Filter) { page(id: "1", filter: $filter) { __typename ... on Banner { title } ...Items } } fragment Items on Shelf { items { name kind } size }';
const change = (from, to) => { assert.ok(SCHEMA.includes(from), from); return SCHEMA.replace(from, to); };
const problems = (after, text = PAGE) => queryProblems(after, SCHEMA, [{ file: 'queries/page.graphql', text }]).map((p) => `${p.level} ${p.path}: ${p.message}`);

test('쿼리가 읽는 값과 보내는 값이 달라지면 막는다', () => {
  for (const [from, to, message] of [
    ['title: String!', 'title: String', 'queries/page.graphql page.title: type String is read as String!'],
    ['title: String!', 'title: [String!]!', 'queries/page.graphql page.title: type [String!]! is read as String!'],
    ['enum Kind { A B }', 'enum Kind { A B C }', 'queries/page.graphql page.items.kind: unknown value: C'],
    ['enum Kind { A B }', 'enum Kind { A }', 'queries/page.graphql $filter.kind: values no longer accepted: B'],
    ['limit: Int!', 'limit: Int!, day: Int!', 'queries/page.graphql $filter.day: the input became required'],
    ['limit: Int!', 'limit: Boolean!', 'queries/page.graphql $filter.limit: the input type changed from Int! to Boolean!'],
    ['page(id: ID!,', 'page(id: ID!, day: Int!,', 'queries/page.graphql: Field "page" argument "day" of type "Int!" is required, but it was not provided.'],
    ['title: String!, ', '', 'queries/page.graphql: Cannot query field "title" on type "Banner".'],
  ]) assert.ok(problems(change(from, to)).includes(`block ${message}`), `${to}\n${problems(change(from, to)).join('\n')}`);
});

test('쿼리가 쓰지 않거나 이전 코드가 그대로 읽는 변경은 알리지 않는다', () => {
  for (const [from, to] of [['at: DateTime!', 'at: DateTime'], ['size: Int', 'size: Int!'], ['limit: Int!', 'limit: Int'], ['words: [String!]', 'words: [String]'], ['parent: Item }', 'parent: Item, note: String }'], ['limit: Int!', 'limit: Int!, day: Int! = 1']]) assert.deepEqual(problems(change(from, to)), [], to);
});

test('Int를 Float으로, ID를 String으로 읽는 것은 문제가 없고 반대로 소수를 Int로 읽는 것은 막는다', () => {
  const schema = (n, s) => `type Query { item: Item! }\ntype Item { n: ${n}!, s: ${s}! }`, found = (after, before) => queryProblems(schema(...after), schema(...before), [{ file: 'q', text: '{ item { n s } }' }]).map((p) => `${p.level} ${p.message}`);
  assert.deepEqual([found(['Int', 'ID'], ['Float', 'String']), found(['Int', 'String'], ['Int', 'ID'])], [[], []]);
  assert.deepEqual(found(['Float', 'Int'], ['Int', 'String']), ['block type Float! is read as Int!', 'block type Int! is read as String!']);
});
test('스펙만으로 알 수 없는 변경은 경고한다', () => {
  assert.deepEqual(problems(change('words: [String!], ', '')), ['warn queries/page.graphql $filter.words: this input is no longer accepted. Check whether you send it']);
  const added = change('union Block = Banner | Shelf', 'type Video implements Node { id: ID! }\nunion Block = Banner | Shelf | Video');
  assert.deepEqual(problems(added), ['warn queries/page.graphql page: new types can be returned: Video. Check that unknown types are ignored']);
  // interface의 공통 필드만 읽으면 어떤 타입이 와도 같다.
  assert.deepEqual(problems(added, '{ node(id: "1") { id } }'), []);
  assert.equal(problems(added, '{ node(id: "1") { id ... on Banner { title } } }').length, 1);
});

test('고른 필드를 스키마의 이름으로 적고, 자기 자신을 부르는 조각에서 멈추지 않는다', () => {
  assert.deepEqual([...selectedFields(SCHEMA, parse(PAGE))], [['page', ['title', 'items[].name', 'items[].kind', 'size']]]);
  assert.deepEqual([...selectedFields(SCHEMA, parse('{ a: item { label: name ...P } } fragment P on Item { parent { ...P } }'))], [['item', ['name']]]);
});

test('다른 파일에 적은 조각도 쿼리와 함께 읽는다', () => {
  const [query, fragment] = PAGE.split(/(?=fragment)/), files = (...texts) => texts.map((text, i) => ({ file: `queries/${i}.graphql`, text }));
  const read = (after, ...texts) => queryProblems(after, SCHEMA, files(...texts)).map((p) => `${p.path}: ${p.message}`);
  assert.deepEqual(read(SCHEMA, query, fragment), []);
  assert.deepEqual(read(SCHEMA, query), ['queries/0.graphql: Unknown fragment "Items".']);
  assert.deepEqual(read(SCHEMA, query, fragment, 'fragment Left on Item { name }'), ['queries/2.graphql: Fragment "Left" is never used.']);
  assert.deepEqual(read(change('enum Kind { A B }', 'enum Kind { A B C }'), query, fragment), ['queries/0.graphql page.items.kind: unknown value: C']);
});

test('문법이 틀린 쿼리는 어느 파일의 몇째 줄인지 알리고 다른 쿼리를 계속 확인한다', () => {
  const found = queryProblems(SCHEMA, SCHEMA, [{ file: 'queries/a.graphql', text: '{\n  item { name' }, { file: 'queries/b.graphql', text: '{ item { nothing } }' }]);
  assert.match(found[0].message, /^cannot read the query: Syntax Error: .* \(line 2\)$/);
  assert.deepEqual(found.map((p) => p.path), ['queries/a.graphql', 'queries/b.graphql']);
});

test('입력 목록에 null을 넣지 못하게 되면 경고한다', () => {
  assert.deepEqual(problems(SCHEMA, PAGE), []);
  const before = change('words: [String!]', 'words: [String]');
  assert.deepEqual(queryProblems(SCHEMA, before, [{ file: 'q', text: PAGE }]).map((p) => `${p.level} ${p.message}`), ['warn the input type changed from [String] to [String!]. Check whether you send null in the list']);
});

test('서로를 참조하는 입력 타입이 많아도 바뀐 곳을 쓰는 필드마다 한 번씩 알린다', () => {
  // 검색 조건을 생성하는 서버는 타입마다 다른 모든 타입의 조건을 필드로 둔다.
  const names = Array.from({ length: 12 }, (_, i) => `By${i}`), schema = (type) => `type Query { find(by: By0): Int }\n${names.map((name, i) => `input ${name} { ${names.map((to, j) => `f${j}: ${to}`).join(' ')} size: ${i === 11 ? type : 'Int'} }`).join('\n')}`;
  const found = queryProblems(schema('Boolean'), schema('Int'), [{ file: 'q', text: 'query ($by: By0) { find(by: $by) }' }]);
  assert.equal(found.length, 12);
  assert.equal(found[0].path, 'q $by.f11.size');
});
test('같은 입력 타입을 두 필드에 쓰면 두 필드를 모두 알린다', () => {
  const schema = (type) => `type Query { order(input: Order!): Int }\ninput Order { from: Address, to: Address }\ninput Address { zip: ${type} }`;
  assert.deepEqual(queryProblems(schema('Int'), schema('String'), [{ file: 'q', text: 'query ($input: Order!) { order(input: $input) }' }]).map((p) => p.path), ['q $input.from.zip', 'q $input.to.zip']);
});
