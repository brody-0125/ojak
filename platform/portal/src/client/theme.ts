// 테마를 고른다. 고르지 않으면 기기의 설정을 따른다. 처음 테마는 화면을 그리기 전에 public/theme.js가 정한다.
import { need } from './dom';

const KEY = 'theme';
const device = matchMedia('(prefers-color-scheme: dark)');
const choices = need('[data-theme-choice]').querySelectorAll<HTMLInputElement>('input');

function apply() {
  const chosen = localStorage.getItem(KEY) ?? '';
  for (const one of choices) one.checked = one.value === chosen;
  document.documentElement.dataset.theme = chosen || (device.matches ? 'dark' : 'light');
}

for (const one of choices)
  one.addEventListener('change', () => {
    if (one.value) localStorage.setItem(KEY, one.value);
    else localStorage.removeItem(KEY);
    apply();
  });
device.addEventListener('change', apply);
// 뒤로 가기로 돌아오면 브라우저가 고르던 값을 되살리므로 지금 테마로 맞춘다.
window.addEventListener('pageshow', apply);
