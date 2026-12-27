// 의존 방향은 항상 domain 쪽이다. 어댑터를 조립하는 main.ts만 예외다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';

const violations = (layer: string, allowed: (target: string) => boolean) =>
  globSync(`src/${layer}/**/*.ts`).filter((f) => !f.endsWith('api/main.ts') && !f.includes('/generated/')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)]
      .map((m) => (m[1].startsWith('.') ? normalize(join(dirname(file), m[1])) : m[1]))
      .filter((target) => !allowed(target)).map((target) => `${file} -> ${target}`));

test('domain은 domain만 import한다', () => assert.deepEqual(violations('domain', (t) => t.startsWith('src/domain/')), []));
test('api는 infrastructure를 import하지 않는다', () => assert.deepEqual(violations('api', (t) => !t.startsWith('src/infrastructure/')), []));
test('infrastructure는 api를 import하지 않는다', () => assert.deepEqual(violations('infrastructure', (t) => !t.startsWith('src/api/')), []));
test('검사할 파일이 있다', () => assert.ok(globSync('src/domain/**/*.ts').length > 0));
