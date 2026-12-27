// 검색 결과, 목록과 서비스 맵을 거르는 조건. 조건을 AND나 OR로 묶고, 묶음 안에 묶음을 한 번 더 넣을 수 있다.
// 포털의 주소와 API가 같은 JSON을 쓴다. 포털은 이 파일을 브라우저에서도 실행하므로, 다른 파일을 가져오지 않는다.

/**
 * @typedef {{ field: string, comparison: string, value: string | boolean }} Condition
 * @typedef {{ operator: string, conditions: (Condition | Group)[] }} Group
 */

const MOST_CONDITIONS = 50, MOST_LENGTH = 200;
export const OPERATORS = ['AND', 'OR'];
export const COMPARISONS = ['EQUALS', 'NOT_EQUALS'];

/** 팀이나 도메인을 정하지 않은 항목이 가진 값 */
export const NONE = 'none';
const places = (x) => [x].flat().map((name) => name ?? NONE);

/**
 * 필드마다 항목이 가진 값. 값이 없거나 여럿일 수 있다. allowed가 있으면 그 값만 받는다.
 * @type {Record<string, { allowed?: (string | boolean)[], of: (item: any) => unknown[] }>}
 */
export const FIELDS = {
  type: { allowed: ['api', 'graphql', 'event', 'service', 'team'], of: (x) => (x.type ? [x.type.toLowerCase()] : []) },
  team: { of: (x) => places(x.team) },
  domain: { of: (x) => places(x.domain) },
  // 구현하지 않은 API는 바로 사용할 수 있는 API에 넣지 않는다.
  access: { allowed: ['ready', 'approval', 'draft'], of: (x) => (x.type !== 'API' ? [] : [x.approval && 'approval', x.draft && 'draft', !x.approval && !x.draft && 'ready'].filter(Boolean)) },
  personal: { allowed: [true, false], of: (x) => [x.personal] },
};

export class FilterError extends Error {}
const refuse = (message) => { throw new FilterError(message); };
const one = (value, allowed, name) => (allowed.includes(value) ? value : refuse(`${name} is one of these: ${allowed.join(', ')}`));

/** JSON을 읽어 확인한다. 조건 하나만 적어도 되며, 돌려주는 것은 언제나 묶음이다. @returns {Group} */
export function readFilter(text) {
  let tree, left = MOST_CONDITIONS;
  try { tree = JSON.parse(text); } catch { refuse('filter is not valid JSON'); }
  const read = (x, at, depth) => {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) refuse(`${at} is not an object`);
    if (!('conditions' in x)) {
      if ((left -= 1) < 0) refuse(`filter can have ${MOST_CONDITIONS} conditions at most`);
      const field = one(x.field, Object.keys(FIELDS), `${at}.field`), comparison = one(x.comparison, COMPARISONS, `${at}.comparison`), { allowed } = FIELDS[field];
      if (allowed) one(x.value, allowed, `${at}.value`);
      else if (typeof x.value !== 'string' || !x.value || x.value.length > MOST_LENGTH) refuse(`${at}.value is text of 1 to ${MOST_LENGTH} characters`);
      return { field, comparison, value: x.value };
    }
    if (depth > 1) refuse(`${at} is a group inside a group of a group. Groups can be nested once`);
    if (!Array.isArray(x.conditions)) refuse(`${at}.conditions is not a list`);
    return { operator: one(x.operator, OPERATORS, `${at}.operator`), conditions: x.conditions.map((c, i) => read(c, `${at}.conditions[${i}]`, depth + 1)) };
  };
  /** @type {any} */
  const found = read(tree, 'filter', 0);
  return 'conditions' in found ? found : { operator: 'AND', conditions: [found] };
}

/** 조건에 맞는 항목인지 보는 함수. 빈 묶음은 아무것도 거르지 않는다. @param {Group} filter @returns {(item: any) => boolean} */
export function fitsFilter(filter) {
  const check = (x, item) => {
    if (!x.conditions) return FIELDS[x.field].of(item).includes(x.value) === (x.comparison === 'EQUALS');
    if (!x.conditions.length) return true;
    return x.operator === 'AND' ? x.conditions.every((c) => check(c, item)) : x.conditions.some((c) => check(c, item));
  };
  return (item) => check(filter, item);
}

/** 묶음 안의 조건까지 모두 꺼낸다. @param {Group} filter @returns {Condition[]} */
export const conditionsOf = (filter) => filter.conditions.flatMap((x) => ('conditions' in x ? conditionsOf(x) : [x]));
/** keep이 참인 조건만 남긴다. 조건이 모두 빠진 묶음도 뺀다. @param {Group} filter @param {(x: Condition) => boolean} keep @returns {Group} */
export const onlyConditions = (filter, keep) => ({
  ...filter,
  conditions: filter.conditions.flatMap((x) => {
    if (!('conditions' in x)) return keep(x) ? [x] : [];
    const rest = onlyConditions(x, keep);
    return rest.conditions.length ? [rest] : [];
  }),
});
