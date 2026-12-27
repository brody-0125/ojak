// 공통 코드의 npm 패키지를 만든다. Node는 node_modules 안의 .ts를 실행하지 않으므로 JavaScript와 타입 선언으로 컴파일해 넣는다.
// 사용법: node platform/runtime/pack.mjs [만들 폴더] [버전]. platform/에서 npm ci를 먼저 한다. 버전을 적으면 policy.yaml의 버전과 같은지 확인한다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const HERE = fileURLToPath(new URL('.', import.meta.url));
// platform/의 typescript는 orval이 정한 이전 버전이라 .ts로 적은 import 경로를 바꾸지 못한다.
const TYPESCRIPT = 'typescript@5.9.3';
const { package: name, version } = parse(readFileSync(join(HERE, '../policy.yaml'), 'utf8')).runtime.typescript;
const expected = process.argv[3] ?? version;
if (expected !== version) {
  console.error(`The tag has version ${expected}, but runtime.typescript.version in policy.yaml is ${version}. Make them the same.`);
  process.exit(1);
}
const { private: _, ...source } = JSON.parse(readFileSync(join(HERE, 'node/package.json'), 'utf8'));
const out = resolve(process.argv[2] ?? '.'), work = mkdtempSync(join(tmpdir(), 'ojak-pack-'));
try {
  execFileSync('npx', ['--yes', '--package', TYPESCRIPT, 'tsc', '--outDir', work, '--declaration', '--rewriteRelativeImportExtensions', '--target', 'ES2023', '--module', 'NodeNext', '--strict', '--skipLibCheck', '--types', 'node', join(HERE, 'node/index.ts'), join(HERE, 'node/kafka.ts')], { cwd: HERE, stdio: 'inherit' });
  execFileSync(process.execPath, [join(HERE, '../pack-notices.mjs'), work]);
  const entry = (file) => ({ types: `./${file}.d.ts`, default: `./${file}.js` });
  writeFileSync(join(work, 'package.json'), `${JSON.stringify({ ...source, name, version, exports: { '.': entry('index'), './kafka': entry('kafka') } }, null, 2)}\n`);
  mkdirSync(out, { recursive: true });
  console.log(join(out, execFileSync('npm', ['pack', '--silent', '--pack-destination', out], { cwd: work, encoding: 'utf8' }).trim()));
} finally {
  rmSync(work, { recursive: true, force: true });
}
