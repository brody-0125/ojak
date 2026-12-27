import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { workspace } from './support.js';
import { VERSION } from '../lib/version.js';
import { checkGenerated, declare, generate, guidance } from '../lib/generation/codegen.js';
import { devProxy } from '../lib/orval.js';

let w;
const local = { source: 'local' }, project = (name) => w.catalog().project(name);
const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
const app = (name, client) => { mkdirSync(`${w.root}/frontend/apps/${name}`, { recursive: true }); writeFileSync(`${w.root}/frontend/apps/${name}/ojak.yaml`, `service: ${name}\nlanguage: typescript\n${client ? `client: ${client}\n` : ''}output: src/api\nuses:\n  storefront-bff:\n    apis: [checkout, getMyPage]\n`); };
const generated = (name) => file(`frontend/apps/${name}/src/api/storefront-bff/generated/index.ts`);
before(() => { w = workspace(); });
after(() => w.remove());

test('앱마다 React Query 훅이나 fetch 함수를 고른다', async () => {
  app('hooks', 'react-query'); app('plain', 'fetch');
  const [hooks] = await generate(w.catalog(), [project('hooks'), project('plain')], local);
  assert.equal(hooks.created, 'src/api/http.ts');
  assert.match(generated('hooks'), /useGetMyPage/);
  assert.doesNotMatch(generated('plain'), /react-query|useGetMyPage/);
  assert.doesNotMatch(generated('plain'), /getTracking/);
  for (const name of ['hooks', 'plain']) assert.match(generated(name), /headers: CheckoutHeaders/);
});
test('다시 만들어도 결과가 같고, 프로젝트가 고친 http.ts는 그대로다', async () => {
  const before = file('frontend/apps/plain/ojak.lock.json'), http = 'frontend/apps/plain/src/api/http.ts';
  writeFileSync(`${w.root}/${http}`, `${file(http)}// 우리 앱 설정\n`);
  await generate(w.catalog(), [project('plain')], local);
  assert.equal(file('frontend/apps/plain/ojak.lock.json'), before);
  assert.match(file(http), /우리 앱 설정/);
  assert.deepEqual(await checkGenerated(w.catalog(), project('plain')), { problems: [], updates: [], denied: [], madeBy: VERSION, undeclared: ['checkout of storefront-bff', 'getMyPage of storefront-bff'] });
});
test('더 새로운 ojak이 만든 코드를 이전 ojak으로 다시 만들면 되돌리고 ojak을 올리라고 알린다', async () => {
  const lock = 'frontend/apps/plain/ojak.lock.json', make = async (version) => {
    w.edit(lock, `"ojak": "${VERSION}"`, `"ojak": "${version}"`);
    return guidance((await generate(w.catalog(), [project('plain')], local))[0]).join('\n');
  };
  assert.match(await make('99.0.0'), /^ojak 99\.0\.0 generated this code before, and ojak \S+ is older\. .+update ojak/m);
  assert.doesNotMatch(await make('0.0.1'), /generated this code before/);
});
test('서비스 키가 필요한 내부 API는 브라우저용으로 만들지 않는다', async () => {
  assert.throws(() => declare(w.catalog(), 'plain', 'inventory', ['getAvailability']), /browser code cannot call it/);
  w.edit('frontend/apps/plain/ojak.yaml', 'storefront-bff:\n    apis: [checkout, getMyPage]', 'inventory:\n    apis: [getAvailability]');
  await assert.rejects(generate(w.catalog(), [project('plain')], local), /browser code cannot call it/);
  assert.ok(existsSync(`${w.root}/frontend/apps/plain/src/api/storefront-bff/generated/index.ts`), '실패하면 있던 파일을 지우지 않는다');
});
test('없는 client를 적으면 고를 수 있는 값을 알려 준다', () => {
  app('nothing', 'axios');
  assert.throws(() => w.catalog(), /client is one of react-query, fetch: "axios"/);
});

test('화면이 여러 서비스를 부르면 개발 서버의 프록시를 서비스마다 나누고, 긴 경로를 앞에 둔다', () => {
  const doc = (...paths) => ({ paths: Object.fromEntries(paths.map((path) => [path, { get: { operationId: path } }])) });
  const docs = new Map([['a-openapi', doc('/items', '/items/{id}', '/items/hot/{id}', '/unused')], ['b-openapi', doc('/items/hot', '/pay')]]);
  const apis = [{ id: 'a-openapi', operations: ['/items', '/items/{id}', '/items/hot/{id}'] }, { id: 'b-openapi', operations: ['/items/hot', '/pay'] }];
  const targets = (all) => { const proxy = new Function(`return { ${devProxy({ apis }, docs, all)} }`)(); return Object.entries(proxy).map(([path, { target, rewrite }]) => [path, target, rewrite('/api/items/1')]); };
  assert.deepEqual(targets([{ id: 'a-openapi', url: 'http://a' }]), [['/api', 'http://a', '/items/1']]);
  const several = targets([{ id: 'a-openapi', url: 'http://a' }, { id: 'b-openapi', url: 'http://b' }]);
  assert.deepEqual(several.map(([path]) => path), ['/api/items/hot', '/api/items', '/api/pay']);
  assert.ok(several.every(([, , path]) => path === '/items/1'));
});
