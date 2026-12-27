// 차례(ui/Contents.astro)에서 지금 읽는 자리를 표시한다. 화면 위쪽 3분의 1을 지난 마지막 제목이 그 자리다.
// 맨 위와 맨 아래에서는 첫 제목과 마지막 제목이 그 자리다.
import { need } from './dom';

const links = [...need('[data-contents]').querySelectorAll('a')];
const parts = links.flatMap((link) => document.getElementById(decodeURIComponent(link.hash.slice(1))) ?? []);
let waiting = false;

function mark() {
  waiting = false;
  const page = document.documentElement;
  const atEnd = innerHeight + scrollY >= page.scrollHeight - 2 && scrollY > 0;
  const passed = parts.filter((part) => part.getBoundingClientRect().top < innerHeight / 3).length;
  const now = parts[atEnd ? parts.length - 1 : scrollY > 0 ? Math.max(passed - 1, 0) : 0];
  for (const link of links) {
    if (now && link.hash === `#${encodeURIComponent(now.id)}`) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
function later() {
  if (!waiting) requestAnimationFrame(mark);
  waiting = true;
}
addEventListener('scroll', later, { passive: true });
addEventListener('resize', later);
mark();
