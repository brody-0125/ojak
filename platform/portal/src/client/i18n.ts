// 브라우저가 쓰는 문구. 지금 화면의 언어 파일 하나만 받는다.
import { type Messages, translator } from '@/i18n/translate';

const files = import.meta.glob<Messages>('../i18n/messages/*.json', { import: 'default' });
const locale = document.documentElement.lang;
export const t = translator(locale, await files[`../i18n/messages/${locale}.json`]());

/** 보는 사람의 시간대로 적은 시각 */
export const localTime = (at: string | number) =>
  new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
