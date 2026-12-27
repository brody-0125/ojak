// 검색 API, 목록과 맵이 함께 쓰는 필터의 JSON
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conditionsOf, fitsFilter, onlyConditions, readFilter } from '../lib/filter.js';

const is = (field, value, comparison = 'EQUALS') => ({ field, comparison, value });
const items = [
  { id: 'open', type: 'API', team: 'orders', domain: 'sales', personal: false },
  { id: 'asked', type: 'API', team: 'orders', approval: true, draft: true, personal: true },
  { id: 'event', type: 'Event', team: 'payments', domain: 'sales', personal: true },
  { id: 'lost', type: 'Service' },
];
const left = (filter) => items.filter(fitsFilter(readFilter(JSON.stringify(filter)))).map((x) => x.id);

test('조건을 AND와 OR로 묶고 그룹을 넣어 거른다', () => {
  assert.deepEqual(left({ operator: 'AND', conditions: [{ operator: 'OR', conditions: [is('team', 'orders'), is('team', 'payments')] }, is('personal', true)] }), ['asked', 'event']);
  assert.deepEqual(left({ operator: 'OR', conditions: [is('type', 'event'), { operator: 'AND', conditions: [is('team', 'orders'), is('access', 'ready')] }] }), ['open', 'event']);
  assert.deepEqual(left(is('team', 'orders', 'NOT_EQUALS')), ['event', 'lost']);
  // 팀이나 도메인을 정하지 않은 항목은 none으로 찾는다.
  assert.deepEqual([left(is('team', 'none')), left(is('domain', 'none'))], [['lost'], ['asked', 'lost']]);
  assert.equal(left({ operator: 'OR', conditions: [] }).length, items.length);
});

test('승인이 필요하면서 구현하지 않은 API는 두 조건에 모두 맞는다', () => {
  assert.deepEqual([left(is('access', 'approval')), left(is('access', 'draft')), left(is('access', 'ready'))], [['asked'], ['asked'], ['open']]);
});

test('잘못된 필터는 어디가 틀렸는지 알린다', () => {
  const group = (...conditions) => ({ operator: 'AND', conditions });
  const wrong = [
    ['{', /not valid JSON/], ['null', /filter is not an object/], ['[]', /filter is not an object/],
    [group(is('owner', 'a')), /filter\.conditions\[0\]\.field is one of these: type, team/], [group(is('constructor', 'a')), /field is one of these/],
    [group(is('team', 'a', 'LIKE')), /comparison is one of these: EQUALS, NOT_EQUALS/], [group(is('personal', 'true')), /value is one of these: true, false/],
    [group(is('team', '')), /1 to 200 characters/], [group(is('team', 'a'.repeat(201))), /1 to 200 characters/],
    [{ operator: 'XOR', conditions: [] }, /filter\.operator is one of these: AND, OR/], [{ operator: 'AND', conditions: {} }, /conditions is not a list/],
    [group(group(group())), /nested once/], [group(...Array(51).fill(is('team', 'a'))), /50 conditions/],
  ];
  for (const [filter, message] of wrong) assert.throws(() => readFilter(typeof filter === 'string' ? filter : JSON.stringify(filter)), { message });
});

test('조건을 꺼내거나 일부만 남긴다', () => {
  const filter = { operator: 'AND', conditions: [{ operator: 'OR', conditions: [is('team', 'a'), is('team', 'b')] }, is('type', 'api')] };
  assert.deepEqual(conditionsOf(filter).map((x) => x.value), ['a', 'b', 'api']);
  assert.deepEqual(onlyConditions(filter, (x) => x.field === 'type'), { operator: 'AND', conditions: [is('type', 'api')] });
});
