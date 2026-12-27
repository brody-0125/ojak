// 포털의 색이 portal/design.md와 같고, 글자와 선이 배경에서 읽히는지 확인한다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

const read = (path) => readFileSync(new URL(`../portal/${path}`, import.meta.url), 'utf8');
const css = read('src/styles/tokens.css'), rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const colors = (block) => Object.fromEntries([...block.matchAll(/--color-([a-z-]+): (#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex]));
const [first, second] = css.split("\n[data-theme='dark'] {"), light = colors(first), themes = { light, dark: { ...light, ...colors(second) } };
const front = (path) => parse(read(path).split('---\n')[1]);

const luminance = (rgb) => rgb.map((n) => n / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const tint = (color, under) => color.map((n, i) => n * 0.12 + under[i] * 0.88);

test('design.md의 색은 tokens.css와 같다', () => {
  for (const path of ['design.md', 'design.ko.md']) for (const [theme, values] of Object.entries(themes)) {
    const { shadow, ...documented } = values;
    assert.deepEqual(front(path).colors[theme], documented, `${path} ${theme}`);
  }
});

test('글자는 4.5:1, 테두리와 선은 3:1 이상이다', () => {
  for (const [theme, values] of Object.entries(themes)) {
    const c = Object.fromEntries(Object.entries(values).map(([name, hex]) => [name, rgb(hex)]));
    const check = (name, color, under, least) => assert.ok(contrast(color, under) >= least, `${theme}: ${name} ${contrast(color, under).toFixed(2)}`);
    for (const under of ['page', 'card', 'sunken']) {
      for (const name of ['text', 'muted', 'accent', 'event', 'graphql', 'ok', 'bad', 'warn']) check(`${name} on ${under}`, c[name], c[under], 4.5);
      for (const name of ['control-border', 'line']) check(`${name} on ${under}`, c[name], c[under], 3);
    }
    for (const name of ['ok', 'bad', 'warn', 'accent']) check(`${name} on its tint`, c[name], tint(c[name], c.card), 4.5);
    for (const name of ['primary', 'primary-hover', 'primary-active']) check(`text on ${name}`, c['on-primary'], c[name], 4.5);
  }
});

test('색 값은 tokens.css에만 적는다', () => {
  const files = globSync('src/**/*.{astro,ts,css}', { cwd: new URL('../portal/', import.meta.url) }).filter((path) => path !== 'src/styles/tokens.css');
  assert.ok(files.length > 50);
  // 색 이름의 투명도(bg-accent/12)는 쓸 수 있다.
  for (const path of files) assert.doesNotMatch(read(path), /#[0-9a-f]{3,8}\b(?=[;\s"'\]])|\b(rgba?|hsla?|oklch|oklab)\(/i, path);
});

test('클래스에 적은 색과 글자 크기는 모두 토큰에 있다', () => {
  // Tailwind는 모르는 이름을 오류 없이 건너뛴다. 이름을 잘못 적으면 모양이 빠진 채 배포된다.
  const names = new Set([...css.matchAll(/--(?:color|text)-([a-z0-9-]+):/g)].map(([, name]) => name).filter((name) => !name.endsWith('line-height')));
  const plain = /^(anchor|left|right|center|wrap|nowrap|none|current|transparent|0|2|3|t|b|l|r|x|y|dashed|collapse|offset|offset-\d|cover|[lrtbxy]-\d|t-\[.*|\[.*)$/;
  // 끝의 !는 다른 클래스보다 먼저 적용하라는 표시다. map/export.ts의 stroke-width 같은 이름은 클래스가 아니라 SVG의 속성이다.
  for (const path of globSync('src/**/*.{astro,ts}', { cwd: new URL('../portal/', import.meta.url) }).filter((path) => !path.endsWith('map/export.ts')))
    for (const [, name] of read(path).matchAll(/(?<=[\s"'`:!])(?:bg|text|border|fill|stroke|outline)-([a-z0-9[][^\s"'`/=]*)(?=[\s"'`/]|$)/g)) assert.ok(names.has(name.replace(/!$/, '')) || plain.test(name), `${path}: ${name}`);
});
