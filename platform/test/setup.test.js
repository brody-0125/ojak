// ojak init이 고르는 생성 위치, ojak.yaml의 스키마, 효과가 없는 설정의 알림
import assert from 'node:assert/strict';
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { after, before, test } from 'node:test';
import Ajv from 'ajv';
import { parse } from 'yaml';
import { SOURCE, workspace } from './support.js';
import { checkGenerated } from '../lib/generation/codegen.js';
import { init } from '../lib/init.js';
import { refresh } from '../lib/rules.js';
import { FILE, schema, schemaState } from '../lib/schema.js';

const CI = { project: 'a/b', ref: 'main', image: 'x' }, made = [];
let w;
before(() => { w = workspace(); });
after(() => { w.remove(); made.forEach((dir) => rmSync(dir, { recursive: true, force: true })); });
function repository(files) {
  const dir = mkdtempSync(`${tmpdir()}/setup-`);
  made.push(dir);
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(`${dir}/${file}`), { recursive: true }); writeFileSync(`${dir}/${file}`, text); }
  return dir;
}
const place = (files, options = {}) => { const { config: { output, package: name }, candidates } = init({ service: 'shop', ...options }, CI, repository(files)); return { output, name, candidates }; };
const kotlin = (...modules) => ({ 'build.gradle.kts': 'plugins { kotlin("jvm") }', ...Object.fromEntries(['api', ...modules].map((m) => [`${m}/build.gradle.kts`, ''])), 'api/src/main/kotlin/ShopApplication.kt': 'package shop.api\n' });

test('ojak init은 나가는 쪽 어댑터의 모듈을 고르고 패키지를 그 모듈에 맞춘다', () => {
  assert.deepEqual(place(kotlin('domain', 'infrastructure')), { output: 'infrastructure/src/main/kotlin', name: 'shop.infrastructure.client', candidates: [] });
  const written = { 'infrastructure/src/main/kotlin/A.kt': 'package kr.shop.infrastructure.repository\n', 'infrastructure/src/main/kotlin/B.kt': 'package kr.shop.infrastructure.repository\n' };
  assert.equal(place({ ...kotlin('infrastructure'), ...written }).name, 'kr.shop.infrastructure.client');
  assert.deepEqual(place(kotlin('adapter/in', 'adapter/out')), { output: 'adapter/out/src/main/kotlin', name: 'shop.adapter.out.client', candidates: [] });
  assert.equal(place({ 'pom.xml': '', 'api/pom.xml': '', 'infra/pom.xml': '', 'api/src/main/java/shop/ShopApplication.java': 'package shop;\n' }).output, 'infra/src/main/java');
});

test('후보가 여럿이거나 없으면 Application의 모듈을 쓰고, 직접 정한 위치가 먼저다', () => {
  const several = kotlin('infrastructure/member', 'infrastructure/payment');
  assert.deepEqual(place(several), { output: 'api/src/main/kotlin', name: 'shop.api.client', candidates: ['infrastructure/member', 'infrastructure/payment'] });
  assert.deepEqual(place(kotlin('domain')), { output: 'api/src/main/kotlin', name: 'shop.api.client', candidates: [] });
  assert.deepEqual(place(several, { output: 'infrastructure/payment', package: 'shop.pay' }), { output: 'infrastructure/payment/src/main/kotlin', name: 'shop.pay.client', candidates: [] });
  assert.equal(place(several, { output: 'infrastructure/payment' }).name, 'shop.infrastructure.payment.client');
  assert.equal(place({ 'go.mod': 'module x\n' }, { output: 'internal/out' }).output, 'internal/out');
  assert.equal(place({ 'package.json': '{}', 'src/infrastructure/a.ts': '' }).output, 'src/infrastructure/client');
  assert.equal(place({ 'package.json': '{}' }).output, 'src/clients');
});

