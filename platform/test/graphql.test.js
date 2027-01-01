// GraphQL 쿼리의 영향 확인. 스키마를 한 곳씩 바꾸고, 쿼리를 쓰는 서비스에 알리는 내용을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSchema, graphql, parse, validate, validateSchema } from 'graphql';
import { pairProblems } from '../lib/compatibility/compat.js';
import { deployReport } from '../lib/explore.js';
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

test('compare output types by operation kind across root renames', () => {
  for (const kind of ['query', 'mutation', 'subscription']) {
    const name = kind[0].toUpperCase() + kind.slice(1);
    const schema = (root, type, extra = '') => kind === 'query'
      ? `schema { query: ${root} } type ${root} { status: ${type} } ${extra}`
      : `schema { query: Query ${kind}: ${root} } type Query { ok: Boolean } type ${root} { status: ${type} } ${extra}`;
    const before = schema(name, 'String'), queries = [{ file: 'q', text: `${kind} Check { status }` }];
    for (const [root, type, extra, expected] of [
      [name, 'String', '', []],
      [name, 'Boolean', '', ['block q status: type Boolean is read as String']],
      [`New${name}`, 'String', '', []],
      [`New${name}`, 'Boolean', '', ['block q status: type Boolean is read as String']],
      [`New${name}`, 'Boolean', `type ${name} { status: String }`, ['block q status: type Boolean is read as String']],
    ]) {
      const after = schema(root, type, extra);
      for (const content of [before, after]) {
        const built = buildSchema(content);
        assert.deepEqual(validateSchema(built), []);
        assert.deepEqual(validate(built, parse(queries[0].text)), []);
      }
      const comparison = pairProblems({ type: 'GRAPHQL', content: after }, { type: 'GRAPHQL', content: before }, { queries });
      assert.deepEqual(comparison.map(p => `${p.level} ${p.path}: ${p.message}`), expected, `${kind}: ${root} ${type} ${extra}`);
    }
  }
});

test('root renames preserve aliases, fragments and nested output checks', () => {
  const before = 'interface Shared { status: String! } type Query implements Shared { status: String! item: Item! } type Item { label: String! }';
  const renamed = (status, nested = 'String!') => `schema { query: Root } interface Shared { status: ${status} } type Root implements Shared { status: ${status} item: Item! } type Item { label: ${nested} }`;
  const check = (after, text) => queryProblems(after, before, [{ file: 'q', text }]).map(p => `${p.level} ${p.path}: ${p.message}`);
  for (const text of [
    'query { alias: status }',
    'query { ... @include(if: true) { alias: status } }',
    'query { ... on Shared { alias: status } }',
    'query { ...Status } fragment Status on Shared { alias: status }',
  ]) {
    assert.deepEqual(check(renamed('String!'), text), []);
    assert.deepEqual(check(renamed('String'), text), ['block q alias: type String is read as String!']);
    assert.deepEqual(check(renamed('[String!]!'), text), ['block q alias: type [String!]! is read as String!']);
  }
  assert.deepEqual(check(renamed('String!', 'Boolean!'), 'query { item { alias: label } }'), ['block q item.alias: type Boolean! is read as String!']);
  assert.match(check('schema { query: Root } type Root { other: String }', 'query { status }')[0], /^block q: Cannot query field "status"/);
});


