// 서버가 쓰는 언어 파일. 요청마다 읽지 않게 모두 빌드에 넣는다.
import { localeOf } from './locales';
import { type Messages, type Translate, translator } from './translate';

const files = import.meta.glob<Messages>('./messages/*.json', { eager: true, import: 'default' });
export const translators = new Map<string, Translate>(
  Object.entries(files).map(([path, messages]) => [localeOf(path), translator(localeOf(path), messages)]),
);
export const LOCALES = [...translators.keys()];
