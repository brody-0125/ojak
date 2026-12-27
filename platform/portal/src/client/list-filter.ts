// 목록 페이지의 표에서 적은 낱말이 모두 들어 있고 필터에 맞는 줄만 남긴다. 고른 조건은 주소에 남아 그대로 보낼 수 있다.
import { fitsFilter, type Group } from '../../../lib/filter.js';
import { announce } from './announce';
import { need } from './dom';
import { openFilter, storeFilter } from './filter/address';
import { onClear, showApplied } from './filter/applied';
import { filter, listen, put, showCounts } from './filter/builder';
import { t } from './i18n';
import { keep } from './query';

const form = need<HTMLFormElement>('[data-list-filter]');
const input = need<HTMLInputElement>('[name=q]', form);
const status = need('[role=status]', form);
const shown = need('[data-shown]', form);
const none = need('[data-none]');
const rows = [...document.querySelectorAll<HTMLElement>('main tr[data-item]')].map((row) => ({
  row,
  text: row.textContent!.toLowerCase(),
  item: JSON.parse(row.dataset.item!),
}));
/** 줄을 묶은 것과 표. 남은 줄이 없으면 통째로 숨긴다. */
const groups = new Set(rows.flatMap(({ row }) => [row.closest('tbody')!, row.closest<HTMLElement>('[data-scroll]')!]));

function show() {
  const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
  const worded = rows.filter(({ text }) => words.every((word) => text.includes(word)));
  const fitting = (one: Group) => {
    const fits = fitsFilter(one);
    return worded.filter(({ item }) => fits(item));
  };
  const left = (one: Group) => fitting(one).length;
  const now = filter();
  const kept = new Set(fitting(now).map(({ row }) => row));
  for (const { row } of rows) row.hidden = !kept.has(row);
  for (const group of groups) group.hidden = !group.querySelector('tr[data-item]:not([hidden])');

  const chosen = now.conditions.length > 0;
  const total = words.length || chosen ? t('list.shown', { count: kept.size, total: rows.length }) : '';
  const nothing = chosen ? t('filter.nothingFits') : t('list.none', { words: input.value.trim() });
  shown.textContent = total;
  need('p', none).textContent = nothing;
  none.hidden = kept.size > 0;
  document.dispatchEvent(new Event('list-changed'));
  announce(status, kept.size ? total : nothing);
  showCounts(left);
  showApplied(kept.size ? {} : { count: left });
}
/** 필터를 바꾼 것은 뒤로 가기로 되돌릴 수 있다. 글자를 입력한 것은 기록을 늘리지 않는다. */
function change(step: boolean) {
  storeFilter();
  keep(form, {}, step);
  show();
}
function open() {
  input.value = new URLSearchParams(location.search).get('q') ?? '';
  openFilter(location.search);
  show();
}

need('button', none).addEventListener('click', () => {
  input.value = '';
  put({ operator: 'AND', conditions: [] });
  change(true);
  input.focus();
});
input.addEventListener('input', () => change(false));
form.addEventListener('submit', (e) => e.preventDefault());
listen(() => change(true));
onClear(() => change(true));
addEventListener('popstate', open);
open();
