// 이름에 -가 있거나 언어가 쓰는 낱말과 같은 서비스도 이벤트를 발행하고, 다른 서비스가 호출하고 구독할 수 있는가
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { SOURCE, typecheck, workspace } from './support.js';
import { generate } from '../lib/generation/codegen.js';
import { lint } from '../lib/lint.js';
import { protoFile, protoPackage, topicOfProto, variableOf } from '../lib/names.js';
import { serviceConnection } from '../runtime/node/index.ts';
import { requestSubscription, requestTopic } from '../lib/events/request.js';

const ISSUED = 'commerce.gift-card.card-issued.v1', USED = 'commerce.gift-card.card-used.v1';
let w;
before(() => {
  w = workspace();
  const api = (name, id) => `openapi: 3.0.3\ninfo: { title: ${name}, version: 1.0.0, contact: { name: 상품팀 } }\npaths:\n  /${name}/{id}:\n    get:\n      operationId: ${id}\n      summary: 조회\n      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]\n      responses: { '200': { description: 성공, content: { application/json: { schema: { type: object, required: [id], properties: { id: { type: string } } } } } } }\n`;
  writeFileSync(`${w.root}/specs/openapi/gift-card.yaml`, api('gift-card', 'getGiftCard'));
  writeFileSync(`${w.root}/specs/openapi/return.yaml`, api('return', 'getReturn'));
  requestTopic(w.root, ISSUED, 'gift-card', { format: 'json', key: 'cardId', purpose: '상품권을 발행했다', team: '상품팀' });
  requestTopic(w.root, USED, 'gift-card', { format: 'protobuf', key: 'card_id', purpose: '상품권을 썼다', team: '상품팀' });
});
after(() => w.remove());
const run = (command, args, cwd) => { try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return assert.fail(e.stdout + e.stderr); } };
/** 두 서비스를 호출하고 두 이벤트를 구독하는 서비스 */
async function consumer(name, config, prepare) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ojak.yaml`, `service: ${name}\n${config}\nuses:\n  gift-card:\n    apis: { getGiftCard: all }\n  return:\n    apis: { getReturn: all }\n`);
  prepare(dir);
  for (const id of [ISSUED, USED]) requestSubscription(w.catalog(), id, name, '주문 기록에 남긴다', '상품팀');
  const [made] = await generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });
  return { dir, made };
}

test('토픽 이름과 Protobuf 파일의 위치는 서로 바꿀 수 있고, 규칙을 지킨다', async () => {
  assert.deepEqual([protoFile(USED), protoPackage(USED), topicOfProto(protoFile(USED))], ['proto/commerce/gift_card/v1/card_used.proto', 'commerce.gift_card.v1', USED]);
  assert.deepEqual((await lint(w.catalog())).filter((p) => p.rule !== 'unknown-service'), []);
  assert.equal(w.catalog().topics.get(ISSUED).owner, 'gift-card');
});
test('Go와 TypeScript 코드가 컴파일된다', async () => {
  const { dir: go } = await consumer('history-go', 'language: go\noutput: internal/generated', (dir) => {
    for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${dir}/${f}`);
    writeFileSync(`${dir}/go.mod`, readFileSync(`${dir}/go.mod`, 'utf8').replace('../../platform/runtime/go', `${SOURCE}platform/runtime/go`));
  });
  run('go', ['vet', './...'], go);
  const { dir: ts } = await consumer('history-ts', 'language: typescript\noutput: src/clients', (dir) => {
    const installed = `${SOURCE}services/display/node_modules`;
    mkdirSync(`${dir}/node_modules`);
    for (const entry of readdirSync(installed)) symlinkSync(`${installed}/${entry}`, `${dir}/node_modules/${entry}`);
    symlinkSync(`${SOURCE}platform/node_modules/@bufbuild`, `${dir}/node_modules/@bufbuild`);
    writeFileSync(`${dir}/package.json`, '{"type":"module"}');
    cpSync(`${SOURCE}services/display/tsconfig.json`, `${dir}/tsconfig.json`);
  });
  typecheck(ts);
});
test('Kotlin과 Java의 패키지는 언어의 이름 규칙에 맞고, 폴더와 같다', async () => {
  for (const [language, ext, build] of [['kotlin', 'kt', 'build.gradle.kts'], ['java', 'java', 'build.gradle']]) {
    const { dir } = await consumer(`history-${language}`, `language: ${language}\npackage: history.client\noutput: src/main/${language}`, (d) => writeFileSync(`${d}/${build}`, language === 'kotlin' ? 'plugins { kotlin("jvm") }' : "plugins { id 'java' }"));
    const files = globSync(`**/*.${ext}`, { cwd: dir }), names = files.map((f) => f.split('/').pop());
    for (const name of ['GiftCardApi', 'ReturnApi', 'GiftCardCardIssued', 'Topics']) assert.ok(names.includes(`${name}.${ext}`), `${name} ${names}`);
    for (const file of files) {
      const [, name] = /^package ([^\s;]+)/m.exec(readFileSync(`${dir}/${file}`, 'utf8'));
      assert.match(name, /^[a-z]\w*(\.[a-z]\w*)*$/, file);
      assert.ok(!name.split('.').some((part) => part === 'return'), name);
      assert.ok(file.includes(`/${name.replaceAll('.', '/')}/`), `${name} ${file}`);
    }
  }
});

test('모의 서버의 주소로 알려 주는 환경 변수를 공통 코드가 읽는다', () => {
  // runtime/go/http_test.go도 같은 이름을 확인한다.
  for (const [service, name] of [['inventory', 'INVENTORY_URL'], ['gift-card', 'GIFT_CARD_URL'], ['user.profile', 'USER_PROFILE_URL'], ['2fa', '_2FA_URL']]) {
    assert.equal(variableOf(service), name);
    const connection = serviceConnection({ urls: { [service]: 'http://default' }, env: { SERVICE_KEY: 'local', [name]: 'http://mock' } });
    assert.equal(connection(service, []).basePath, 'http://mock', service);
  }
});
