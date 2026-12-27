// docs/conventions.md의 규칙. 이름과 형식이 명령과 도구마다 달라지는 것을 막는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { dropGroups, ojak } from './support.js';
import { COMMANDS } from '../lib/cli.js';
import { CODES } from '../lib/fail.js';

before(() => { const { status, stderr } = ojak('publish'); assert.equal(status, 0, stderr); });
after(() => dropGroups());

const doc = readFileSync(new URL('../docs/conventions.md', import.meta.url), 'utf8');
/** 표의 첫 칸에 적힌 이름 */
const listed = (heading) => new Set([...doc.slice(doc.indexOf(`## ${heading}`)).split('\n## ')[0].matchAll(/^\| (`.+?) \|/gm)].flatMap(([, cell]) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1])));

test('같은 이름의 옵션은 모든 명령에서 같은 종류의 값을 받고, 이름은 소문자와 -만 쓴다', () => {
  const kinds = new Map();
  for (const [name, { options }] of Object.entries(COMMANDS)) {
    for (const [option, [kind, description]] of Object.entries(options)) {
      assert.match(option, /^[a-z]+(-[a-z]+)*$/, `${name} --${option}`);
      assert.ok(description, `${name} --${option}에 설명이 없음`);
      const before = kinds.get(option);
      if (before) assert.deepEqual([option, kind], [option, before.kind], `${name}과 ${before.name}`);
      kinds.set(option, { kind, name });
    }
  }
});
test('도움말의 사용법에는 그 명령의 옵션이 모두 있고, 없는 옵션은 없다', () => {
  for (const [name, { usage, options }] of Object.entries(COMMANDS)) {
    assert.deepEqual([...new Set([...usage.matchAll(/--([a-z-]+)/g)].map((m) => m[1]))].sort(), Object.keys(options).sort(), name);
  }
});
test('--json을 받는 명령은 모두 규약의 표에 있고, 표준 출력에 JSON만 쓴다', () => {
  const table = listed('JSON');
  for (const [name, { options }] of Object.entries(COMMANDS)) if (options.json) assert.ok(table.has(`ojak ${name} --json`), name);
  for (const line of [['lint'], ['proposals'], ['can-i-deploy', 'order', '--env', 'prod'], ['impact'], ['users', 'order-api', 'getOrder'], ['show', 'order-api', '--versions']]) {
    const { stdout, stderr } = ojak(...line, '--json');
    assert.doesNotThrow(() => JSON.parse(stdout), `${line.join(' ')}\n${stdout}\n${stderr}`);
  }
});
test('오류 코드는 모두 규약에 있다', () => {
  assert.deepEqual([...listed('Errors')].filter((x) => /^[A-Z_]+$/.test(x)).sort(), [...CODES].sort());
});
test('CLI와 MCP의 확인 결과는 같고, MCP의 인자는 규약의 이름만 쓴다', async () => {
  const client = new Client({ name: 'conventions', version: '1' });
  await client.connect(new StdioClientTransport({ command: 'node', args: [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'mcp'], env: process.env, cwd: process.cwd() }));
  try {
    const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
    const said = (...line) => JSON.parse(ojak(...line, '--json').stdout);
    assert.deepEqual(said('can-i-deploy', 'order', '--env', 'prod'), await call('can_i_deploy', { service: 'order' }));
    assert.deepEqual(said('proposals'), await call('list_proposals'));
    assert.deepEqual(said('diff', 'order-api', '--from', '1', '--to', '1'), await call('compare_versions', { id: 'order-openapi', from: '1', to: '1' }));
    const words = new Set([...listed('Names of options and arguments'), 'items', 'query', 'anyOf', 'outline', 'kind', 'limit', 'offset', 'content', 'params', 'body', 'target']);
    for (const tool of (await client.listTools()).tools) {
      assert.match(tool.name, /^[a-z]+(_[a-z]+)+$/);
      for (const name of Object.keys(tool.inputSchema.properties ?? {})) assert.ok(words.has(name), `${tool.name}.${name}은 규약에 없는 이름이다`);
      for (const name of ['ok', 'breaking', 'success']) assert.ok(!Object.hasOwn(tool.outputSchema.properties ?? {}, name), `${tool.name}의 판정은 safe로 적는다`);
    }
  } finally { await client.close(); }
});