test('introducing OneOf warns at each variable path without changing the default gate', async () => {
  const fixture = [
    ['Filter', '', (value) => value, '$filter'],
    ['Outer', 'input Outer { nested: Filter }', (value) => ({ nested: value }), '$filter.nested'],
    ['Outer', 'input Outer { items: [Filter!] }', (value) => ({ items: [value] }), '$filter.items'],
  ];
  for (const [type, extra, wrap, path] of fixture) {
    const schema = (oneOf) => `input Filter ${oneOf ? '@oneOf' : ''} { byId: ID byName: String } ${extra} type Query { find(filter: ${type}!): Int! }`;
    const before = schema(false), after = schema(true), text = `query Find($filter: ${type}!) { find(filter: $filter) }`;
    const schemas = [before, after].map((schema) => buildSchema(schema));
    for (const built of schemas) {
      assert.deepEqual(validateSchema(built), []);
      assert.deepEqual(validate(built, parse(text)), []);
    }
    for (const [value, expected] of [[{}, false], [{ byId: '1', byName: 'a' }, false], [{ byId: null }, false], [{ byId: '1' }, true]]) {
      for (const [index, built] of schemas.entries()) {
        const result = await graphql({ schema: built, source: text, rootValue: { find: () => 1 }, variableValues: { filter: wrap(value) } });
        assert.equal(!result.errors, index === 0 || expected);
      }
    }
    const compare = (old, next) => pairProblems({ type: 'GRAPHQL', content: next }, { type: 'GRAPHQL', content: old }, { queries: [{ file: 'find.graphql', text }] });
    const findings = compare(before, after);
    assert.deepEqual(findings, [{ path: `find.graphql ${path}`, message: 'input now requires exactly one non-null field. Check the values you send', level: 'warn' }]);
    const report = deployReport([{ contract: 'example-graphql', other: 'consumer', problems: findings }], 'example', 'prod');
    assert.deepEqual([report.verdict, report.allowed, report.checked], ['COMPATIBLE', true, 1]);
    assert.deepEqual(report.contracts[0].problems, findings);
    for (const [old, next] of [[before, before], [after, after], [after, before]]) assert.deepEqual(compare(old, next), []);
  }
});

test('OneOf comparison covers shared and recursive input paths, not unused types or equivalent single-field inputs', () => {
  const before = 'input Filter { id: ID next: Filter } input Outer { from: Filter to: Filter } type Query { find(filter: Outer): Int ok: Boolean }';
  const after = before.replace('input Filter {', 'input Filter @oneOf {');
  const read = (old, next, text) => queryProblems(next, old, [{ file: 'q', text }]);
  const found = read(before, after, 'query ($input: Outer) { find(filter: $input) }');
  assert.deepEqual(found.map((p) => p.path).sort(), ['q $input.from', 'q $input.from.next', 'q $input.to']);
  assert.ok(found.every((p) => p.level === 'warn'));
  assert.deepEqual(read(before, after, '{ ok }'), []);
  const single = 'input Filter { id: ID! } type Query { find(filter: Filter): Int }';
  const equivalent = single.replace('Filter { id: ID!', 'Filter @oneOf { id: ID');
  assert.deepEqual(read(single, equivalent, 'query ($input: Filter) { find(filter: $input) }'), []);
  const plain = 'input Filter { id: ID name: String } type Query { find(filter: Filter): Int }';
  const oneOf = plain.replace('input Filter {', 'input Filter @oneOf {');
  assert.deepEqual(read(plain, oneOf, '{ find(filter: { id: "1" }) }'), []);
  assert.ok(read(plain, oneOf, '{ find(filter: { id: "1", name: "a" }) }').some((p) => p.level === 'block'));
});

test('selected GraphQL paths preserve nested list depth, aliases and repeated fragments', async () => {
  const { graphqlShape } = await import('../lib/contracts/shape.js');
  const schema = `type Query { page: Page! rootGrid: [[Cell!]!]! }
    type Page { grid: [[Cell!]!]! cube: [[[Cell]]!] single: [Cell!]! scalar: [[String!]!]! plain: Cell }
    type Cell { name: String! other: Int }`;
  const document = parse(`query PageQuery {
    alias: page { grid { ...CellName } cube { ...CellName } single { ...CellName } scalar plain { ...CellName } }
    rootGrid { ...CellName }
  } fragment CellName on Cell { label: name }`);
  const built = buildSchema(schema);
  assert.deepEqual(validateSchema(built), []);
  assert.deepEqual(validate(built, document), []);
  const contract = { content: schema };
  const paths = ['grid[][].name', 'cube[][][].name', 'single[].name', 'scalar', 'plain.name'];
  for (const name of ['page', 'rootGrid']) {
    const expected = name === 'page' ? paths : ['name'];
    const shape = graphqlShape(contract, name).leaves;
    assert.ok(expected.every((path) => shape.includes(path)));
    assert.deepEqual(selectedFields(schema, document).get(name), expected);
    assert.deepEqual(selectedFields(schema, document, true).get('query.' + name), expected);
  }
  assert.deepEqual(queryProblems(schema, schema, [{ file: 'page.graphql', text: 'query { page { grid { name } } }' }]), []);
});

