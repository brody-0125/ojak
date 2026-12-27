// 옆으로 넘치는 표와 코드를 키보드로도 넘길 수 있게 한다. 넘치지 않을 때는 초점이 멈추지 않는다.

function update(box: HTMLElement) {
  const spills = box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1;
  if (!spills) {
    for (const name of ['tabindex', 'role', 'aria-label']) box.removeAttribute(name);
    return;
  }
  box.tabIndex = 0;
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', box.dataset.scroll!);
}

const watch = new ResizeObserver((seen) => {
  for (const { target } of seen) update(target as HTMLElement);
});
/** 상자 안에서 넘칠 수 있는 것을 지켜본다. 이름은 data-scroll에 적는다. */
export function watchScroll(root: ParentNode) {
  for (const box of root.querySelectorAll<HTMLElement>('[data-scroll]')) watch.observe(box);
}
watchScroll(document);
