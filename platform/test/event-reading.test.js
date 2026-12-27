// 생성한 코드가 계약과 다른 이벤트를 읽지 않고, 계약에 맞는 이벤트는 모두 읽는지 본다. 읽지 못한 이벤트는 실패 토픽으로 간다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { SOURCE, workspace } from './support.js';
import { generate, plain } from '../lib/generation/codegen.js';
import { readOnce } from '../lib/languages/rust.js';
import { forLanguage } from '../lib/contracts/shapes.js';

const S = { type: 'string' }, INT = { type: 'integer', format: 'int32' }, orNull = (type, more) => ({ type: [type, 'null'], ...more }), o = (properties, required = Object.keys(properties)) => ({ type: 'object', required, properties });
const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', ...o({
  id: S, at: { type: 'string', format: 'date-time' }, count: INT, memo: orNull('string'), 'event-type': { type: 'string', enum: ['CHANGED'] }, only: orNull('string', { enum: ['P', null] }), 'other-only': orNull('string', { enum: ['P', null] }),
  tags: orNull('array', { items: S }), free: {}, line: o({ sku: S }), note: S }, ['id', 'at', 'count', 'memo', 'event-type', 'only', 'other-only', 'tags', 'free', 'line']) };
const valid = { id: 'a', at: '2026-01-02T03:04:05Z', count: 1, memo: null, 'event-type': 'CHANGED', only: null, 'other-only': null, tags: null, free: null, line: { sku: 's' } };
const without = (name) => Object.fromEntries(Object.entries(valid).filter(([key]) => key !== name));
/** 읽을 수 있는 것은 true, 아니면 오류에 나오는 필드 */
const CASES = {
  valid: [valid, true], filled: [{ ...valid, memo: 'm', only: 'P', 'other-only': 'P', tags: ['t'], free: { a: 1 }, note: 'n', added: 1 }, true], optionalNull: [{ ...valid, note: null }, true],
  noId: [without('id'), 'id'], noMemo: [without('memo'), 'memo'], nullId: [{ ...valid, id: null }, 'id'], nullAt: [{ ...valid, at: null }, 'at'], nullCount: [{ ...valid, count: null }, 'count'], nullRenamed: [{ ...valid, 'event-type': null }, 'event-type'],
  nestedMissing: [{ ...valid, line: {} }, 'sku'], nestedNull: [{ ...valid, line: { sku: null } }, 'sku'],
};

let w;
before(() => {
  w = workspace();
  writeFileSync(`${w.root}/specs/json-schema/reading.changed.v1.schema.json`, JSON.stringify(schema));
  writeFileSync(`${w.root}/specs/asyncapi/reading.yaml`, `asyncapi: 3.0.0
info: { title: reading, version: 1.0.0, contact: { name: 상품팀 } }
channels: { changed: { address: commerce.reading.changed.v1, description: 바뀜, messages: { Changed: { $ref: '#/components/messages/Changed' } } } }
operations: { publishChanged: { action: send, channel: { $ref: '#/channels/changed' } } }
components: { messages: { Changed: { name: commerce.reading.changed.v1, contentType: application/json, bindings: { kafka: { key: { type: string, description: id } } }, payload: { $ref: ../json-schema/reading.changed.v1.schema.json } } } }
`);
});
after(() => w.remove());
async function create(name, config, files) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries({ 'ojak.yaml': `service: ${name}\n${config}\nevents:\n  commerce.reading.changed.v1: all\n`, 'cases.json': JSON.stringify(Object.fromEntries(Object.entries(CASES).map(([key, [body]]) => [key, body]))), ...files })) writeFileSync(`${dir}/${file}`, text);
  writeFileSync(`${w.root}/specs/asyncapi/${name}.yaml`, `asyncapi: 3.0.0\ninfo: { title: ${name}, version: 1.0.0, contact: { name: 상품팀 } }\nchannels: { changed: { address: commerce.reading.changed.v1 } }\noperations: { onChanged: { action: receive, channel: { $ref: '#/channels/changed' } } }\n`);
  await generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });
  return dir;
}
const run = (command, args, cwd) => { try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return assert.fail(e.stdout + e.stderr); } };
const matches = (lines) => { for (const [name, [, expected]] of Object.entries(CASES)) assert.match(lines.find((line) => line.startsWith(`${name} `)) ?? '', expected === true ? / OK$/ : new RegExp(` .*required (field: |property )${expected}$`), name); };

