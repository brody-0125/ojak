// 펼침 메뉴(ui/Menu.astro). 밖을 누르거나 초점이 나가면 닫히고, Esc를 누르면 닫히면서 메뉴 버튼으로 돌아온다.
const opened = () => document.querySelectorAll<HTMLDetailsElement>('[data-menu][open]');
/** 누른 버튼이 자기 줄을 지웠을 수 있어, 지금의 위치가 아니라 이벤트가 지나온 길을 본다. */
const closeOutside = (e: Event) => {
  for (const menu of opened()) if (!e.composedPath().includes(menu)) menu.open = false;
};

/** 펼친 메뉴가 화면의 오른쪽을 넘으면 넘은 만큼 왼쪽으로 옮긴다. */
const GAP = 16;
function keepInside(menu: HTMLDetailsElement) {
  const panel = menu.querySelector<HTMLElement>('summary + *')!;
  panel.style.translate = '';
  const over = panel.getBoundingClientRect().right + GAP - document.documentElement.clientWidth;
  if (over > 0) panel.style.translate = `${-over}px`;
}
document.addEventListener(
  'toggle',
  (e) => {
    const menu = e.target as Element;
    if (menu.matches('[data-menu][open]')) keepInside(menu as HTMLDetailsElement);
  },
  { capture: true },
);
addEventListener('resize', () => {
  for (const menu of opened()) keepInside(menu);
});

document.addEventListener('click', closeOutside);
document.addEventListener('focusin', closeOutside);
document.addEventListener(
  'keydown',
  (e) => {
    const [menu] = opened();
    if (e.key !== 'Escape' || !menu) return;
    // 맵이 같은 키로 고른 것까지 풀지 않게 한다.
    e.preventDefault();
    menu.open = false;
    menu.querySelector('summary')!.focus();
  },
  { capture: true },
);
