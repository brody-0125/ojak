// 언어를 누르면 쿠키에 적고 같은 주소를 다시 연다. 서버가 쿠키를 보고 그 언어로 화면을 만든다.
import { LOCALE_COOKIE } from '@/i18n/locales';

const YEAR = 365 * 24 * 60 * 60;

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-language]'))
  button.addEventListener('click', () => {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${button.dataset.language}; Path=/; Max-Age=${YEAR}; SameSite=Lax${secure}`;
    location.reload();
  });