test('defaulted non-null inputs allow omission but warn about explicit null', async () => {
  for (const [root, wrap, path] of [
    ['Filter', (x) => x, '$filter.limit'],
    ['Outer', (x) => ({ nested: x }), '$filter.nested.limit'],
    ['Batch', (x) => ({ filters: [x] }), '$filter.filters.limit'],
  ]) {
    const text = `query Find($filter: ${root}!) { find(filter: $filter) }`;
    const schema = (field) => `input Filter { limit: ${field} } input Outer { nested: Filter }
      input Batch { filters: [Filter!]! } type Query { find(filter: ${root}!): Int! }`;
    const compare = (before, after) => pairProblems({ type: 'GRAPHQL', content: schema(after) },
      { type: 'GRAPHQL', content: schema(before) }, { queries: [{ file: 'find.graphql', text }] });
    for (const [before, after, value] of [['Int', 'Int! = 0', 4], ['Int = 10', 'Int! = 10', 4], ['[Int]', '[Int]! = []', [4]]]) {
      for (const field of [before, after]) {
        const built = buildSchema(schema(field));
        assert.deepEqual(validate(built, parse(text)), []);
        for (const input of [{}, { limit: null }, { limit: value }]) {
          const result = await graphql({ schema: built, source: text, rootValue: { find: () => 1 }, variableValues: { filter: wrap(input) } });
          assert.equal(!result.errors, field === before || input.limit !== null);
        }
      }
      const findings = compare(before, after);
      assert.deepEqual(findings, [{ path: `find.graphql ${path}`, message: 'this input still allows omission but no longer accepts explicit null', level: 'warn' }]);
      const report = deployReport([{ contract: 'example-graphql', other: 'caller', problems: findings }], 'example', 'prod');
      assert.deepEqual([report.allowed, report.checked, report.contracts[0].problems], [true, 1, findings]);
      assert.deepEqual(compare(after, before), []);
    }
    assert.deepEqual(compare('Int', 'Int = 10'), []);
    assert.deepEqual(compare('Int', 'Int!').map((p) => p.level), ['block']);
    const both = compare('[Int]', '[Int!]! = []');
    assert.equal(both.length, 1);
    assert.match(both[0].message, /explicit null.*list/);
  }
});

test('removing OneOf does not report a loss of nulls that were already invalid', () => {
  const query = [{ file: 'x.graphql', text: 'query Q($x: T){ f(x: $x) }' }];
  const before = 'input T @oneOf { n: Int } type Query { f(x: T): Int }';
  const after = 'input T { n: Int! = 0 } type Query { f(x: T): Int }';
  assert.deepEqual(queryProblems(after, before, query), []);
});

test('field arguments can reject explicit null even when both documents validate', async () => {
  const schema = (type) => `type Query { page: Catalog! } type Catalog { find(limit: ${type}): Int! }`;
  const rootValue = { page: { find: ({ limit }) => limit ?? -1 } };
  for (const [arg, variable] of [['Int! = 0', 'Int'], ['Int!', 'Int = 4']]) {
    const text = `query Read($n: ${variable}) { page { r: find(limit: $n) } }`;
    const queries = [{ file: 'lookup.graphql', text }];
    for (const type of ['Int', arg]) {
      const built = buildSchema(schema(type));
      assert.deepEqual(validate(built, parse(text)), []);
      for (const variableValues of [{}, { n: null }, { n: 3 }]) {
        const result = await graphql({ schema: built, source: text, variableValues, rootValue });
        assert.equal(!result.errors, type === 'Int' || variableValues.n !== null);
      }
    }
    const contract = (type) => ({ type: 'GRAPHQL', content: schema(type) });
    const findings = pairProblems(contract(arg), contract('Int'), { queries });
    assert.deepEqual(findings, [{ path: 'lookup.graphql page.r(limit)', level: 'warn',
      message: 'this argument no longer accepts explicit null from $n in Read' }]);
    const report = deployReport([{ contract: 'catalog', other: 'caller', problems: findings }], 'catalog', 'prod');
    assert.equal(report.allowed, true);
    assert.deepEqual(report.contracts[0].problems, findings);
    assert.deepEqual(pairProblems(contract('Int'), contract(arg), { queries }), []);
  }
});

