// 까마귀 이미지의 빌드 단계는 필요한 파일만 복사한다. 포털이 불러오는 lib 파일이 빠지면 이미지를 빌드하지 못한다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(`${ROOT}/${file}`, 'utf8');

test('포털이 불러오는 lib 파일을 이미지 빌드 단계에 모두 복사한다', () => {
  const used = globSync('portal/{src/**/*.{ts,astro},astro.config.mjs}', { cwd: ROOT })
    .flatMap((file) => [...read(file).matchAll(/from '(?:\.\.\/)+lib\/([\w-]+\.js)'/g)].map((match) => `lib/${match[1]}`));
  const copied = read('portal/Dockerfile').split('\n').filter((line) => /^COPY lib\//.test(line)).flatMap((line) => line.split(' ').slice(1, -1));
  assert.ok(used.length > 0);
  assert.deepEqual([...new Set(used)].filter((file) => !copied.includes(file)), []);
});
