import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { workspace } from './support.js';
import { checkGenerated, generate, guidance } from '../lib/generation/codegen.js';

const APP = 'frontend/apps/shop';
let w;
const app = () => w.catalog().project('shop'), git = (...args) => execFileSync('git', args, { cwd: w.root, stdio: 'pipe' });
const ignore = (text) => writeFileSync(`${w.root}/.gitignore`, text);
before(() => {
  w = workspace();
  git('init', '-q');
  mkdirSync(`${w.root}/${APP}`, { recursive: true });
  // adapter/out은 헥사고날 구조에서 자주 쓰는 폴더이고, IntelliJ의 .gitignore 예시에는 out/이 있다.
  writeFileSync(`${w.root}/${APP}/ojak.yaml`, 'service: shop\nlanguage: typescript\nclient: fetch\noutput: src/adapter/out\nuses:\n  storefront-bff:\n    apis: [getMyPage]\n');
});
after(() => w.remove());

test('생성한 파일이 .gitignore에 걸리면 생성할 때와 확인할 때 규칙의 위치를 알린다', async () => {
  ignore('node_modules/\nout/\n');
  const [made] = await generate(w.catalog(), [app()], { source: 'local' });
  assert.match(guidance(made).join('\n'), /Git ignores \d+ file\(s\) that ojak wrote, such as src\/adapter\/out\/.+ because of the pattern out\/ \(\.gitignore line 2\)\..+ for example to \/out\//);
  const { problems, hidden = [] } = await checkGenerated(w.catalog(), app());
  assert.deepEqual(problems, []);
  assert.equal(hidden.length, 1);

  ignore('/out/\n');
  assert.deepEqual((await checkGenerated(w.catalog(), app())).hidden, undefined);
});

test('CI의 복사본에 파일이 없으면 파일마다가 아니라 원인을 한 줄로 알린다', async () => {
  ignore('out/\n');
  rmSync(`${w.root}/${APP}/src`, { recursive: true });
  const { problems, hidden = [] } = await checkGenerated(w.catalog(), app());
  assert.deepEqual([problems, hidden.length], [[], 1]);
  const { status, stdout } = spawnSync(process.execPath, ['main.js', 'check', 'shop'], { env: { ...process.env, OJAK_ROOT: w.root }, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stdout, /Correct \.gitignore and commit the generated files\./);
  assert.doesNotMatch(stdout, /is missing|Generated code matches|Run ojak update/);
});

test('이미 커밋한 파일과 Git 저장소가 아닌 폴더는 문제로 보지 않는다', async () => {
  ignore('');
  await generate(w.catalog(), [app()], { source: 'local' });
  git('add', '-A');
  ignore('out/\n');
  assert.deepEqual((await checkGenerated(w.catalog(), app())).hidden, undefined);
  rmSync(`${w.root}/.git`, { recursive: true });
  assert.deepEqual((await checkGenerated(w.catalog(), app())).hidden, undefined);
});
