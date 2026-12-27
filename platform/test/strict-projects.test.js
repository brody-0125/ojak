// 경고를 오류로 다루는 프로젝트에서도 생성 코드 때문에 빌드가 멈추지 않는다. TypeScript는 codegen.test.js가 실제로 컴파일해 본다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { workspace } from './support.js';
import { generate } from '../lib/generation/codegen.js';

let w;
before(async () => { w = workspace(); await generate(w.catalog(), ['claim', 'terminal'].map((name) => w.catalog().project(name)), { source: 'local' }); });
after(() => w.remove());
const read = (pattern) => globSync(pattern, { cwd: w.root }).map((file) => readFileSync(`${w.root}/${file}`, 'utf8'));

test('Kotlin(allWarningsAsErrors): deprecated인 API를 서로 부르는 생성 코드의 경고를 끈다', () => {
  const files = [...read('services/spring/claim/**/client/*/generated/apis/*.kt'), ...read('services/spring/claim/**/client/*/generated/infrastructure/Serializer.kt')];
  assert.ok(files.length >= 4);
  for (const text of files) assert.match(text, /^@file:Suppress\([^)]*"DEPRECATION"/m);
});
test('Rust(cargo clippy --workspace -- -D warnings): 생성한 crate는 clippy가 보지 않는다', () => {
  assert.match(read('terminal/generated/wms-client/src/lib.rs')[0], /^#!\[allow\(clippy::all\)\]\n/);
});
