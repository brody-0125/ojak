// 검색 결과 한 줄. 위쪽 검색창과 검색 페이지가 함께 쓴다.
import type { Key } from '@/i18n/translate';
import { badge, codes, itemDetail, itemName, itemPath } from '@/styles/classes';
import { make } from '../dom';
import { t } from '../i18n';
import type { Hit, Item } from './index';

const TYPE: Record<Item['type'], Key> = {
  API: 'search.typeApi',
  Domain: 'common.domain',
  Event: 'search.typeEvent',
  GraphQL: 'search.typeGraphql',
  Page: 'nav.menu',
  Service: 'search.typeService',
  Team: 'search.typeTeam',
};
/** 링크를 줄 전체로 넓혀 어디를 눌러도 열리게 한다. */
const WHOLE =
  'after:absolute after:inset-0 focus-visible:outline-0 focus-visible:after:rounded-control focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent';

const NAMED = new Set<Item['type']>(['Domain', 'Service']);
const titleOf = (item: Item) => (NAMED.has(item.type) ? item.name : item.summary || item.name);

/** 찾은 낱말에 바탕색을 칠한다. */
function marked(text: string, words: string[]) {
  const found = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  if (!found.length) return [text];
  return text
    .split(new RegExp(`(${found.join('|')})`, 'gi'))
    .map((part, i) => (i % 2 ? make('mark', { class: 'rounded-small bg-accent/12 text-current' }, part) : part));
}

/** 제목 아래의 한 줄. REST API는 메서드와 경로, 이벤트는 토픽, 서비스는 설명이다. */
function detailOf({ item, words }: Hit) {
  if (item.type === 'Team' || item.type === 'Page') return undefined;
  if (NAMED.has(item.type)) return make('span', { class: itemDetail }, ...marked(item.summary, words));
  const [method, path] =
    item.type === 'API' ? item.address.split(' ') : ['', item.type === 'Event' ? item.id : item.address];
  return make(
    'span',
    { class: `${itemDetail} ${itemPath}` },
    method && make('strong', { class: 'text-text' }, method),
    method && ' ',
    ...marked(path, words),
  );
}

function ownerOf(item: Item) {
  const named = (label: Key, name: string) => [make('span', { class: 'sr-only' }, `${t(label)}: `), name];
  const service = item.type !== 'Service' && item.type !== 'Team' && item.service;
  const team = item.type !== 'Team' && item.team;
  return make(
    'div',
    { class: 'text-small text-muted max-sm:flex max-sm:flex-wrap max-sm:gap-x-2 max-sm:empty:hidden' },
    service && make('div', { class: 'text-text' }, ...named('common.service', service)),
    team && make('div', {}, ...named('common.team', team)),
  );
}

const typeOf = (item: Item) => make('span', { class: 'text-small text-muted' }, t(TYPE[item.type]));

const linkOf = ({ item, words }: Hit) =>
  make(
    'a',
    { href: item.href, class: `${itemName} ${WHOLE}`, 'data-summary': item.peek },
    ...marked(titleOf(item), words),
  );

/** 위쪽 검색창의 좁은 목록. 종류마다 묶고, 이름과 경로만 적는다. */
export function shortGroup(type: Item['type'], hits: Hit[]) {
  const id = `quick-${type}`;
  return make(
    'li',
    { class: 'pb-1.5' },
    make('p', { class: 'm-0 px-2 py-1 text-badge font-medium text-muted', id }, t(TYPE[type])),
    make(
      'ul',
      { 'aria-labelledby': id },
      ...hits.map((hit) =>
        make('li', { class: 'relative rounded-control px-2 py-1 hover:bg-text/6' }, linkOf(hit), detailOf(hit)),
      ),
    ),
  );
}

export function fullRow(hit: Hit) {
  const { item, fields, words } = hit;
  const label = (tone: keyof typeof badge, text: string) => make('span', { class: badge[tone] }, text);
  return make(
    'li',
    {
      class:
        'relative grid grid-cols-[4.5rem_minmax(0,1fr)_10rem] items-baseline gap-x-4 px-3 py-3 hover:bg-text/4 max-sm:grid-cols-1 max-sm:gap-y-1',
    },
    typeOf(item),
    make(
      'div',
      {},
      make(
        'div',
        { class: 'flex flex-wrap items-baseline gap-x-2 gap-y-1' },
        linkOf(hit),
        item.draft && label('warn', t('common.draft')),
        item.approval && label('plain', t('common.approval')),
      ),
      detailOf(hit),
      fields.length > 0 &&
        make(
          'div',
          { class: `${codes} mt-1.5 items-baseline text-small text-muted` },
          make('span', { class: 'mr-0.5' }, t('search.fields')),
          ...fields.map((f) => make('code', { class: 'text-text' }, ...marked(f, words))),
        ),
    ),
    ownerOf(item),
  );
}
