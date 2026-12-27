// 검색 페이지. 조건을 바꿀 때마다 다시 찾고, 고른 조건은 주소에 남긴다.
import { fitsFilter, type Group } from '../../../../lib/filter.js';
import { announce } from '../announce';
import { need } from '../dom';
import { t } from '../i18n';
import { openFilter, storeFilter } from '../filter/address';
import { onClear, showApplied } from '../filter/applied';
import { filter, listen, showCounts } from '../filter/builder';
import { keep } from '../query';
import { counter, find } from './index';
import { fullRow } from './row';

const PAGE = 30;
/** 필터의 값마다 결과를 세는 일은 입력을 멈춘 뒤에 한다. */
const COUNT_AFTER = 150;
const form = need<HTMLFormElement>('[data-search]');
/** 검색어는 위쪽 검색창에 적는다. 주소에 함께 남기려고 이 폼에도 옮겨 적는다. */
const box = need<HTMLFormElement>('[data-quick]');
const words = need<HTMLInputElement>('input', box);
const kept = need<HTMLInputElement>('[name=q]', form);
const list = need('[data-results]');
const count = need('[data-count]');
const status = need('[role=status]', form);
/** 결과가 없을 때 목록 자리에 보이는 안내 */
const empty = need('[data-empty]');
const more = need<HTMLButtonElement>('[data-more]');

function say(text: string, nothing = false) {
  count.textContent = nothing ? '' : text;
  need('p', empty).textContent = nothing ? text : '';
  empty.hidden = !nothing;
  announce(status, text);
}

let most = PAGE;
let turn = 0;
let later: number | undefined;
async function show() {
  const mine = (turn += 1);
  const query = words.value.trim();
  clearTimeout(later);
  showApplied();
  try {
    const { results, partial } = await find(query, fitsFilter(filter()));
    const counted = await counter(query);
    if (mine !== turn) return; // 뒤에 입력한 검색이 먼저 끝났다.
    const left = (one: Group) => counted(fitsFilter(one));
    list.replaceChildren(...results.slice(0, most).map(fullRow));
    more.hidden = results.length <= most;
    document.dispatchEvent(new Event('list-changed'));
    later = window.setTimeout(() => showCounts(left), COUNT_AFTER);
    const total = t('search.resultCount', { count: results.length });
    if (results.length) return say(partial ? t('search.partial', { results: total }) : total);
    // 무엇 때문에 결과가 없는지 알리고, 되돌릴 방법을 바로 옆에 둔다.
    if (!filter().conditions.length) return say(t('search.nothingFound', { words: query }), true);
    say(t('filter.nothingFits'), true);
    showApplied({ count: left });
  } catch {
    say(t('search.failedReload'));
  }
}
/** 필터를 바꾼 것은 뒤로 가기로 되돌릴 수 있다. 글자를 입력한 것은 기록을 늘리지 않는다. */
function change(step: boolean) {
  most = PAGE;
  storeFilter();
  kept.value = words.value;
  keep(form, {}, step);
  show();
}

function open() {
  words.value = new URLSearchParams(location.search).get('q') ?? '';
  most = PAGE;
  openFilter(location.search);
  show();
}

for (const one of [form, box]) one.addEventListener('submit', (e) => e.preventDefault());
words.addEventListener('input', () => change(false));
listen(() => change(true));
onClear(() => change(true));
addEventListener('popstate', open);
// 새로 나온 첫 결과로 초점을 옮겨, 키보드로도 이어서 읽게 한다.
more.onclick = async () => {
  const from = most;
  most += PAGE;
  await show();
  list.querySelectorAll<HTMLElement>('li a')[from]?.focus();
};
open();
