// 필터를 주소의 ?filter= 뒤에 JSON으로 두고, 주소를 열 때 다시 읽는다.
import { type Condition, readFilter } from '../../../../lib/filter.js';
import { need } from '../dom';
import { filter, put } from './builder';

const kept = need<HTMLInputElement>('[name=filter]');

/** 화면의 필터를 폼에 적는다. 주소에는 query.ts의 keep이 옮긴다. 달라졌으면 참을 돌려준다. */
export function storeFilter() {
  const now = filter();
  const before = kept.value;
  kept.value = now.conditions.length ? JSON.stringify(now) : '';
  return kept.value !== before;
}

const is = (field: string, value: string | boolean): Condition => ({ field, comparison: 'EQUALS', value });
/** 조건 하나는 ?team=orders처럼 필드의 이름으로도 받는다. 다른 페이지의 링크와 예전 주소가 이렇게 적는다. */
const SHORT: Record<string, (value: string) => Condition> = {
  type: (value) => is('type', value.toLowerCase()),
  kind: (value) => (value === 'call' ? { field: 'type', comparison: 'NOT_EQUALS', value: 'event' } : is('type', value)),
  team: (value) => is('team', value),
  domain: (value) => is('domain', value),
  access: (value) => is('access', value),
  personal: (value) => is('personal', ['true', 'yes', '1'].includes(value)),
};
const shorts = (query: URLSearchParams) =>
  Object.entries(SHORT).flatMap(([name, read]) => {
    const value = query.get(name);
    return value ? [read(value)] : [];
  });

/** 주소의 필터를 화면에 옮긴다. 읽을 수 없으면 필터 없이 열고 이유를 알린다. */
export function openFilter(search: string) {
  const query = new URLSearchParams(search);
  const wrong = need('[data-unreadable]');
  wrong.hidden = true;
  try {
    put(readFilter(query.get('filter') || JSON.stringify({ operator: 'AND', conditions: shorts(query) })));
  } catch {
    put({ operator: 'AND', conditions: [] });
    wrong.hidden = false;
  }
  storeFilter();
}
