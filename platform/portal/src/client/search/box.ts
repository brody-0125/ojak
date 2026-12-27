// 위쪽 검색창. 입력하는 동안 앞의 결과를 보여 주고, Enter를 누르면 검색 페이지로 간다.
import { announce } from '../announce';
import { make } from '../dom';
import { t } from '../i18n';
import { find, type Hit, searchPage } from './index';
import { shortGroup } from './row';

/** 종류마다 보여 줄 수 */
const MOST = 3;
const form = document.querySelector<HTMLFormElement>('[data-quick]');

/** 가장 잘 맞는 항목이 있는 종류부터 묶는다. */
function grouped(results: Hit[]) {
  const groups = Map.groupBy(results, ({ item }) => item.type);
  return [...groups].map(([type, hits]) => shortGroup(type, hits.slice(0, MOST)));
}
const line = (child: Node | string) => make('li', { class: 'px-2 py-1' }, child);

async function suggestions(query: string) {
  try {
    const { results } = await find(query);
    const count = t('search.resultCount', { count: results.length });
    const last = results.length
      ? make('a', { href: searchPage(query) }, t('search.openAll', { results: count }))
      : t('search.nothing');
    return [...grouped(results), line(last)];
  } catch {
    return [line(t('search.failed'))];
  }
}

function start(form: HTMLFormElement, input: HTMLInputElement, list: HTMLElement, status: HTMLElement) {
  let turn = 0;
  const close = () => {
    turn += 1;
    list.hidden = true;
    announce(status, '');
  };
  const show = async () => {
    const mine = (turn += 1);
    const query = input.value.trim();
    if (!query) return close();
    const shown = await suggestions(query);
    if (mine !== turn) return; // 뒤에 입력한 검색이 먼저 끝났거나 목록을 닫았다.
    if (list.contains(document.activeElement)) return; // 결과로 옮겨 간 초점을 잃지 않게 한다.
    list.replaceChildren(...shown);
    list.hidden = false;
    // 목록이 열린 것은 눈에만 보이므로 마지막 줄(몇 건인지)을 말로도 알린다.
    announce(status, shown.at(-1)!.textContent!);
  };

  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  form.addEventListener('focusout', (e) => {
    if (!form.contains(e.relatedTarget as Node | null)) close();
  });
  // 링크를 누르는 동안 입력란이 초점을 잃어 목록이 먼저 닫히지 않게 한다. Safari는 누른 링크에 초점을 주지 않는다.
  list.addEventListener('pointerdown', (e) => e.preventDefault());
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.focus();
      close();
      return;
    }
    // 한글을 조합하는 중의 방향키는 글자를 고르는 데 쓴다.
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.isComposing || list.hidden) return;
    e.preventDefault();
    const stops: HTMLElement[] = [input, ...list.querySelectorAll('a')];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[(at + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length].focus();
  });
}

// 검색 페이지에서는 이 칸이 그 페이지의 검색어라 목록을 펼치지 않는다(client/search/page.ts).
if (form && location.pathname !== '/search/')
  start(form, form.querySelector('input')!, form.querySelector('ul')!, form.querySelector('[role=status]')!);

document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'k' || (!e.ctrlKey && !e.metaKey)) return;
  e.preventDefault();
  document.querySelector<HTMLInputElement>('[data-quick] input')?.select();
});