test('shared field arguments use the variable declaration of each operation', () => {
  const schema = (type) => `type Query { find(ids: ${type}): Int }`;
  const before = schema('[Int!]'), after = schema('[Int!]! = []');
  const fragment = { file: 'fields.graphql', text: 'fragment Fields on Query { find(ids: $ids) }' };
  const document = (text) => [{ file: 'read.graphql', text }, fragment];
  const optional = 'query Optional($ids: [Int!]) { ...Fields ...Fields }';
  const strict = 'query Strict($ids: [Int!]!) { ...Fields }';
  for (const text of [optional + strict, strict + optional]) {
    assert.deepEqual(queryProblems(after, before, document(text)), [{ path: 'read.graphql find(ids)', level: 'warn',
      message: 'this argument no longer accepts explicit null from $ids in Optional' }]);
  }
  assert.deepEqual(queryProblems(after, before, document(strict)), []);
  assert.deepEqual(queryProblems(schema('[Int!] = []'), before, document(optional)), []);
  for (const text of ['{ find }', '{ find(ids: [1]) }']) {
    assert.deepEqual(queryProblems(after, before, [{ file: 'q', text }]), []);
  }
  const invalid = queryProblems(schema('[Int!]!'), before, document(optional));
  assert.deepEqual(invalid.map((p) => p.level), ['block']);
});

test('nullable variables inside input literals can lose explicit null without invalidating a query', async () => {
  for (const [input, literal, path] of [
    ['Filter', '{limit: $n}', '.limit'],
    ['Outer', '{inner: {limit: $n}}', '.inner.limit'],
    ['[Filter!]', '[{limit: 1}, {limit: $n}]', '[1].limit'],
    ['[Filter!]', '{limit: $n}', '.limit'],
  ]) {
    const schema = (type) => `input Filter { limit: ${type} } input Outer { inner: Filter } type Query { find(filter: ${input}): Int }`;
    for (const [next, declaration] of [['Int! = 0', 'Int'], ['Int!', 'Int = 4']]) {
      const text = `query Read($n: ${declaration}) { result: find(filter: ${literal}) }`;
      for (const type of ['Int', next]) {
        const built = buildSchema(schema(type));
        assert.deepEqual(validate(built, parse(text)), []);
        for (const variableValues of [{}, { n: null }, { n: 3 }]) {
          const result = await graphql({ schema: built, source: text, variableValues, rootValue: { find: () => 1 } });
          assert.equal(!result.errors, type === 'Int' || variableValues.n !== null);
        }
      }
      const contract = (type) => ({ type: 'GRAPHQL', content: schema(type) });
      const queries = [{ file: 'read.graphql', text }];
      const problems = pairProblems(contract(next), contract('Int'), { queries });
      assert.deepEqual(problems, [{ path: `read.graphql result(filter)${path}`, level: 'warn',
        message: 'this input no longer accepts explicit null from $n in Read' }]);
      const report = deployReport([{ contract: 'catalog', other: 'caller', problems }], 'catalog', 'prod');
      assert.equal(report.allowed, true);
      assert.deepEqual(report.contracts[0].problems, problems);
      assert.deepEqual(queryProblems(schema('Int'), schema(next), queries), []);
    }
  }
});

test('inline input warnings follow operation scope and skip literals and invalid queries', () => {
  const schema = (type) => `input Filter { limit: ${type}, other: Int } type Query { find(filter: Filter): Int }`;
  const compare = (text, type = 'Int! = 0') => queryProblems(schema(type), schema('Int'), [{ file: 'q', text }]);
  const shared = 'fragment F on Query { find(filter: {limit: $n}) }';
  const queries = 'query A($n: Int) { ...F ...F } query B($n: Int!) { ...F }';
  assert.deepEqual(compare(queries + shared), [{ path: 'q find(filter).limit', level: 'warn',
    message: 'this input no longer accepts explicit null from $n in A' }]);
  assert.deepEqual(compare('query C($n: Int) { find(filter: {limit: 2, other: $n}) }'), []);
  assert.deepEqual(compare('query D($n: Int) { find(filter: {limit: $n}) }', 'Int = 0'), []);
  assert.deepEqual(compare('query E($n: Int) { find(filter: {limit: $n}) }', 'Int!').map((p) => p.level), ['block']);
});
