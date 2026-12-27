// 왼쪽 메뉴. 넓은 화면에서는 아이콘만 남기고 접을 수 있고, 접은 상태를 브라우저에 기억한다(public/theme.js가 그리기 전에 적용한다).
// 좁은 화면에서는 메뉴 버튼으로 연다. 펼친 상태는 메뉴의 data-open과 버튼의 aria-expanded에 함께 적는다.
import { need } from './dom';
import { t } from './i18n';

const button = need('[data-site-menu]');
const menu = need('#site-menu');
const isOpen = () => button.getAttribute('aria-expanded') === 'true';
function toggle(open: boolean) {
  button.setAttribute('aria-expanded', String(open));
  menu.toggleAttribute('data-open', open);
}

button.addEventListener('click', () => toggle(!isOpen()));
document.addEventListener('keydown', (e) => {
  // 안에 있는 설정 메뉴를 먼저 닫는다(client/menus.ts).
  if (e.key !== 'Escape' || e.defaultPrevented || !isOpen() || !menu.contains(document.activeElement)) return;
  e.preventDefault();
  toggle(false);
  button.focus();
});

const size = need('[data-menu-size]');
const root = document.documentElement;
function showSize() {
  const name = t(root.dataset.menu === 'small' ? 'nav.expand' : 'nav.collapse');
  size.setAttribute('aria-label', name);
  size.title = name;
}
size.addEventListener('click', () => {
  if (root.dataset.menu === 'small') {
    delete root.dataset.menu;
    localStorage.removeItem('menu');
  } else {
    root.dataset.menu = 'small';
    localStorage.setItem('menu', 'small');
  }
  showSize();
});
showSize();