const valid = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(schema());
test('스키마는 예시의 모든 ojak.yaml을 받고 ojak이 막는 값을 표시한다', () => {
  const files = [...globSync(['services/{*,*/*}/ojak.yaml', 'terminal/ojak.yaml', 'frontend/apps/*/ojak.yaml', 'platform/external/*.yaml'], { cwd: SOURCE })];
  assert.ok(files.length > 14);
  for (const file of files) assert.ok(valid(parse(readFileSync(`${SOURCE}${file}`, 'utf8'))), `${file}: ${JSON.stringify(valid.errors)}`);
  const base = 'service: a\nlanguage: kotlin\n';
  for (const text of ['uses: []', 'uses:', 'uses:\n  b:\n    apis: [x]', 'uses:\n  b:\n    apis:\n      x: { fields: ["items[].id"], attempts: 2 }\n    headers:\n      X-Key: { env: KEY }']) assert.ok(valid(parse(`${base}${text}`)), text);
  for (const text of ['delivry: {}', 'apis: []', 'graphql: {}', 'delivery: { attempts: 99 }', 'installed: "true"', 'output: 3', 'client: fetch', 'uses:\n  b: { output: 3 }', 'uses:\n  b:\n    apis:\n      x: { attempts: 9 }', 'uses:\n  b:\n    apis:\n      x: []', 'uses:\n  b:\n    headers:\n      X-Key: { env: A, value: b }']) assert.ok(!valid(parse(`${base}${text}`)), text);
});

test('ojak init은 스키마와 그 위치를 적고, --refresh는 스키마를 갱신하고 기존 파일에 넣을 줄을 알린다', () => {
  const dir = repository({ 'go.mod': 'module x\n' });
  init({ service: 'shop' }, CI, dir);
  assert.equal(readFileSync(`${dir}/ojak.yaml`, 'utf8').split('\n')[0], `# yaml-language-server: $schema=${FILE}`);
  assert.equal(schemaState(dir), 'current');
  writeFileSync(`${dir}/${FILE}`, '{}');
  assert.equal(schemaState(dir), 'old');
  assert.deepEqual(refresh(dir).changed, [FILE]);
  const old = repository({ 'services/a/ojak.yaml': 'service: a\n' }), { notes } = refresh(old);
  assert.ok(existsSync(`${old}/${FILE}`));
  assert.match(notes.join('\n'), /services\/a\/ojak\.yaml: # yaml-language-server: \$schema=\.\.\/\.\.\/\.ojak\/ojak\.schema\.json/);
  assert.equal(readFileSync(`${old}/services/a/ojak.yaml`, 'utf8'), 'service: a\n');
});

test('효과가 없는 설정은 막지 않고 이유를 알린다', async () => {
  const check = async (file, name, extra) => {
    const path = `${w.root}/${file}`, original = readFileSync(path, 'utf8');
    try { writeFileSync(path, `${original}\n${extra}\n`); const catalog = w.catalog(); return await checkGenerated(catalog, catalog.project(name)); } finally { writeFileSync(path, original); }
  };
  const has = ({ problems }) => problems.filter((p) => /package|owned|delivery/.test(p));
  const display = await check('services/display/ojak.yaml', 'display', 'package: a.b');
  assert.deepEqual([display.ignored, has(display)], [['package (used only with kotlin and java)'], []]);
  const inventory = await check('services/inventory/ojak.yaml', 'inventory', 'owned: src/x.rs');
  assert.deepEqual([inventory.ignored, has(inventory)], [['owned (ojak creates no connection file with rust)'], []]);
  const web = await check('frontend/apps/web/ojak.yaml', 'web', 'delivery: { attempts: 5 }');
  assert.deepEqual(web.ignored, ['delivery.attempts (this service subscribes to no events)']);
  const catalog = w.catalog();
  for (const p of catalog.projects.filter((x) => !x.external)) assert.equal((await checkGenerated(catalog, p)).ignored, undefined, p.name);
});

test('시작 클래스의 이름이 Application으로 끝나지 않아도 패키지를 찾는다', () => {
  const app = 'package com.acme.gift;\n\n@SpringBootApplication\npublic class App {}\n';
  assert.equal(place({ 'build.gradle.kts': 'plugins { java }', 'src/main/java/com/acme/gift/App.java': app, 'src/main/java/com/acme/gift/web/Page.java': 'package com.acme.gift.web;\n' }).name, 'com.acme.gift.client');
  assert.equal(place({ 'build.gradle.kts': 'plugins { java }', 'src/main/java/com/acme/gift/Main.java': 'package com.acme.gift;\n' }).name, 'com.acme.gift.client', '시작 클래스를 찾지 못하면 코드가 함께 쓰는 패키지로 정한다');
});