test('TypeScript: 필수 필드가 없거나 null인 이벤트만 읽지 않는다', async () => {
  const dir = await create('reading-ts', 'language: typescript\noutput: src', { 'package.json': '{"type":"module"}' }), topics = globSync('**/topics.ts', { cwd: dir })[0];
  writeFileSync(`${dir}/${topics}`, readFileSync(`${dir}/${topics}`, 'utf8').replace('@commerce/gateway/kafka', `${SOURCE}platform/runtime/node/kafka.ts`));
  writeFileSync(`${dir}/run.ts`, `import cases from './cases.json' with { type: 'json' };
import { readers, topics } from './${topics}';
for (const [name, body] of Object.entries(cases)) try { readers[topics.changed ?? Object.values(topics)[0]](Buffer.from(JSON.stringify(body))); console.log(name, 'OK'); } catch (e) { console.log(name, e.message); }
`);
  matches(run('node', ['--experimental-transform-types', '--no-warnings', 'run.ts'], dir).trim().split('\n'));
});
test('Go: 필수 필드가 없거나 null인 이벤트만 읽지 않는다', async () => {
  const from = `${SOURCE}services/point`, dir = await create('reading-go', 'language: go\noutput: internal/generated', { 'go.mod': readFileSync(`${from}/go.mod`, 'utf8').replace('../../platform/runtime/go', `${SOURCE}platform/runtime/go`) });
  cpSync(`${from}/go.sum`, `${dir}/go.sum`);
  const at = globSync('**/topics.go', { cwd: dir })[0].replace(/\/topics\.go$/, ''), type = /^type (\w*Changed) struct/m.exec(globSync(`${at}/model_*.go`, { cwd: dir }).map((file) => readFileSync(`${dir}/${file}`, 'utf8')).join('\n'))[1];
  writeFileSync(`${dir}/${at}/reading_test.go`, `package events

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

func TestReading(t *testing.T) {
	file, _ := os.ReadFile("${dir}/cases.json")
	var cases map[string]json.RawMessage
	if err := json.Unmarshal(file, &cases); err != nil {
		t.Fatal(err)
	}
	for name, body := range cases {
		var event ${type}
		if err := json.Unmarshal(body, &event); err != nil {
			fmt.Println(name, err)
		} else {
			fmt.Println(name, "OK")
		}
	}
}
`);
  matches(run('go', ['test', '-v', '-run', 'TestReading', `./${at}`], dir).split('\n'));
});

test('이벤트의 필드에 바로 적은 enum은 이벤트 이름으로 시작하는 타입이 된다. Kotlin과 Java는 그 이름의 파일만 복사한다', () => {
  const doc = (paths) => ({ openapi: '3.0.3', info: { title: 'events', version: '1' }, paths, components: { schemas: { OrderChanged: { type: 'object', properties: { ORDER_TYPE: { type: 'string', enum: ['A'] } } } } } });
  assert.deepEqual(Object.keys(forLanguage(doc({}), 'kotlin').components.schemas), ['OrderChanged', 'OrderChangedORDERTYPEValue']);
  assert.deepEqual(Object.keys(forLanguage(doc({ '/a': {} }), 'kotlin').components.schemas), ['OrderChanged', 'ORDERTYPEValue']);
});
test('null을 허용하는 배열의 값은 null을 뺀 스키마 하나로 바꾼다', () => {
  const list = (items) => plain({ type: 'array', items }).items;
  assert.deepEqual(list({ description: '등급', anyOf: [{ type: 'integer', enum: [1, 2] }, { type: 'null' }] }), { type: 'integer', enum: [1, 2], description: '등급', nullable: true });
  assert.deepEqual(list({ anyOf: [{ $ref: '#/components/schemas/A' }, { type: 'null' }] }), { anyOf: [{ $ref: '#/components/schemas/A' }], nullable: true });
  assert.deepEqual(list({ oneOf: [{ type: 'string' }, { type: 'integer' }] }), { oneOf: [{ type: 'string' }, { type: 'integer' }] });
});
test('Rust: 바이트 필드는 필드의 타입에 맞는 방법으로 읽는다', () => {
  const field = (as, type) => `    #[serde_as(as = "${as}<serde_with::base64::Base64>")]\n    #[serde(rename = "body")]\n    pub body: ${type},\n`;
  assert.equal(readOnce(field('super::DoubleOption', 'Option<Vec<u8>>')), field('Option', 'Option<Vec<u8>>'));
  assert.equal(readOnce(field('Option', 'Option<Option<Vec<u8>>>')), field('super::DoubleOption', 'Option<Option<Vec<u8>>>'));
});
