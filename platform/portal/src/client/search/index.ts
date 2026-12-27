// 포털의 검색. CLI, MCP 서버와 같은 규칙(platform/lib/match.js)을 브라우저에서 실행한다.
import type { Found } from '@/lib/catalog/types';
import { entry, matchedFields, matching } from '../../../../lib/match.js';
import { getJson } from '../data';

/** 카탈로그의 항목에 도메인과 메뉴를 더한 것. peek는 드로어에 보일 요약의 주소다. */
export type Item = Omit<Found, 'type'> & { type: Found['type'] | 'Domain' | 'Page'; href: string; peek?: string };
/** words는 찾은 낱말이다. 동의어도 들어 있다. */
export type Hit = { item: Item; fields: string[]; words: string[] };
type Entry = { item: Item };
type Index = { entries: Entry[]; synonyms: string[][] };

const MOST_FIELDS = 5;
let loaded: Promise<Index> | undefined;

/** 찾을 글은 처음 견줄 때 한 번만 만든다. */
function entryOf(item: Item): Entry {
  let body: string | undefined;
  return entry(item, () => (body ??= `${item.fields.flat().join(' ').toLowerCase()} ${item.text}`));
}

/** 메뉴의 이름은 화면의 언어로 적힌 왼쪽 메뉴에서 읽는다. 1차 메뉴의 이름으로 찾으면 그 아래의 2차 메뉴가 나온다. */
const pages = () =>
  [...document.querySelectorAll<HTMLAnchorElement>('#site-menu a:not([data-parent])')].map((a): Item => {
    const name = a.textContent!.trim();
    const parent = a.closest('ul')?.previousElementSibling?.matches('[data-parent]') && a.closest('ul')!.ariaLabel;
    const text = parent || '';
    return { type: 'Page', ref: name, id: name, name, address: '', summary: name, fields: [], text, href: a.href };
  });

/** 색인은 처음 검색할 때 한 번만 받는다. 받지 못하면 다음에 다시 받는다. */
const load = (back?: string) =>
  (loaded ??= getJson<{ items: Item[]; synonyms: string[][] }>('/search.json', back)
    .then(({ items, synonyms }) => ({ synonyms, entries: [...items, ...pages()].map(entryOf) }))
    .catch((error) => {
      loaded = undefined;
      throw error;
    }));

export const searchPage = (query: string) => `/search/?${new URLSearchParams({ q: query })}`;

/** 화면에 그리지 않고 몇 건인지만 센다. 조건마다 세므로 맞은 필드는 찾지 않는다. */
export async function counter(query: string) {
  const { entries, synonyms } = await load();
  return (fits: (item: Item) => boolean) => {
    const candidates = entries.filter((x) => (query || x.item.type !== 'Page') && fits(x.item));
    return query ? matching(candidates, query, synonyms).found.length : candidates.length;
  };
}

export async function find(query: string, fits: (item: Item) => boolean = () => true) {
  const { entries, synonyms } = await load(location.pathname === '/search/' ? undefined : searchPage(query));
  // 낱말을 적지 않고 모두 볼 때 메뉴까지 늘어놓지는 않는다.
  const candidates = entries.filter((x) => (query || x.item.type !== 'Page') && fits(x.item));
  const { used, found, partial } = matching(candidates, query, synonyms);
  const results = (found as Entry[]).map(({ item }): Hit => ({
    item,
    words: used,
    fields: used.length ? matchedFields(item.fields, used, MOST_FIELDS) : [],
  }));
  return { partial: Boolean(partial), results };
}
