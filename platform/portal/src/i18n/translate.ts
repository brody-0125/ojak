// 화면의 문구를 언어별 파일에서 꺼낸다. 화면과 브라우저, 시험이 함께 쓰므로 다른 파일을 실행하지 않고 타입만 가져온다.
import type en from './messages/en.json';

export type Messages = typeof en;
/** 영어 파일에 있는 문구의 이름. 없는 이름을 쓰면 타입 검사에서 걸린다. */
export type Key = { [G in keyof Messages]: `${G}.${keyof Messages[G] & string}` }[keyof Messages];
export type Values = Record<string, string | number>;
/** 문구에서 태그로 감싼 부분. 링크나 코드로 그릴 곳을 문구 안에서 정해, 언어마다 어순이 달라도 되게 한다. */
export type Part = { tag?: 'a' | 'code' | 'time'; text: string };

export interface Translate {
  (key: Key, values?: Values): string;
  parts(key: Key, values?: Values): Part[];
  locale: string;
}

const TAGGED = /<(a|code|time)>(.*?)<\/\1>/g;

export function translator(locale: string, messages: Messages): Translate {
  const plurals = new Intl.PluralRules(locale);
  const template = (key: Key, values: Values) => {
    const [group, name] = key.split('.');
    const found = (messages as Record<string, Record<string, string | Record<string, string>>>)[group][name];
    return typeof found === 'string' ? found : (found[plurals.select(Number(values.count))] ?? found.other);
  };
  const fill = (text: string, values: Values) =>
    text.replace(/\{(\w+)\}/g, (whole, name) => String(values[name] ?? whole));

  const t = (key: Key, values: Values = {}) => fill(template(key, values), values);
  // 값을 넣기 전에 나누므로, 값에 태그처럼 보이는 글이 있어도 그대로 글자로 남는다.
  const parts = (key: Key, values: Values = {}) => {
    const text = template(key, values);
    const found: Part[] = [];
    let end = 0;
    for (const match of text.matchAll(TAGGED)) {
      found.push({ text: fill(text.slice(end, match.index), values) });
      found.push({ tag: match[1] as Part['tag'], text: fill(match[2], values) });
      end = match.index + match[0].length;
    }
    return [...found, { text: fill(text.slice(end), values) }].filter((part) => part.text);
  };
  return Object.assign(t, { parts, locale });
}
