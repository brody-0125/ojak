// 포털의 언어 파일이 서로 맞는지, 어떤 언어로 보여 줄지 확인한다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'node:test';
import { chooseLocale, DEFAULT_LOCALE } from '../portal/src/i18n/locales.ts';
import { translator } from '../portal/src/i18n/translate.ts';

const PORTAL = new URL('../portal/', import.meta.url), read = (path) => readFileSync(new URL(path, PORTAL), 'utf8');
const locales = Object.fromEntries(globSync('src/i18n/messages/*.json', { cwd: PORTAL }).map((path) => [basename(path, '.json'), JSON.parse(read(path))]));
const flat = (messages) => Object.entries(messages).flatMap(([group, list]) => Object.entries(list).map(([name, text]) => [`${group}.${name}`, text]));
const base = new Map(flat(locales[DEFAULT_LOCALE])), forms = (text) => (typeof text === 'string' ? [text] : Object.values(text));
/** 문구에 넣는 값과 링크 같은 표시. 언어마다 순서는 다를 수 있다. */
const slots = (text) => [...new Set(text.match(/\{\w+\}|<\w+>/g))].sort();

test('언어 파일마다 같은 문구가 있고, 넣는 값과 링크도 같다', () => {
  for (const [locale, messages] of Object.entries(locales)) {
    const all = flat(messages), plurals = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
    assert.deepEqual(all.map(([key]) => key), [...base.keys()], locale);
    for (const [key, text] of all) {
      const english = base.get(key);
      for (const one of forms(text)) {
        assert.ok(one.length > 0, `${locale} ${key}`);
        assert.deepEqual(slots(one), slots(forms(english).at(-1)), `${locale} ${key}`);
        assert.equal(one.replace(/<(a|code|time)>[^<]*<\/\1>/g, '').search(/[<>]/), -1, `${locale} ${key}: 짝이 맞지 않는 표시`);
      }
      // 수에 따라 달라지는 문구는 그 언어가 쓰는 갈래를 모두 적는다.
      if (typeof text !== 'string') assert.deepEqual(Object.keys(text).sort(), [...plurals].sort(), `${locale} ${key}`);
    }
  }
});

test('쓰지 않는 문구와, 언어 파일에 적지 않은 화면 글이 없다', () => {
  const files = globSync('src/**/*.{astro,ts}', { cwd: PORTAL }), code = files.map(read).join('\n');
  // 이름을 이어 붙여 고르는 문구: 명세의 종류, 카탈로그 점검, 맵에 적는 수
  const built = /^(spec\.(openapi|asyncapi|graphql)|health\.\w+Without\w+|mapNote\.(domains|teams|event|api|graphql)|mapCard\.\w+(This|By|ByName|To|ToName)|mapCard\.calls(Name)?)$/;
  assert.deepEqual([...base.keys()].filter((key) => !code.includes(`'${key}'`) && !code.includes(`"${key}"`) && !built.test(key)), []);
  // 태그 사이에 바로 적은 낱말. 상표, 기호, 키의 이름은 옮기지 않는다.
  for (const path of files.filter((f) => f.endsWith('.astro'))) {
    const markup = read(path).split(/^---$/m).at(-1).replace(/<script[\s\S]*?<\/script>|\{\/\*[\s\S]*?\*\/\}/g, '');
    for (const [, text] of markup.matchAll(/>([^<>{}]*[A-Za-z]{2}[^<>{}]*)<\//g)) assert.match(text.trim(), /^(Ojak|Ctrl K)$/, `${path}: ${text.trim()}`);
    assert.doesNotMatch(markup, /\s(?:title|placeholder|aria-label|alt|label|intro)="(?!Ojak")[^"]*[A-Za-z]{2}/, path);
  }
});

test('고른 언어, 브라우저의 언어, 영어의 순서로 정한다', () => {
  const choose = (...args) => chooseLocale(['en', 'ko'], ...args);
  assert.equal(choose('ko', 'en'), 'ko');
  assert.equal(choose(undefined, 'ko-KR,ko;q=0.9,en;q=0.8'), 'ko');
  assert.equal(choose(undefined, 'fr;q=0.9,en;q=0.5,ko;q=0.7'), 'ko');
  assert.equal(choose('xx', 'ko;q=0, fr'), 'en');
  assert.equal(choose(), 'en');
});

test('값을 넣고, 수에 맞는 갈래를 고르며, 값에 든 태그는 글자로 남긴다', () => {
  const t = translator('en', { a: { files: { one: '{count} file', other: '{count} files' }, link: 'from <a>{name}</a>.' } });
  assert.deepEqual([t('a.files', { count: 1 }), t('a.files', { count: 0 })], ['1 file', '0 files']);
  assert.deepEqual(t.parts('a.link', { name: '<a>x</a>' }), [{ text: 'from ' }, { tag: 'a', text: '<a>x</a>' }, { text: '.' }]);
});
