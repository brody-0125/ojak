// 목록의 항목을 옆에서 여는 드로어(site/Drawer.astro). data-summary가 있는 링크를 누르면 요약을 받아 보여 준다.
// 새 탭으로 열거나 화면이 좁으면 링크가 원래대로 페이지를 연다.
import { need } from './dom';

const drawer = need('[data-drawer]');
const content = need('[data-content]', drawer);
const wide = matchMedia('(min-width: 64rem)');
let chosen: HTMLAnchorElement | undefined;
let turn = 0;

/** 고른 줄을 표시한다. */
function choose(link?: HTMLAnchorElement) {
  chosen?.closest('tr, li')?.removeAttribute('data-chosen');
  chosen = link;
  chosen?.closest('tr, li')?.setAttribute('data-chosen', '');
}
/** 필터를 고치다 닫힐 때는 고치던 칸의 초점을 지킨다. */
function close({ keepFocus = false } = {}) {
  if (drawer.hidden) return;
  const back = keepFocus ? undefined : chosen;
  turn += 1;
  drawer.hidden = true;
  choose();
  back?.focus({ preventScroll: true });
}
async function show(link: HTMLAnchorElement) {
  const mine = (turn += 1);
  try {
    const answer = await fetch(link.dataset.summary!);
    if (!answer.ok) throw new Error(`${link.dataset.summary} answered ${answer.status}`);
    const made = new DOMParser().parseFromString(await answer.text(), 'text/html');
    if (mine !== turn) return; // 받는 동안 다른 항목을 골랐거나 닫았다.
    content.replaceChildren(...made.body.childNodes);
  } catch {
    // 요약을 받지 못하면 페이지를 연다. 로그인이 끝났을 때도 그 페이지에서 다시 로그인한다.
    if (mine === turn) location.assign(link.href);
    return;
  }
  choose(link);
  drawer.hidden = false;
  drawer.scrollTop = 0;
  need('h2', content).focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const link = (e.target as Element).closest<HTMLAnchorElement>('main a[data-summary]');
  if (!link || !wide.matches || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  show(link);
});
// 줄의 빈 곳을 눌러도 이름을 누른 것과 같다. 글자를 끌어서 선택한 것은 누른 것으로 보지 않는다.
document.addEventListener('click', (e) => {
  const target = e.target as Element;
  if (e.defaultPrevented || e.button || target.closest('a, button') || String(getSelection())) return;
  const link = target.closest('main tr[data-item]')?.querySelector<HTMLAnchorElement>('a[data-summary]');
  if (!link) return;
  link.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    }),
  );
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  close();
});
need('[data-close]', drawer).addEventListener('click', () => close());
// 목록이 바뀌어 드로어의 항목이 빠지면 드로어도 닫는다. 검색 페이지는 줄을 새로 만들므로 같은 항목의 줄을 다시 찾는다.
document.addEventListener('list-changed', () => {
  if (drawer.hidden) return;
  const same = [...document.querySelectorAll<HTMLAnchorElement>('main a[data-summary]')].find(
    (link) => link.dataset.summary === chosen?.dataset.summary && link.checkVisibility(),
  );
  if (same) choose(same);
  else close({ keepFocus: true });
});
