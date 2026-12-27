// 화면을 만들기 전에 언어를 정한다. 주소는 언어마다 같으므로, 받은 링크를 열면 받은 사람의 언어로 보인다.
import { defineMiddleware } from 'astro:middleware';
import { chooseLocale, LOCALE_COOKIE } from '@/i18n/locales';
import { LOCALES, translators } from '@/i18n/server';

export const onRequest = defineMiddleware(({ cookies, locals, request }, next) => {
  const locale = chooseLocale(LOCALES, cookies.get(LOCALE_COOKIE)?.value, request.headers.get('accept-language'));
  locals.locale = locale;
  locals.t = translators.get(locale)!;
  return next();
});
